import { rm } from "node:fs/promises";
import { createRequire } from "node:module";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createRegistration, paymentReferenceInput, registrationInput, submitPaymentReference } from "./registration";
import { getLocalRegistrationStore } from "./localRegistrationDb";

const require = createRequire(import.meta.url);

function openSqlite(dbPath: string) {
  const { DatabaseSync } = require("node:sqlite") as typeof import("node:sqlite");
  return new DatabaseSync(dbPath);
}

const TEST_DB_PATH = join(process.cwd(), ".local", `sec-val-test-${Date.now()}.sqlite`);
const prevEnv = {
  NODE_ENV: process.env.NODE_ENV,
  DATABASE_URL: process.env.DATABASE_URL,
  FOUNDERBRIDGE_LOCAL_DB_PATH: process.env.FOUNDERBRIDGE_LOCAL_DB_PATH,
};

function baseParticipant(overrides: Record<string, unknown> = {}) {
  return {
    fullName: "Aarav Sharma",
    phone: "+919876543210",
    email: "aarav@example.com",
    emergencyContact: "+919876543211",
    whatsappConsent: true,
    ...overrides,
  };
}

function baseRegistration(overrides: Record<string, unknown> = {}) {
  return {
    registrationType: "individual" as const,
    teamSize: 1,
    participants: [baseParticipant()],
    ideaTitle: "Solar Microgrid Controller",
    ideaDescription: "Smart telemetry for rural solar microgrids.",
    ideaTheme: "Open Innovation" as const,
    informationConfirmed: true as const,
    ...overrides,
  };
}

describe("comprehensive validation, logic, UTR, and security checks", () => {
  beforeAll(async () => {
    const existing = await getLocalRegistrationStore();
    existing?.close();
    process.env.NODE_ENV = "development";
    delete process.env.DATABASE_URL;
    process.env.FOUNDERBRIDGE_LOCAL_DB_PATH = TEST_DB_PATH;
  });

  afterAll(async () => {
    const store = await getLocalRegistrationStore();
    store?.close();
    process.env.NODE_ENV = prevEnv.NODE_ENV;
    if (prevEnv.DATABASE_URL) process.env.DATABASE_URL = prevEnv.DATABASE_URL;
    if (prevEnv.FOUNDERBRIDGE_LOCAL_DB_PATH) {
      process.env.FOUNDERBRIDGE_LOCAL_DB_PATH = prevEnv.FOUNDERBRIDGE_LOCAL_DB_PATH;
    } else {
      delete process.env.FOUNDERBRIDGE_LOCAL_DB_PATH;
    }
    await rm(TEST_DB_PATH, { force: true, maxRetries: 5, retryDelay: 100 }).catch(() => {});
    await rm(`${TEST_DB_PATH}-wal`, { force: true, maxRetries: 5, retryDelay: 100 }).catch(() => {});
    await rm(`${TEST_DB_PATH}-shm`, { force: true, maxRetries: 5, retryDelay: 100 }).catch(() => {});
  });

  it("rejects invalid phone numbers, emails, whitespace-only fields, and oversized inputs", () => {
    // Alphabets in phone
    expect(() => registrationInput.parse(baseRegistration({ participants: [baseParticipant({ phone: "abcdefghij" })] }))).toThrow();
    // Too few / too many digits
    expect(() => registrationInput.parse(baseRegistration({ participants: [baseParticipant({ phone: "987654321" })] }))).toThrow();
    expect(() => registrationInput.parse(baseRegistration({ participants: [baseParticipant({ phone: "987654321012" })] }))).toThrow();
    // Spaces or hyphens in phone
    expect(() => registrationInput.parse(baseRegistration({ participants: [baseParticipant({ phone: "98765 43210" })] }))).toThrow();
    // Invalid emergency contact
    expect(() => registrationInput.parse(baseRegistration({ participants: [baseParticipant({ emergencyContact: "12345" })] }))).toThrow();
    // Invalid emails
    expect(() => registrationInput.parse(baseRegistration({ participants: [baseParticipant({ email: "notanemail" })] }))).toThrow();
    expect(() => registrationInput.parse(baseRegistration({ participants: [baseParticipant({ email: "user@" })] }))).toThrow();
    // Whitespace-only name & extremely long name
    expect(() => registrationInput.parse(baseRegistration({ participants: [baseParticipant({ fullName: "   " })] }))).toThrow();
    expect(() => registrationInput.parse(baseRegistration({ participants: [baseParticipant({ fullName: "A".repeat(161) })] }))).toThrow();
    // Title > 50 words and Description > 250 words
    const fiftyOneWords = Array.from({ length: 51 }, (_, i) => `word${i}`).join(" ");
    const twoFiftyOneWords = Array.from({ length: 251 }, (_, i) => `desc${i}`).join(" ");
    expect(() => registrationInput.parse(baseRegistration({ ideaTitle: fiftyOneWords }))).toThrow();
    expect(() => registrationInput.parse(baseRegistration({ ideaDescription: twoFiftyOneWords }))).toThrow();
    // Missing theme / unconfirmed
    expect(() => registrationInput.parse(baseRegistration({ ideaTheme: "" }))).toThrow();
    expect(() => registrationInput.parse(baseRegistration({ informationConfirmed: false }))).toThrow();
  });

  it("accepts legitimate international emails and enforces team size/participant consistency", async () => {
    const intl = registrationInput.parse(
      baseRegistration({
        participants: [baseParticipant({ email: "akira.tanaka@university.tokyo.jp" })],
      })
    );
    expect(intl.participants[0].email).toBe("akira.tanaka@university.tokyo.jp");

    // Team without teamName rejected
    expect(() =>
      registrationInput.parse(
        baseRegistration({
          registrationType: "team",
          teamSize: 2,
          teamName: "   ",
          participants: [baseParticipant(), baseParticipant({ email: "b@example.com" })],
        })
      )
    ).toThrow();

    // Team size 2 with 3 participants rejected
    expect(() =>
      registrationInput.parse(
        baseRegistration({
          registrationType: "team",
          teamSize: 2,
          teamName: "Alpha",
          participants: [
            baseParticipant(),
            baseParticipant({ email: "b@example.com" }),
            baseParticipant({ email: "c@example.com" }),
          ],
        })
      )
    ).toThrow();

    // Valid Team of 4 charges ₹150 total
    const team4 = await createRegistration(
      baseRegistration({
        registrationType: "team",
        teamSize: 4,
        teamName: "Quad Squad",
        participants: [
          baseParticipant({ email: "p1@example.com" }),
          baseParticipant({ email: "p2@example.com" }),
          baseParticipant({ email: "p3@example.com" }),
          baseParticipant({ email: "p4@example.com" }),
        ],
      })
    );
    expect(team4.amount).toBe(150);
    expect(team4.currency).toBe("INR");
  });

  it("safely stores XSS and SQLi payloads as inert text without corrupting SQLite", async () => {
    const xssAndSqli = await createRegistration(
      baseRegistration({
        participants: [
          baseParticipant({
            fullName: "<script>alert('xss')</script> O'Reilly",
            email: "xss.test@example.com",
          }),
        ],
        ideaTitle: "'; DROP TABLE local_registrations; --",
        ideaDescription: "<img src=x onerror=alert(1)> Safe description.",
      })
    );

    const db = openSqlite(TEST_DB_PATH);
    const row = db
      .prepare("SELECT registration_json FROM local_registrations WHERE id = ?")
      .get(xssAndSqli.registrationId) as { registration_json: string };
    const stored = JSON.parse(row.registration_json);
    expect(stored.ideaTitle).toBe("'; DROP TABLE local_registrations; --");
    expect(stored.participants[0].fullName).toBe("<script>alert('xss')</script> O'Reilly");
    db.close();
  });

  it("validates UTR formats, preserves leading zeros as text, and blocks duplicate UTRs", async () => {
    expect(() => paymentReferenceInput.parse({ registrationId: "FB-1234567890", transactionReference: "" })).toThrow();
    expect(() => paymentReferenceInput.parse({ registrationId: "FB-1234567890", transactionReference: "SHORT" })).toThrow();
    expect(() => paymentReferenceInput.parse({ registrationId: "FB-1234567890", transactionReference: "UTR@INVALID!" })).toThrow();
    expect(() => paymentReferenceInput.parse({ registrationId: "FB-1234567890", transactionReference: "A".repeat(161) })).toThrow();

    const regA = await createRegistration(baseRegistration({ ideaTitle: "UTR Test A" }));
    const regB = await createRegistration(baseRegistration({ ideaTitle: "UTR Test B" }));

    // Leading zeros + hyphen preserved as string
    const payA = await submitPaymentReference({
      registrationId: regA.registrationId,
      transactionReference: "000098765432-FB",
    });
    expect(payA.status).toBe("processing");

    // Duplicate UTR on another registration rejected
    await expect(
      submitPaymentReference({
        registrationId: regB.registrationId,
        transactionReference: "000098765432-FB",
      })
    ).rejects.toThrow(/already been submitted/i);

    // Non-existent registration rejected
    await expect(
      submitPaymentReference({
        registrationId: "FB-NONEXIST12",
        transactionReference: "VALIDUTR12345",
      })
    ).rejects.toThrow(/not found/i);
  });
});
