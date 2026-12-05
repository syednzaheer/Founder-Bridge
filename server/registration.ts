import { createHash } from "node:crypto";
import { TRPCError } from "@trpc/server";
import { nanoid } from "nanoid";
import { z } from "zod";
import { and, eq, inArray, isNotNull, lt, ne } from "drizzle-orm";
import { auditLogs, ideas, participants, payments, registrations } from "../drizzle/schema";
import { getDb } from "./db";
import { getLocalRegistrationStore, type ActiveDraftRecord, type DraftPayload } from "./localRegistrationDb";

export const REGISTRATION_DEADLINE = new Date("2026-12-10T12:00:00+05:30");
const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000;

export function normalizeTeamName(name: string): string {
  return name.trim().replace(/\s+/g, " ").toLowerCase();
}

export function computeReservationExpiry(now: Date = new Date()): Date | null {
  if (now >= REGISTRATION_DEADLINE) return null;
  const sevenDaysOut = new Date(now.getTime() + SEVEN_DAYS_MS);
  return sevenDaysOut < REGISTRATION_DEADLINE ? sevenDaysOut : REGISTRATION_DEADLINE;
}

export const participantInput = z.object({
  fullName: z.string().trim().min(2).max(160),
  phone: z.string().regex(/^(?:\+91|91)?[6-9]\d{9}$/, "Enter a valid Indian mobile number"),
  email: z.string().trim().email().max(320),
  emergencyContact: z.string().regex(/^(?:\+91|91)?[6-9]\d{9}$/, "Enter a valid emergency contact number"),
  whatsappConsent: z.boolean(),
});

export const registrationInput = z.object({
  registrationType: z.enum(["individual", "team"]),
  teamSize: z.number().int().min(1).max(4),
  teamName: z.string().trim().max(160).optional(),
  participants: z.array(participantInput).min(1).max(4),
  ideaTitle: z.string().trim().max(500).refine(value => value.split(/\s+/).filter(Boolean).length <= 50, "Idea title must be 50 words or fewer."),
  ideaDescription: z.string().trim().max(2500).refine(value => value.split(/\s+/).filter(Boolean).length <= 250, "Idea description must be 250 words or fewer."),
  ideaTheme: z.enum(["HealthTech & MedTech", "AI, Machine Learning & Automation", "Cybersecurity & Digital Trust", "FinTech & Financial Innovation", "EdTech & Future of Learning", "Open Innovation"]),
  informationConfirmed: z.literal(true),
}).superRefine((input, ctx) => {
  if (input.participants.length !== input.teamSize) {
    ctx.addIssue({ code: "custom", path: ["participants"], message: "Participant count must match the selected registration type." });
  }
  if (input.registrationType === "individual" && input.teamSize !== 1) {
    ctx.addIssue({ code: "custom", path: ["teamSize"], message: "Individual registrations must contain one participant." });
  }
  if (input.registrationType === "team" && input.teamSize < 2) {
    ctx.addIssue({ code: "custom", path: ["teamSize"], message: "Teams must contain two to four participants." });
  }
  if (input.registrationType === "team" && !input.teamName?.trim()) {
    ctx.addIssue({ code: "custom", path: ["teamName"], message: "Team name is required for team registrations." });
  }
});

export const draftInput = z.object({
  registrationType: z.enum(["individual", "team"]).optional(),
  teamSize: z.number().int().min(1).max(4).optional(),
  teamName: z.string().max(160).optional(),
  participants: z
    .array(
      z.object({
        fullName: z.string().max(160).optional(),
        phone: z.string().max(20).optional(),
        email: z.string().max(320).optional(),
        emergencyContact: z.string().max(20).optional(),
        whatsappConsent: z.boolean().optional(),
      })
    )
    .max(4)
    .optional(),
  ideaTitle: z.string().max(500).optional(),
  ideaDescription: z.string().max(2500).optional(),
  ideaTheme: z.string().max(120).optional(),
});

export const paymentReferenceInput = z.object({
  registrationId: z.string().trim().regex(/^FB-[A-Z0-9_-]{10}$/, "Enter a valid registration ID."),
  transactionReference: z.string().trim().min(8, "Enter the full transaction ID from your payment app.").max(160).regex(/^[A-Za-z0-9-]+$/, "Use the transaction ID characters shown in your payment app."),
});

function isRegistrationOpen(now: Date = new Date()) {
  return now < REGISTRATION_DEADLINE;
}

function computeSubmissionHash(input: z.infer<typeof registrationInput>) {
  const canonical = {
    registrationType: input.registrationType,
    teamSize: input.teamSize,
    teamName: normalizeTeamName(input.teamName || ""),
    participants: input.participants.map(p => ({
      fullName: p.fullName.trim().toLowerCase(),
      phone: p.phone.trim(),
      email: p.email.trim().toLowerCase(),
      emergencyContact: p.emergencyContact.trim(),
    })),
    ideaTheme: input.ideaTheme,
    ideaTitle: input.ideaTitle.trim().toLowerCase(),
    ideaDescription: input.ideaDescription.trim().toLowerCase(),
  };
  return createHash("sha256").update(JSON.stringify(canonical)).digest("hex");
}

function getMysqlErrorTarget(error: unknown): { isDup: boolean; text: string } {
  const err = error as { code?: string; message?: string; sqlMessage?: string } | null;
  const isDup = err?.code === "ER_DUP_ENTRY";
  const text = `${err?.message ?? ""} ${err?.sqlMessage ?? ""}`;
  return { isDup, text };
}

function mergeMySqlDraft(existing: DraftPayload, incoming: DraftPayload): DraftPayload {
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

async function expireStaleMySqlReservations(db: NonNullable<Awaited<ReturnType<typeof getDb>>>, now: Date) {
  const staleRows = await db
    .select({ id: registrations.id })
    .from(registrations)
    .innerJoin(payments, eq(payments.registrationId, registrations.id))
    .where(
      and(
        inArray(registrations.registrationStatus, ["draft", "pending_payment"]),
        eq(payments.paymentStatus, "pending"),
        isNotNull(registrations.reservationExpiresAt),
        lt(registrations.reservationExpiresAt, now)
      )
    );

  if (staleRows.length === 0) return 0;
  const staleIds = staleRows.map(r => r.id);
  await db
    .update(registrations)
    .set({
      registrationStatus: "expired",
      normalizedTeamName: null,
      activeDraftUid: null,
      updatedAt: now,
    })
    .where(inArray(registrations.id, staleIds));
  return staleIds.length;
}

export async function getDraftForUser(firebaseUid: string, now: Date = new Date()): Promise<ActiveDraftRecord | null> {
  const refreshedExpiry = computeReservationExpiry(now);
  const db = await getDb();
  if (!db) {
    const localStore = await getLocalRegistrationStore();
    if (!localStore) throw new TRPCError({ code: "PRECONDITION_FAILED", message: "Registration service is not configured yet." });
    const active = localStore.getActiveByUid(firebaseUid, now.toISOString(), refreshedExpiry?.toISOString() ?? null);
    return active ?? null;
  }

  await expireStaleMySqlReservations(db, now);
  const activeRows = await db
    .select()
    .from(registrations)
    .where(eq(registrations.activeDraftUid, firebaseUid))
    .limit(1);
  const reg = activeRows[0];
  if (!reg) return null;

  const [participantRows, ideaRows, paymentRows] = await Promise.all([
    db.select().from(participants).where(eq(participants.registrationId, reg.id)),
    db.select().from(ideas).where(eq(ideas.registrationId, reg.id)).limit(1),
    db.select().from(payments).where(eq(payments.registrationId, reg.id)).limit(1),
  ]);

  if (refreshedExpiry) {
    await db
      .update(registrations)
      .set({ reservationExpiresAt: refreshedExpiry, updatedAt: now })
      .where(eq(registrations.id, reg.id));
  }

  return {
    registrationId: reg.id,
    registrationStatus: reg.registrationStatus,
    paymentStatus: paymentRows[0]?.paymentStatus ?? "pending",
    data: {
      registrationType: reg.registrationType,
      teamSize: reg.teamSize,
      teamName: reg.teamName ?? "",
      participants: participantRows.map(p => ({
        fullName: p.fullName,
        phone: p.phone,
        email: p.email,
        emergencyContact: p.emergencyContact,
        whatsappConsent: p.whatsappConsent,
      })),
      ideaTitle: ideaRows[0]?.title ?? "",
      ideaDescription: ideaRows[0]?.description ?? "",
      ideaTheme: ideaRows[0]?.theme ?? "",
    },
    reservationExpiresAt: refreshedExpiry?.toISOString() ?? reg.reservationExpiresAt?.toISOString() ?? null,
    updatedAt: now.toISOString(),
  };
}

export async function saveDraftForUser(
  firebaseUid: string,
  rawDraft: unknown,
  now: Date = new Date()
): Promise<ActiveDraftRecord> {
  if (!isRegistrationOpen(now)) {
    throw new TRPCError({ code: "PRECONDITION_FAILED", message: "Registration closed at 12:00 PM IST on 10 December 2026." });
  }
  const input = draftInput.parse(rawDraft);
  const expiresAt = computeReservationExpiry(now);
  const normalizedTeamName =
    input.registrationType === "team" && input.teamName?.trim()
      ? normalizeTeamName(input.teamName)
      : input.registrationType === "individual"
        ? null
        : input.teamName?.trim()
          ? normalizeTeamName(input.teamName)
          : null;

  const db = await getDb();
  const id = `FB-${nanoid(10).toUpperCase()}`;
  if (!db) {
    const localStore = await getLocalRegistrationStore();
    if (!localStore) throw new TRPCError({ code: "PRECONDITION_FAILED", message: "Registration service is not configured yet." });
    const res = localStore.saveDraft({
      id,
      firebaseUid,
      data: input,
      normalizedTeamName,
      expiresAt: expiresAt?.toISOString() ?? null,
      nowIso: now.toISOString(),
    });
    if (res.status === "team_taken") {
      throw new TRPCError({ code: "CONFLICT", message: "This team name is already taken. Please choose a different team name." });
    }
    return res.record;
  }

  await expireStaleMySqlReservations(db, now);
  const existing = await getDraftForUser(firebaseUid, now);

  if (existing && existing.registrationStatus === "pending_payment") {
    return existing;
  }

  if (normalizedTeamName) {
    const conflict = await db
      .select({ id: registrations.id })
      .from(registrations)
      .where(
        existing
          ? and(eq(registrations.normalizedTeamName, normalizedTeamName), ne(registrations.id, existing.registrationId))
          : eq(registrations.normalizedTeamName, normalizedTeamName)
      )
      .limit(1);
    if (conflict[0]) {
      throw new TRPCError({ code: "CONFLICT", message: "This team name is already taken. Please choose a different team name." });
    }
  }

  const merged = mergeMySqlDraft(existing?.data ?? {}, input);
  const targetId = existing?.registrationId ?? id;
  const finalNormTeamName =
    merged.registrationType === "team" && merged.teamName?.trim() ? normalizeTeamName(merged.teamName) : null;

  try {
    await db.transaction(async tx => {
      if (existing) {
        await tx
          .update(registrations)
          .set({
            registrationType: merged.registrationType ?? "individual",
            teamName: merged.teamName?.trim() ? merged.teamName.trim() : null,
            normalizedTeamName: finalNormTeamName,
            teamSize: merged.teamSize ?? 1,
            reservationExpiresAt: expiresAt,
            updatedAt: now,
          })
          .where(eq(registrations.id, targetId));

        await tx.delete(participants).where(eq(participants.registrationId, targetId));
        if ((merged.participants ?? []).length > 0) {
          await tx.insert(participants).values(
            (merged.participants ?? []).map((p, index) => ({
              registrationId: targetId,
              fullName: p.fullName ?? "",
              phone: p.phone ?? "",
              email: p.email ?? "",
              emergencyContact: p.emergencyContact ?? "",
              whatsappConsent: Boolean(p.whatsappConsent),
              isTeamLeader: index === 0,
            }))
          );
        }
        await tx
          .update(ideas)
          .set({
            theme: merged.ideaTheme ?? "",
            title: merged.ideaTitle ?? "",
            description: merged.ideaDescription ?? "",
          })
          .where(eq(ideas.registrationId, targetId));
      } else {
        await tx.insert(registrations).values({
          id: targetId,
          registrationType: merged.registrationType ?? "individual",
          teamName: merged.teamName?.trim() ? merged.teamName.trim() : null,
          normalizedTeamName: finalNormTeamName,
          teamSize: merged.teamSize ?? 1,
          firebaseUid,
          activeDraftUid: firebaseUid,
          registrationStatus: "draft",
          reservationExpiresAt: expiresAt,
          submittedAt: now,
          updatedAt: now,
        });
        await tx.insert(ideas).values({
          registrationId: targetId,
          theme: merged.ideaTheme ?? "",
          title: merged.ideaTitle ?? "",
          description: merged.ideaDescription ?? "",
        });
        await tx.insert(payments).values({
          registrationId: targetId,
          amount: "150.00",
          currency: "INR",
          paymentStatus: "pending",
        });
        if ((merged.participants ?? []).length > 0) {
          await tx.insert(participants).values(
            (merged.participants ?? []).map((p, index) => ({
              registrationId: targetId,
              fullName: p.fullName ?? "",
              phone: p.phone ?? "",
              email: p.email ?? "",
              emergencyContact: p.emergencyContact ?? "",
              whatsappConsent: Boolean(p.whatsappConsent),
              isTeamLeader: index === 0,
            }))
          );
        }
      }
    });
  } catch (error) {
    const { isDup, text } = getMysqlErrorTarget(error);
    if (isDup) {
      if (text.includes("normalized_team_name")) {
        throw new TRPCError({ code: "CONFLICT", message: "This team name is already taken. Please choose a different team name." });
      }
      if (text.includes("active_draft_uid")) {
        const concurrent = await getDraftForUser(firebaseUid, now);
        if (concurrent) return concurrent;
      }
    }
    throw error;
  }

  return {
    registrationId: targetId,
    registrationStatus: "draft",
    paymentStatus: "pending",
    data: merged,
    reservationExpiresAt: expiresAt?.toISOString() ?? null,
    updatedAt: now.toISOString(),
  };
}

export async function createRegistration(
  rawInput: unknown,
  options?: { firebaseUid?: string; now?: Date }
) {
  const now = options?.now ?? new Date();
  const input = registrationInput.parse(rawInput);
  if (!isRegistrationOpen(now)) {
    throw new TRPCError({ code: "PRECONDITION_FAILED", message: "Registration closed at 12:00 PM IST on 10 December 2026." });
  }
  if (input.registrationType === "individual" && input.teamSize !== 1) {
    throw new TRPCError({ code: "BAD_REQUEST", message: "Individual registrations must contain one participant." });
  }
  if (input.registrationType === "team" && (input.teamSize < 2 || input.teamSize > 4)) {
    throw new TRPCError({ code: "BAD_REQUEST", message: "Teams must contain two to four participants." });
  }
  if (input.participants.length !== input.teamSize) {
    throw new TRPCError({ code: "BAD_REQUEST", message: "Participant count does not match the selected registration type." });
  }
  if (input.registrationType === "team" && !input.teamName?.trim()) {
    throw new TRPCError({ code: "BAD_REQUEST", message: "Team name is required for team registrations." });
  }

  const normalizedTeamName =
    input.registrationType === "team" && input.teamName?.trim() ? normalizeTeamName(input.teamName) : null;
  const submissionHash = computeSubmissionHash(input);
  const expiresAt = computeReservationExpiry(now);
  const firebaseUid = options?.firebaseUid;

  const db = await getDb();
  const id = `FB-${nanoid(10).toUpperCase()}`;
  if (!db) {
    const localStore = await getLocalRegistrationStore();
    if (!localStore) throw new TRPCError({ code: "PRECONDITION_FAILED", message: "Registration service is not configured yet." });
    const saved = localStore.createRegistration(id, input, submissionHash, {
      firebaseUid,
      normalizedTeamName,
      expiresAt: expiresAt?.toISOString() ?? null,
      nowIso: now.toISOString(),
    });
    if ("error" in saved) {
      throw new TRPCError({ code: "CONFLICT", message: "This team name is already taken. Please choose a different team name." });
    }
    return { registrationId: saved.registrationId, amount: 150, currency: "INR", status: "pending_payment" as const };
  }

  await expireStaleMySqlReservations(db, now);

  if (firebaseUid) {
    const activeRows = await db
      .select({ id: registrations.id, registrationStatus: registrations.registrationStatus, submissionHash: registrations.submissionHash })
      .from(registrations)
      .where(eq(registrations.activeDraftUid, firebaseUid))
      .limit(1);
    const active = activeRows[0];
    if (active) {
      // Identical resubmission: nothing to change. Different details on an unpaid registration fall through
      // and are applied in place (the old code silently returned the stale registration).
      if (active.registrationStatus === "pending_payment" && active.submissionHash === submissionHash) {
        return { registrationId: active.id, amount: 150, currency: "INR", status: "pending_payment" as const };
      }
      if (normalizedTeamName) {
        const conflict = await db
          .select({ id: registrations.id })
          .from(registrations)
          .where(and(eq(registrations.normalizedTeamName, normalizedTeamName), ne(registrations.id, active.id)))
          .limit(1);
        if (conflict[0]) {
          throw new TRPCError({ code: "CONFLICT", message: "This team name is already taken. Please choose a different team name." });
        }
      }
      try {
        await db.transaction(async tx => {
          await tx
            .update(registrations)
            .set({
              registrationType: input.registrationType,
              teamName: input.teamName?.trim() || null,
              normalizedTeamName,
              teamSize: input.teamSize,
              submissionHash,
              registrationStatus: "pending_payment",
              reservationExpiresAt: expiresAt,
              updatedAt: now,
            })
            .where(eq(registrations.id, active.id));
          await tx
            .update(ideas)
            .set({ theme: input.ideaTheme, title: input.ideaTitle, description: input.ideaDescription })
            .where(eq(ideas.registrationId, active.id));
          await tx.delete(participants).where(eq(participants.registrationId, active.id));
          await tx.insert(participants).values(
            input.participants.map((participant, index) => ({
              registrationId: active.id,
              fullName: participant.fullName,
              phone: participant.phone,
              email: participant.email,
              emergencyContact: participant.emergencyContact,
              whatsappConsent: participant.whatsappConsent,
              isTeamLeader: index === 0,
            }))
          );
          await tx.insert(auditLogs).values({
            action: "registration.submitted",
            entity: "registration",
            entityId: active.id,
            newState: JSON.stringify({ status: "pending_payment", amount: 150, currency: "INR", ideaTheme: input.ideaTheme }),
          });
        });
      } catch (error) {
        const { isDup, text } = getMysqlErrorTarget(error);
        if (isDup && text.includes("normalized_team_name")) {
          throw new TRPCError({ code: "CONFLICT", message: "This team name is already taken. Please choose a different team name." });
        }
        if (isDup && text.includes("submission_hash")) {
          throw new TRPCError({ code: "CONFLICT", message: "An identical registration already exists." });
        }
        throw error;
      }
      return { registrationId: active.id, amount: 150, currency: "INR", status: "pending_payment" as const };
    }
  }

  if (firebaseUid) {
    // A user whose payment is already submitted/verified must not be able to create a second registration.
    const paid = await db
      .select({ id: registrations.id, submissionHash: registrations.submissionHash })
      .from(registrations)
      .innerJoin(payments, eq(payments.registrationId, registrations.id))
      .where(
        and(
          eq(registrations.firebaseUid, firebaseUid),
          inArray(payments.paymentStatus, ["processing", "verified"]),
          inArray(registrations.registrationStatus, ["pending_payment", "submitted", "confirmed"])
        )
      )
      .limit(1);
    if (paid[0]) {
      if (paid[0].submissionHash === submissionHash) {
        return { registrationId: paid[0].id, amount: 150, currency: "INR", status: "pending_payment" as const };
      }
      throw new TRPCError({
        code: "CONFLICT",
        message: `You already have registration ${paid[0].id} with a payment submitted. Contact the organizers to change it.`,
      });
    }
  }

  const existing = await db
    .select({ id: registrations.id, firebaseUid: registrations.firebaseUid })
    .from(registrations)
    .where(eq(registrations.submissionHash, submissionHash))
    .limit(1);
  if (existing[0]) {
    if ((existing[0].firebaseUid ?? null) !== (firebaseUid ?? null)) {
      throw new TRPCError({ code: "CONFLICT", message: "An identical registration already exists." });
    }
    return { registrationId: existing[0].id, amount: 150, currency: "INR", status: "pending_payment" as const };
  }

  if (normalizedTeamName) {
    const conflict = await db.select({ id: registrations.id }).from(registrations).where(eq(registrations.normalizedTeamName, normalizedTeamName)).limit(1);
    if (conflict[0]) {
      throw new TRPCError({ code: "CONFLICT", message: "This team name is already taken. Please choose a different team name." });
    }
  }

  try {
    await db.transaction(async tx => {
      await tx.insert(registrations).values({
        id,
        registrationType: input.registrationType,
        teamName: input.teamName?.trim() || null,
        normalizedTeamName,
        teamSize: input.teamSize,
        firebaseUid: firebaseUid ?? null,
        activeDraftUid: firebaseUid ?? null,
        submissionHash,
        registrationStatus: "pending_payment",
        reservationExpiresAt: expiresAt,
      });
      await tx.insert(ideas).values({ registrationId: id, theme: input.ideaTheme, title: input.ideaTitle, description: input.ideaDescription });
      await tx.insert(payments).values({ registrationId: id, amount: "150.00", currency: "INR", paymentStatus: "pending" });
      await tx.insert(participants).values(input.participants.map((participant, index) => ({ registrationId: id, fullName: participant.fullName, phone: participant.phone, email: participant.email, emergencyContact: participant.emergencyContact, whatsappConsent: participant.whatsappConsent, isTeamLeader: index === 0 })));
      await tx.insert(auditLogs).values({ action: "registration.submitted", entity: "registration", entityId: id, newState: JSON.stringify({ status: "pending_payment", amount: 150, currency: "INR", ideaTheme: input.ideaTheme }) });
    });
  } catch (error) {
    const { isDup, text } = getMysqlErrorTarget(error);
    if (isDup) {
      if (text.includes("normalized_team_name")) {
        throw new TRPCError({ code: "CONFLICT", message: "This team name is already taken. Please choose a different team name." });
      }
      if (firebaseUid && text.includes("active_draft_uid")) {
        const concurrent = await db.select({ id: registrations.id }).from(registrations).where(eq(registrations.activeDraftUid, firebaseUid)).limit(1);
        if (concurrent[0]) return { registrationId: concurrent[0].id, amount: 150, currency: "INR", status: "pending_payment" as const };
      }
      const concurrent = await db.select({ id: registrations.id, firebaseUid: registrations.firebaseUid }).from(registrations).where(eq(registrations.submissionHash, submissionHash)).limit(1);
      if (concurrent[0] && (concurrent[0].firebaseUid ?? null) === (firebaseUid ?? null)) {
        return { registrationId: concurrent[0].id, amount: 150, currency: "INR", status: "pending_payment" as const };
      }
      if (concurrent[0]) throw new TRPCError({ code: "CONFLICT", message: "An identical registration already exists." });
    }
    throw error;
  }
  return { registrationId: id, amount: 150, currency: "INR", status: "pending_payment" as const };
}

export async function submitPaymentReference(
  rawInput: unknown,
  options?: { firebaseUid?: string }
) {
  const input = paymentReferenceInput.parse(rawInput);
  const db = await getDb();
  if (!db) {
    const localStore = await getLocalRegistrationStore();
    if (!localStore) throw new TRPCError({ code: "PRECONDITION_FAILED", message: "Payment confirmation service is not configured yet." });
    const existing = localStore.getPayment(input.registrationId);
    if (!existing) throw new TRPCError({ code: "NOT_FOUND", message: "Registration not found. Check the registration ID and try again." });
    if (existing.paymentStatus === "verified") return { status: "verified" as const, registrationId: input.registrationId };
    if (existing.paymentStatus === "processing") {
      if (existing.transactionReference === input.transactionReference) return { status: "processing" as const, registrationId: input.registrationId };
      throw new TRPCError({ code: "CONFLICT", message: "A transaction ID is already submitted for this registration. Contact the organizers if it needs correction." });
    }
    const result = localStore.submitPaymentReference({
      ...input,
      firebaseUid: options?.firebaseUid,
    });
    if (result === "forbidden") throw new TRPCError({ code: "FORBIDDEN", message: "You are not authorized to submit payment for this registration." });
    if (result === "missing") throw new TRPCError({ code: "NOT_FOUND", message: "Registration not found. Check the registration ID and try again." });
    if (result === "duplicate") throw new TRPCError({ code: "CONFLICT", message: "This transaction ID has already been submitted." });
    return { status: "processing" as const, registrationId: input.registrationId };
  }

  const [regRow] = await db.select({ firebaseUid: registrations.firebaseUid }).from(registrations).where(eq(registrations.id, input.registrationId)).limit(1);
  if (!regRow) throw new TRPCError({ code: "NOT_FOUND", message: "Registration not found. Check the registration ID and try again." });
  if (regRow.firebaseUid && regRow.firebaseUid !== options?.firebaseUid) {
    throw new TRPCError({ code: "FORBIDDEN", message: "You are not authorized to submit payment for this registration." });
  }

  const existing = await db.select().from(payments).where(eq(payments.registrationId, input.registrationId)).limit(1);
  if (!existing[0]) throw new TRPCError({ code: "NOT_FOUND", message: "Registration not found. Check the registration ID and try again." });
  if (existing[0].paymentStatus === "verified") return { status: "verified" as const, registrationId: input.registrationId };
  if (existing[0].paymentStatus === "processing") {
    if (existing[0].transactionReference === input.transactionReference) return { status: "processing" as const, registrationId: input.registrationId };
    throw new TRPCError({ code: "CONFLICT", message: "A transaction ID is already submitted for this registration. Contact the organizers if it needs correction." });
  }
  const duplicateReference = await db.select({ registrationId: payments.registrationId }).from(payments).where(eq(payments.transactionReference, input.transactionReference)).limit(1);
  if (duplicateReference[0] && duplicateReference[0].registrationId !== input.registrationId) {
    throw new TRPCError({ code: "CONFLICT", message: "This transaction ID has already been submitted." });
  }
  try {
    await db.update(payments).set({ transactionReference: input.transactionReference, paymentStatus: "processing", updatedAt: new Date() })
      .where(and(eq(payments.registrationId, input.registrationId), eq(payments.paymentStatus, "pending")));
  } catch (error) {
    if (getMysqlErrorTarget(error).isDup) throw new TRPCError({ code: "CONFLICT", message: "This transaction ID has already been submitted." });
    throw error;
  }
  const current = await db.select().from(payments).where(eq(payments.registrationId, input.registrationId)).limit(1);
  if (current[0]?.transactionReference !== input.transactionReference) {
    throw new TRPCError({ code: "CONFLICT", message: "A transaction ID is already submitted for this registration. Contact the organizers if it needs correction." });
  }
  // Clear reservation expiry & activeDraftUid while retaining normalizedTeamName permanently
  await db.update(registrations).set({ reservationExpiresAt: null, activeDraftUid: null, updatedAt: new Date() }).where(eq(registrations.id, input.registrationId));
  await db.insert(auditLogs).values({ action: "payment.reference_submitted", entity: "payment", entityId: input.registrationId, newState: JSON.stringify({ status: "processing", transactionReference: input.transactionReference }) });
  return { status: "processing" as const, registrationId: input.registrationId };
}

export async function releaseTeamNameReservation(registrationId: string, reason: string) {
  const db = await getDb();
  if (!db) {
    const localStore = await getLocalRegistrationStore();
    if (!localStore) throw new TRPCError({ code: "PRECONDITION_FAILED", message: "Registration service is not configured yet." });
    const res = localStore.releaseTeamName(registrationId, reason);
    if (res === "missing") throw new TRPCError({ code: "NOT_FOUND", message: "Registration not found." });
    if (res === "locked") throw new TRPCError({ code: "CONFLICT", message: "Cannot release team name while payment is processing, verified, or refund pending." });
    if (res === "not_releasable") throw new TRPCError({ code: "PRECONDITION_FAILED", message: "Team name can only be released for rejected, cancelled, or expired registrations." });
    return { status: "released" as const, registrationId };
  }

  const [reg] = await db.select().from(registrations).where(eq(registrations.id, registrationId)).limit(1);
  if (!reg) throw new TRPCError({ code: "NOT_FOUND", message: "Registration not found." });
  const [pay] = await db.select().from(payments).where(eq(payments.registrationId, registrationId)).limit(1);
  if (pay && ["processing", "verified", "refund_pending"].includes(pay.paymentStatus)) {
    throw new TRPCError({ code: "CONFLICT", message: "Cannot release team name while payment is processing, verified, or refund pending." });
  }
  const canRelease =
    ["cancelled", "rejected", "expired"].includes(reg.registrationStatus) ||
    (pay && ["rejected", "refunded"].includes(pay.paymentStatus));
  if (!canRelease) {
    throw new TRPCError({ code: "PRECONDITION_FAILED", message: "Team name can only be released for rejected, cancelled, or expired registrations." });
  }

  await db
    .update(registrations)
    .set({ normalizedTeamName: null, activeDraftUid: null, updatedAt: new Date() })
    .where(eq(registrations.id, registrationId));
  await db.insert(auditLogs).values({
    action: "registration.team_name_released",
    entity: "registration",
    entityId: registrationId,
    newState: JSON.stringify({ reason, previousTeamName: reg.normalizedTeamName }),
  });
  return { status: "released" as const, registrationId };
}
