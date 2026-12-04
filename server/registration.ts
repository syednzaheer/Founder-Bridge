import { createHash } from "node:crypto";
import { TRPCError } from "@trpc/server";
import { nanoid } from "nanoid";
import { z } from "zod";
import { and, eq } from "drizzle-orm";
import { auditLogs, ideas, participants, payments, registrations } from "../drizzle/schema";
import { getDb } from "./db";
import { getLocalRegistrationStore } from "./localRegistrationDb";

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

export const paymentReferenceInput = z.object({
  registrationId: z.string().trim().regex(/^FB-[A-Z0-9_-]{10}$/, "Enter a valid registration ID."),
  transactionReference: z.string().trim().min(8, "Enter the full transaction ID from your payment app.").max(160).regex(/^[A-Za-z0-9-]+$/, "Use the transaction ID characters shown in your payment app."),
});

function isRegistrationOpen() {
  const deadline = new Date("2026-12-10T12:00:00+05:30");
  return new Date() < deadline;
}

function computeSubmissionHash(input: z.infer<typeof registrationInput>) {
  const canonical = {
    registrationType: input.registrationType,
    teamSize: input.teamSize,
    teamName: (input.teamName || "").trim().toLowerCase(),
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

export async function createRegistration(rawInput: unknown) {
  const input = registrationInput.parse(rawInput);
  if (!isRegistrationOpen()) {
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
  if (input.registrationType === "team" && !input.teamName) {
    throw new TRPCError({ code: "BAD_REQUEST", message: "Team name is required for team registrations." });
  }

  const submissionHash = computeSubmissionHash(input);
  const db = await getDb();
  const id = `FB-${nanoid(10).toUpperCase()}`;
  if (!db) {
    const localStore = await getLocalRegistrationStore();
    if (!localStore) throw new TRPCError({ code: "PRECONDITION_FAILED", message: "Registration service is not configured yet." });
    const saved = localStore.createRegistration(id, input, submissionHash);
    return { registrationId: saved.registrationId, amount: 150, currency: "INR", status: "pending_payment" as const };
  }
  const existing = await db.select({ id: registrations.id }).from(registrations).where(eq(registrations.submissionHash, submissionHash)).limit(1);
  if (existing[0]) {
    return { registrationId: existing[0].id, amount: 150, currency: "INR", status: "pending_payment" as const };
  }
  try {
    await db.transaction(async tx => {
      await tx.insert(registrations).values({ id, registrationType: input.registrationType, teamName: input.teamName || null, teamSize: input.teamSize, submissionHash, registrationStatus: "pending_payment" });
      await tx.insert(ideas).values({ registrationId: id, theme: input.ideaTheme, title: input.ideaTitle, description: input.ideaDescription });
      await tx.insert(payments).values({ registrationId: id, amount: "150.00", currency: "INR", paymentStatus: "pending" });
      await tx.insert(participants).values(input.participants.map((participant, index) => ({ registrationId: id, fullName: participant.fullName, phone: participant.phone, email: participant.email, emergencyContact: participant.emergencyContact, whatsappConsent: participant.whatsappConsent, isTeamLeader: index === 0 })));
      await tx.insert(auditLogs).values({ action: "registration.submitted", entity: "registration", entityId: id, newState: JSON.stringify({ status: "pending_payment", amount: 150, currency: "INR", ideaTheme: input.ideaTheme }) });
    });
  } catch (error) {
    const code = (error as { code?: string } | null)?.code;
    if (code === "ER_DUP_ENTRY") {
      const concurrent = await db.select({ id: registrations.id }).from(registrations).where(eq(registrations.submissionHash, submissionHash)).limit(1);
      if (concurrent[0]) return { registrationId: concurrent[0].id, amount: 150, currency: "INR", status: "pending_payment" as const };
    }
    throw error;
  }
  return { registrationId: id, amount: 150, currency: "INR", status: "pending_payment" as const };
}

export async function submitPaymentReference(rawInput: unknown) {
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
    const result = localStore.submitPaymentReference(input);
    if (result === "missing") throw new TRPCError({ code: "NOT_FOUND", message: "Registration not found. Check the registration ID and try again." });
    if (result === "duplicate") throw new TRPCError({ code: "CONFLICT", message: "This transaction ID has already been submitted." });
    return { status: "processing" as const, registrationId: input.registrationId };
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
  await db.update(payments).set({ transactionReference: input.transactionReference, paymentStatus: "processing", updatedAt: new Date() })
    .where(and(eq(payments.registrationId, input.registrationId), eq(payments.paymentStatus, "pending")));
  const current = await db.select().from(payments).where(eq(payments.registrationId, input.registrationId)).limit(1);
  if (current[0]?.transactionReference !== input.transactionReference) {
    throw new TRPCError({ code: "CONFLICT", message: "A transaction ID is already submitted for this registration. Contact the organizers if it needs correction." });
  }
  await db.update(registrations).set({ updatedAt: new Date() }).where(eq(registrations.id, input.registrationId));
  await db.insert(auditLogs).values({ action: "payment.reference_submitted", entity: "payment", entityId: input.registrationId, newState: JSON.stringify({ status: "processing", transactionReference: input.transactionReference }) });
  return { status: "processing" as const, registrationId: input.registrationId };
}
