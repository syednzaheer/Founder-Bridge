import { mkdir } from "node:fs/promises";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import type { registrationInput } from "./registration";

const require = createRequire(import.meta.url);

type RegistrationInput = import("zod").infer<typeof registrationInput>;
type PaymentReference = { registrationId: string; transactionReference: string };

export type LocalRegistrationStore = {
  createRegistration(id: string, input: RegistrationInput, submissionHash?: string): { registrationId: string; duplicate: boolean };
  getPayment(registrationId: string): { registrationId: string; amount: number; currency: string; paymentStatus: string; transactionReference: string | null } | undefined;
  submitPaymentReference(reference: PaymentReference): "processing" | "duplicate" | "missing";
  close(): void;
};

let store: LocalRegistrationStore | undefined;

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

  store = {
    createRegistration(id, input, submissionHash) {
      const now = new Date().toISOString();
      const transaction = database.prepare("INSERT INTO local_registrations (id, registration_json, idea_theme, submission_hash, amount, currency, payment_status, created_at, updated_at) VALUES (?, ?, ?, ?, 15000, 'INR', 'pending', ?, ?)");
      const audit = database.prepare("INSERT INTO local_audit_logs (action, entity_id, detail_json, created_at) VALUES (?, ?, ?, ?)");
      database.exec("BEGIN IMMEDIATE");
      try {
        if (submissionHash) {
          const existing = database.prepare("SELECT id FROM local_registrations WHERE submission_hash = ?").get(submissionHash) as { id: string } | undefined;
          if (existing) {
            database.exec("COMMIT");
            return { registrationId: existing.id, duplicate: true };
          }
        }
        transaction.run(id, JSON.stringify(input), input.ideaTheme, submissionHash ?? null, now, now);
        audit.run("registration.submitted", id, JSON.stringify({ status: "pending_payment", amount: 150, currency: "INR", ideaTheme: input.ideaTheme }), now);
        database.exec("COMMIT");
        return { registrationId: id, duplicate: false };
      } catch (error) {
        database.exec("ROLLBACK");
        throw error;
      }
    },
    getPayment(registrationId) {
      return database.prepare("SELECT id AS registrationId, amount, currency, payment_status AS paymentStatus, transaction_reference AS transactionReference FROM local_registrations WHERE id = ?").get(registrationId) as ReturnType<LocalRegistrationStore["getPayment"]>;
    },
    submitPaymentReference({ registrationId, transactionReference }) {
      const now = new Date().toISOString();
      database.exec("BEGIN IMMEDIATE");
      try {
        const row = database.prepare("SELECT payment_status AS paymentStatus, transaction_reference AS transactionReference FROM local_registrations WHERE id = ?").get(registrationId) as { paymentStatus: string; transactionReference: string | null } | undefined;
        if (!row) { database.exec("ROLLBACK"); return "missing"; }
        if (row.paymentStatus === "processing") {
          database.exec("ROLLBACK");
          return row.transactionReference === transactionReference ? "processing" : "duplicate";
        }
        const duplicate = database.prepare("SELECT id FROM local_registrations WHERE transaction_reference = ? AND id <> ?").get(transactionReference, registrationId);
        if (duplicate) { database.exec("ROLLBACK"); return "duplicate"; }
        database.prepare("UPDATE local_registrations SET transaction_reference = ?, payment_status = 'processing', updated_at = ? WHERE id = ? AND payment_status = 'pending'").run(transactionReference, now, registrationId);
        const audit = database.prepare("INSERT INTO local_audit_logs (action, entity_id, detail_json, created_at) VALUES (?, ?, ?, ?)");
        audit.run("payment.reference_submitted", registrationId, JSON.stringify({ status: "processing", transactionReference }), now);
        database.exec("COMMIT");
        return "processing";
      } catch (error) {
        database.exec("ROLLBACK");
        throw error;
      }
    },
    close() {
      database.close();
      store = undefined;
    },
  };
  return store;
}
