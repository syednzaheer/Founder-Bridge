import { mkdir } from "node:fs/promises";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import type { registrationInput } from "./registration";

const require = createRequire(import.meta.url);

type RegistrationInput = import("zod").infer<typeof registrationInput>;
type PaymentReference = { registrationId: string; transactionReference: string; firebaseUid?: string };

export type DraftPayload = {
  registrationType?: "individual" | "team";
  teamSize?: number;
  teamName?: string;
  participants?: Array<{
    fullName?: string;
    phone?: string;
    email?: string;
    emergencyContact?: string;
    whatsappConsent?: boolean;
  }>;
  ideaTitle?: string;
  ideaDescription?: string;
  ideaTheme?: string;
};

export type LocalRegistrationRow = {
  id: string;
  input: RegistrationInput;
  ideaTheme: string;
  amount: number;
  currency: string;
  paymentStatus: string;
  registrationStatus: string;
  transactionReference: string | null;
  firebaseUid: string | null;
  createdAt: string;
  updatedAt: string;
};

export type ActiveDraftRecord = {
  registrationId: string;
  registrationStatus: string;
  paymentStatus: string;
  data: DraftPayload;
  reservationExpiresAt: string | null;
  updatedAt: string;
};

export type LocalRegistrationStore = {
  expireStaleReservations(nowIso: string): number;
  getActiveByUid(firebaseUid: string, nowIso: string, refreshedExpiresAt: string | null): ActiveDraftRecord | undefined;
  saveDraft(params: {
    id: string;
    firebaseUid: string;
    data: DraftPayload;
    normalizedTeamName: string | null;
    expiresAt: string | null;
    nowIso: string;
  }): { status: "saved"; record: ActiveDraftRecord } | { status: "team_taken" } | { status: "locked_pending_payment"; record: ActiveDraftRecord };
  createRegistration(
    id: string,
    input: RegistrationInput,
    submissionHash?: string,
    options?: {
      firebaseUid?: string;
      normalizedTeamName?: string | null;
      expiresAt?: string | null;
      nowIso?: string;
    }
  ): { registrationId: string; duplicate: boolean } | { error: "team_taken" };
  getPayment(registrationId: string): { registrationId: string; amount: number; currency: string; paymentStatus: string; transactionReference: string | null } | undefined;
  submitPaymentReference(reference: PaymentReference): "processing" | "duplicate" | "missing" | "forbidden";
  releaseTeamName(registrationId: string, reason: string): "released" | "missing" | "locked" | "not_releasable";
  listAllRegistrations(): LocalRegistrationRow[];
  close(): void;
};

let store: LocalRegistrationStore | undefined;

function mergeDraftPayload(existing: DraftPayload, incoming: DraftPayload): DraftPayload {
  const nextType = incoming.registrationType ?? existing.registrationType ?? "individual";
  const nextTeamSize = incoming.teamSize ?? existing.teamSize ?? (nextType === "individual" ? 1 : 2);
  const nextTeamName =
    nextType === "individual"
      ? ""
      : incoming.teamName !== undefined && incoming.teamName.trim() !== ""
        ? incoming.teamName
        : existing.teamName ?? "";

  const existingParticipants = existing.participants ?? [];
  const incomingParticipants = incoming.participants ?? [];
  const mergedCount = Math.max(nextTeamSize, incomingParticipants.length, 1);
  const mergedParticipants = Array.from({ length: mergedCount }, (_, i) => {
    const prevP = existingParticipants[i] ?? {};
    const currP = incomingParticipants[i] ?? {};
    return {
      fullName: currP.fullName !== undefined && currP.fullName.trim() !== "" ? currP.fullName : prevP.fullName ?? "",
      phone: currP.phone !== undefined && currP.phone.trim() !== "" ? currP.phone : prevP.phone ?? "",
      email: currP.email !== undefined && currP.email.trim() !== "" ? currP.email : prevP.email ?? "",
      emergencyContact:
        currP.emergencyContact !== undefined && currP.emergencyContact.trim() !== ""
          ? currP.emergencyContact
          : prevP.emergencyContact ?? "",
      whatsappConsent: currP.whatsappConsent ?? prevP.whatsappConsent ?? false,
    };
  }).slice(0, nextTeamSize);

  return {
    registrationType: nextType,
    teamSize: nextTeamSize,
    teamName: nextTeamName,
    participants: mergedParticipants,
    ideaTitle: incoming.ideaTitle !== undefined && incoming.ideaTitle.trim() !== "" ? incoming.ideaTitle : existing.ideaTitle ?? "",
    ideaDescription:
      incoming.ideaDescription !== undefined && incoming.ideaDescription.trim() !== ""
        ? incoming.ideaDescription
        : existing.ideaDescription ?? "",
    ideaTheme: incoming.ideaTheme !== undefined && incoming.ideaTheme.trim() !== "" ? incoming.ideaTheme : existing.ideaTheme ?? "",
  };
}

function isUniqueError(error: unknown): boolean {
  const msg = error instanceof Error ? error.message : String(error);
  return msg.includes("UNIQUE constraint failed") || msg.includes("SQLITE_CONSTRAINT");
}

export async function getLocalRegistrationStore() {
  if (process.env.NODE_ENV !== "development") return undefined;
  if (store) return store;

  const databasePath = resolve(process.env.FOUNDERBRIDGE_LOCAL_DB_PATH || join(process.cwd(), ".local", "founderbridge.sqlite"));
  await mkdir(dirname(databasePath), { recursive: true });
  const { DatabaseSync } = require("node:sqlite") as typeof import("node:sqlite");
  const database = new DatabaseSync(databasePath);
  database.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA busy_timeout = 5000;
    PRAGMA synchronous = NORMAL;
    CREATE TABLE IF NOT EXISTS local_registrations (
      id TEXT PRIMARY KEY,
      registration_json TEXT NOT NULL,
      idea_theme TEXT NOT NULL DEFAULT '',
      submission_hash TEXT UNIQUE,
      firebase_uid TEXT,
      active_draft_uid TEXT UNIQUE,
      normalized_team_name TEXT UNIQUE,
      registration_status TEXT NOT NULL DEFAULT 'pending_payment' CHECK (registration_status IN ('draft','submitted','pending_payment','confirmed','rejected','cancelled','expired')),
      reservation_expires_at TEXT,
      amount INTEGER NOT NULL DEFAULT 15000 CHECK (amount = 15000),
      currency TEXT NOT NULL DEFAULT 'INR' CHECK (currency = 'INR'),
      payment_status TEXT NOT NULL DEFAULT 'pending' CHECK (payment_status IN ('pending','processing','verified','failed','rejected','refunded')),
      transaction_reference TEXT UNIQUE,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS local_audit_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      action TEXT NOT NULL,
      entity_id TEXT NOT NULL,
      detail_json TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
  `);

  const columns = database.prepare("PRAGMA table_info(local_registrations)").all() as Array<{ name: string }>;
  const colNames = new Set(columns.map(c => c.name));
  if (!colNames.has("idea_theme")) {
    database.exec("ALTER TABLE local_registrations ADD COLUMN idea_theme TEXT NOT NULL DEFAULT ''");
  }
  if (!colNames.has("submission_hash")) {
    database.exec("ALTER TABLE local_registrations ADD COLUMN submission_hash TEXT");
    database.exec("CREATE UNIQUE INDEX IF NOT EXISTS local_reg_submission_hash_unique ON local_registrations(submission_hash)");
  }
  if (!colNames.has("firebase_uid")) {
    database.exec("ALTER TABLE local_registrations ADD COLUMN firebase_uid TEXT");
  }
  if (!colNames.has("active_draft_uid")) {
    database.exec("ALTER TABLE local_registrations ADD COLUMN active_draft_uid TEXT");
    database.exec("CREATE UNIQUE INDEX IF NOT EXISTS local_reg_active_draft_uid_unique ON local_registrations(active_draft_uid)");
  }
  if (!colNames.has("normalized_team_name")) {
    database.exec("ALTER TABLE local_registrations ADD COLUMN normalized_team_name TEXT");
    database.exec("CREATE UNIQUE INDEX IF NOT EXISTS local_reg_normalized_team_name_unique ON local_registrations(normalized_team_name)");
  }
  if (!colNames.has("registration_status")) {
    database.exec("ALTER TABLE local_registrations ADD COLUMN registration_status TEXT NOT NULL DEFAULT 'pending_payment'");
  }
  if (!colNames.has("reservation_expires_at")) {
    database.exec("ALTER TABLE local_registrations ADD COLUMN reservation_expires_at TEXT");
  }

  function expireStaleInternal(nowIso: string): number {
    const res = database
      .prepare(
        "UPDATE local_registrations SET registration_status = 'expired', normalized_team_name = NULL, active_draft_uid = NULL, updated_at = ? WHERE registration_status IN ('draft', 'pending_payment') AND payment_status = 'pending' AND reservation_expires_at IS NOT NULL AND reservation_expires_at < ?"
      )
      .run(nowIso, nowIso);
    return Number(res.changes ?? 0);
  }

  store = {
    expireStaleReservations(nowIso) {
      database.exec("BEGIN IMMEDIATE");
      try {
        const count = expireStaleInternal(nowIso);
        database.exec("COMMIT");
        return count;
      } catch (error) {
        database.exec("ROLLBACK");
        throw error;
      }
    },

    getActiveByUid(firebaseUid, nowIso, refreshedExpiresAt) {
      database.exec("BEGIN IMMEDIATE");
      try {
        expireStaleInternal(nowIso);
        const row = database
          .prepare(
            "SELECT id, registration_json AS registrationJson, registration_status AS registrationStatus, payment_status AS paymentStatus, reservation_expires_at AS reservationExpiresAt, updated_at AS updatedAt FROM local_registrations WHERE active_draft_uid = ?"
          )
          .get(firebaseUid) as
          | {
              id: string;
              registrationJson: string;
              registrationStatus: string;
              paymentStatus: string;
              reservationExpiresAt: string | null;
              updatedAt: string;
            }
          | undefined;
        if (!row) {
          database.exec("COMMIT");
          return undefined;
        }
        if (refreshedExpiresAt) {
          database
            .prepare("UPDATE local_registrations SET reservation_expires_at = ?, updated_at = ? WHERE id = ?")
            .run(refreshedExpiresAt, nowIso, row.id);
        }
        database.exec("COMMIT");
        return {
          registrationId: row.id,
          registrationStatus: row.registrationStatus,
          paymentStatus: row.paymentStatus,
          data: JSON.parse(row.registrationJson) as DraftPayload,
          reservationExpiresAt: refreshedExpiresAt ?? row.reservationExpiresAt,
          updatedAt: nowIso,
        };
      } catch (error) {
        database.exec("ROLLBACK");
        throw error;
      }
    },

    saveDraft({ id, firebaseUid, data, normalizedTeamName, expiresAt, nowIso }) {
      database.exec("BEGIN IMMEDIATE");
      try {
        expireStaleInternal(nowIso);

        const existing = database
          .prepare(
            "SELECT id, registration_json AS registrationJson, registration_status AS registrationStatus, payment_status AS paymentStatus, normalized_team_name AS normalizedTeamName, reservation_expires_at AS reservationExpiresAt, updated_at AS updatedAt FROM local_registrations WHERE active_draft_uid = ?"
          )
          .get(firebaseUid) as
          | {
              id: string;
              registrationJson: string;
              registrationStatus: string;
              paymentStatus: string;
              normalizedTeamName: string | null;
              reservationExpiresAt: string | null;
              updatedAt: string;
            }
          | undefined;

        if (existing && existing.registrationStatus === "pending_payment") {
          database
            .prepare("UPDATE local_registrations SET reservation_expires_at = ?, updated_at = ? WHERE id = ?")
            .run(expiresAt, nowIso, existing.id);
          database.exec("COMMIT");
          return {
            status: "locked_pending_payment",
            record: {
              registrationId: existing.id,
              registrationStatus: existing.registrationStatus,
              paymentStatus: existing.paymentStatus,
              data: JSON.parse(existing.registrationJson) as DraftPayload,
              reservationExpiresAt: expiresAt,
              updatedAt: nowIso,
            },
          };
        }

        if (normalizedTeamName) {
          const conflict = database
            .prepare("SELECT id FROM local_registrations WHERE normalized_team_name = ? AND id <> ?")
            .get(normalizedTeamName, existing?.id ?? "") as { id: string } | undefined;
          if (conflict) {
            database.exec("ROLLBACK");
            return { status: "team_taken" };
          }
        }

        if (existing) {
          const merged = mergeDraftPayload(JSON.parse(existing.registrationJson) as DraftPayload, data);
          const nextNorm = merged.registrationType === "team" ? normalizedTeamName ?? existing.normalizedTeamName : null;
          database
            .prepare(
              "UPDATE local_registrations SET registration_json = ?, idea_theme = ?, normalized_team_name = ?, reservation_expires_at = ?, updated_at = ? WHERE id = ?"
            )
            .run(JSON.stringify(merged), merged.ideaTheme ?? "", nextNorm, expiresAt, nowIso, existing.id);
          database.exec("COMMIT");
          return {
            status: "saved",
            record: {
              registrationId: existing.id,
              registrationStatus: "draft",
              paymentStatus: "pending",
              data: merged,
              reservationExpiresAt: expiresAt,
              updatedAt: nowIso,
            },
          };
        }

        const initial = mergeDraftPayload({}, data);
        database
          .prepare(
            "INSERT INTO local_registrations (id, registration_json, idea_theme, firebase_uid, active_draft_uid, normalized_team_name, registration_status, reservation_expires_at, amount, currency, payment_status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, 'draft', ?, 15000, 'INR', 'pending', ?, ?)"
          )
          .run(id, JSON.stringify(initial), initial.ideaTheme ?? "", firebaseUid, firebaseUid, normalizedTeamName, expiresAt, nowIso, nowIso);
        database.exec("COMMIT");
        return {
          status: "saved",
          record: {
            registrationId: id,
            registrationStatus: "draft",
            paymentStatus: "pending",
            data: initial,
            reservationExpiresAt: expiresAt,
            updatedAt: nowIso,
          },
        };
      } catch (error) {
        database.exec("ROLLBACK");
        if (isUniqueError(error)) {
          return { status: "team_taken" };
        }
        throw error;
      }
    },

    createRegistration(id, input, submissionHash, options) {
      const now = options?.nowIso ?? new Date().toISOString();
      const firebaseUid = options?.firebaseUid ?? null;
      const normalizedTeamName = options?.normalizedTeamName ?? null;
      const expiresAt = options?.expiresAt ?? null;

      database.exec("BEGIN IMMEDIATE");
      try {
        expireStaleInternal(now);

        if (firebaseUid) {
          const active = database
            .prepare("SELECT id, registration_status AS registrationStatus FROM local_registrations WHERE active_draft_uid = ?")
            .get(firebaseUid) as { id: string; registrationStatus: string } | undefined;

          if (active) {
            if (normalizedTeamName) {
              const conflict = database
                .prepare("SELECT id FROM local_registrations WHERE normalized_team_name = ? AND id <> ?")
                .get(normalizedTeamName, active.id) as { id: string } | undefined;
              if (conflict) {
                database.exec("ROLLBACK");
                return { error: "team_taken" };
              }
            }
            if (active.registrationStatus === "draft") {
              database
                .prepare(
                  "UPDATE local_registrations SET registration_json = ?, idea_theme = ?, submission_hash = ?, normalized_team_name = ?, registration_status = 'pending_payment', reservation_expires_at = ?, updated_at = ? WHERE id = ?"
                )
                .run(JSON.stringify(input), input.ideaTheme, submissionHash ?? null, normalizedTeamName, expiresAt, now, active.id);
              database
                .prepare("INSERT INTO local_audit_logs (action, entity_id, detail_json, created_at) VALUES (?, ?, ?, ?)")
                .run("registration.submitted", active.id, JSON.stringify({ status: "pending_payment", amount: 150, currency: "INR", ideaTheme: input.ideaTheme }), now);
              database.exec("COMMIT");
              return { registrationId: active.id, duplicate: false };
            }
            database.exec("COMMIT");
            return { registrationId: active.id, duplicate: true };
          }
        }

        if (submissionHash) {
          const existing = database.prepare("SELECT id FROM local_registrations WHERE submission_hash = ?").get(submissionHash) as { id: string } | undefined;
          if (existing) {
            database.exec("COMMIT");
            return { registrationId: existing.id, duplicate: true };
          }
        }

        if (normalizedTeamName) {
          const conflict = database.prepare("SELECT id FROM local_registrations WHERE normalized_team_name = ?").get(normalizedTeamName) as { id: string } | undefined;
          if (conflict) {
            database.exec("ROLLBACK");
            return { error: "team_taken" };
          }
        }

        database
          .prepare(
            "INSERT INTO local_registrations (id, registration_json, idea_theme, submission_hash, firebase_uid, active_draft_uid, normalized_team_name, registration_status, reservation_expires_at, amount, currency, payment_status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, 'pending_payment', ?, 15000, 'INR', 'pending', ?, ?)"
          )
          .run(id, JSON.stringify(input), input.ideaTheme, submissionHash ?? null, firebaseUid, firebaseUid, normalizedTeamName, expiresAt, now, now);
        database
          .prepare("INSERT INTO local_audit_logs (action, entity_id, detail_json, created_at) VALUES (?, ?, ?, ?)")
          .run("registration.submitted", id, JSON.stringify({ status: "pending_payment", amount: 150, currency: "INR", ideaTheme: input.ideaTheme }), now);
        database.exec("COMMIT");
        return { registrationId: id, duplicate: false };
      } catch (error) {
        database.exec("ROLLBACK");
        if (isUniqueError(error)) {
          return { error: "team_taken" };
        }
        throw error;
      }
    },

    getPayment(registrationId) {
      return database
        .prepare("SELECT id AS registrationId, amount, currency, payment_status AS paymentStatus, transaction_reference AS transactionReference FROM local_registrations WHERE id = ?")
        .get(registrationId) as ReturnType<LocalRegistrationStore["getPayment"]>;
    },

    submitPaymentReference({ registrationId, transactionReference, firebaseUid }) {
      const now = new Date().toISOString();
      database.exec("BEGIN IMMEDIATE");
      try {
        const row = database
          .prepare("SELECT payment_status AS paymentStatus, transaction_reference AS transactionReference, firebase_uid AS firebaseUid FROM local_registrations WHERE id = ?")
          .get(registrationId) as { paymentStatus: string; transactionReference: string | null; firebaseUid: string | null } | undefined;
        if (!row) {
          database.exec("ROLLBACK");
          return "missing";
        }
        if (row.firebaseUid && row.firebaseUid !== firebaseUid) {
          database.exec("ROLLBACK");
          return "forbidden";
        }
        if (row.paymentStatus === "processing") {
          database.exec("ROLLBACK");
          return row.transactionReference === transactionReference ? "processing" : "duplicate";
        }
        const duplicate = database.prepare("SELECT id FROM local_registrations WHERE transaction_reference = ? AND id <> ?").get(transactionReference, registrationId);
        if (duplicate) {
          database.exec("ROLLBACK");
          return "duplicate";
        }
        database
          .prepare(
            "UPDATE local_registrations SET transaction_reference = ?, payment_status = 'processing', reservation_expires_at = NULL, active_draft_uid = NULL, updated_at = ? WHERE id = ? AND payment_status = 'pending'"
          )
          .run(transactionReference, now, registrationId);
        database
          .prepare("INSERT INTO local_audit_logs (action, entity_id, detail_json, created_at) VALUES (?, ?, ?, ?)")
          .run("payment.reference_submitted", registrationId, JSON.stringify({ status: "processing", transactionReference }), now);
        database.exec("COMMIT");
        return "processing";
      } catch (error) {
        database.exec("ROLLBACK");
        throw error;
      }
    },

    releaseTeamName(registrationId, reason) {
      const now = new Date().toISOString();
      database.exec("BEGIN IMMEDIATE");
      try {
        const row = database
          .prepare("SELECT registration_status AS registrationStatus, payment_status AS paymentStatus, normalized_team_name AS normalizedTeamName FROM local_registrations WHERE id = ?")
          .get(registrationId) as { registrationStatus: string; paymentStatus: string; normalizedTeamName: string | null } | undefined;
        if (!row) {
          database.exec("ROLLBACK");
          return "missing";
        }
        if (["processing", "verified", "refund_pending"].includes(row.paymentStatus)) {
          database.exec("ROLLBACK");
          return "locked";
        }
        const canRelease =
          ["cancelled", "rejected", "expired"].includes(row.registrationStatus) ||
          ["rejected", "refunded"].includes(row.paymentStatus);
        if (!canRelease) {
          database.exec("ROLLBACK");
          return "not_releasable";
        }
        database
          .prepare("UPDATE local_registrations SET normalized_team_name = NULL, active_draft_uid = NULL, updated_at = ? WHERE id = ?")
          .run(now, registrationId);
        database
          .prepare("INSERT INTO local_audit_logs (action, entity_id, detail_json, created_at) VALUES (?, ?, ?, ?)")
          .run("registration.team_name_released", registrationId, JSON.stringify({ reason, previousTeamName: row.normalizedTeamName }), now);
        database.exec("COMMIT");
        return "released";
      } catch (error) {
        database.exec("ROLLBACK");
        throw error;
      }
    },

    listAllRegistrations() {
      const rows = database
        .prepare(
          "SELECT id, registration_json AS registrationJson, idea_theme AS ideaTheme, amount, currency, payment_status AS paymentStatus, registration_status AS registrationStatus, transaction_reference AS transactionReference, firebase_uid AS firebaseUid, created_at AS createdAt, updated_at AS updatedAt FROM local_registrations WHERE registration_status NOT IN ('draft', 'expired') ORDER BY created_at ASC"
        )
        .all() as Array<{
        id: string;
        registrationJson: string;
        ideaTheme: string;
        amount: number;
        currency: string;
        paymentStatus: string;
        registrationStatus: string;
        transactionReference: string | null;
        firebaseUid: string | null;
        createdAt: string;
        updatedAt: string;
      }>;
      return rows.map(row => ({
        id: row.id,
        input: JSON.parse(row.registrationJson) as RegistrationInput,
        ideaTheme: row.ideaTheme,
        amount: row.amount / 100,
        currency: row.currency,
        paymentStatus: row.paymentStatus,
        registrationStatus: row.registrationStatus,
        transactionReference: row.transactionReference,
        firebaseUid: row.firebaseUid,
        createdAt: row.createdAt,
        updatedAt: row.updatedAt,
      }));
    },

    close() {
      database.close();
      store = undefined;
    },
  };
  return store;
}
