import { rm } from "node:fs/promises";
import { createRequire } from "node:module";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createRegistration, submitPaymentReference } from "./registration";
import { getLocalRegistrationStore } from "./localRegistrationDb";

const require = createRequire(import.meta.url);

function openSqlite(dbPath: string) {
  const { DatabaseSync } = require("node:sqlite") as typeof import("node:sqlite");
  return new DatabaseSync(dbPath);
}

const THEMES = [
  "HealthTech & MedTech",
  "AI, Machine Learning & Automation",
  "Cybersecurity & Digital Trust",
  "FinTech & Financial Innovation",
  "EdTech & Future of Learning",
  "Open Innovation",
] as const;

const TEST_DB_PATH = join(process.cwd(), ".local", `capacity-test-${Date.now()}.sqlite`);
const prevEnv = {
  NODE_ENV: process.env.NODE_ENV,
  DATABASE_URL: process.env.DATABASE_URL,
  FOUNDERBRIDGE_LOCAL_DB_PATH: process.env.FOUNDERBRIDGE_LOCAL_DB_PATH,
};

function makePayload(index: number) {
  const teamSize = (index % 4) + 1;
  const registrationType = teamSize === 1 ? "individual" : "team";
  const theme = THEMES[index % THEMES.length];
  const phoneSuffix = String(100000000 + index).slice(-9);

  const participants = Array.from({ length: teamSize }, (_, pIdx) => ({
    fullName: `Participant ${index}-${pIdx}`,
    phone: `+919${phoneSuffix}`,
    email: `applicant.${index}.${pIdx}@example.com`,
    emergencyContact: `+918${phoneSuffix}`,
    whatsappConsent: pIdx % 2 === 0,
  }));

  return {
    registrationType,
    teamSize,
    teamName: teamSize > 1 ? `Team Horizon ${index}` : undefined,
    participants,
    ideaTitle: `Idea Submission ${index} for ${theme}`,
    ideaDescription: `Detailed proposal number ${index} addressing ${theme} challenges.`,
    ideaTheme: theme,
    informationConfirmed: true as const,
  };
}

describe("registration storage capacity (200+ concurrent applications)", () => {
  beforeAll(async () => {
    const existingStore = await getLocalRegistrationStore();
    existingStore?.close();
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

  it("handles 200 concurrent individual and team registrations with UTRs and theme fidelity", async () => {
    const total = 200;
    const payloads = Array.from({ length: total }, (_, i) => makePayload(i));

    const created = await Promise.all(payloads.map(payload => createRegistration(payload)));
    expect(created).toHaveLength(total);
    const uniqueIds = new Set(created.map(r => r.registrationId));
    expect(uniqueIds.size).toBe(total);

    // Submit 200 concurrent UTR/payment references (preserving leading zeros as text)
    const utrs = created.map((reg, i) => ({
      registrationId: reg.registrationId,
      transactionReference: `000UTR${String(i).padStart(6, "0")}`,
    }));
    const payments = await Promise.all(utrs.map(u => submitPaymentReference(u)));
    expect(payments.every(p => p.status === "processing")).toBe(true);

    // Verify all 200 rows directly in SQLite
    const db = openSqlite(TEST_DB_PATH);
    const countRow = db.prepare("SELECT COUNT(*) AS cnt FROM local_registrations").get() as { cnt: number };
    expect(countRow.cnt).toBe(total);

    const sampleRow = db
      .prepare("SELECT id, registration_json, idea_theme, transaction_reference, payment_status FROM local_registrations WHERE id = ?")
      .get(created[42].registrationId) as {
      id: string;
      registration_json: string;
      idea_theme: string;
      transaction_reference: string;
      payment_status: string;
    };
    const parsed = JSON.parse(sampleRow.registration_json);
    expect(sampleRow.idea_theme).toBe(THEMES[42 % THEMES.length]);
    expect(parsed.ideaTheme).toBe(THEMES[42 % THEMES.length]);
    expect(parsed.participants).toHaveLength((42 % 4) + 1);
    expect(sampleRow.transaction_reference).toBe("000UTR000042");
    expect(sampleRow.payment_status).toBe("processing");
    db.close();
  });

  it("deduplicates accidental concurrent repeated submissions of the same registration", async () => {
    const duplicatePayload = makePayload(999);
    const results = await Promise.all(
      Array.from({ length: 5 }, () => createRegistration(duplicatePayload))
    );
    const ids = new Set(results.map(r => r.registrationId));
    expect(ids.size).toBe(1);

    const db = openSqlite(TEST_DB_PATH);
    const countRow = db.prepare("SELECT COUNT(*) AS cnt FROM local_registrations").get() as { cnt: number };
    expect(countRow.cnt).toBe(201);
    db.close();
  });
});
