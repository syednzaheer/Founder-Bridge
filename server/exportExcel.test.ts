import { rm } from "node:fs/promises";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildRegistrationWorkbook, fetchExportData } from "./exportExcel";
import { loadWorkbook, sheetRows } from "./workbookTestUtils";
import { getLocalRegistrationStore } from "./localRegistrationDb";
import { createRegistration, submitPaymentReference } from "./registration";

const TEST_DB_PATH = join(process.cwd(), ".local", `excel-export-test-${Date.now()}.sqlite`);
const prevEnv = {
  NODE_ENV: process.env.NODE_ENV,
  DATABASE_URL: process.env.DATABASE_URL,
  FOUNDERBRIDGE_LOCAL_DB_PATH: process.env.FOUNDERBRIDGE_LOCAL_DB_PATH,
};

describe("Excel workbook export (4 sheets, exact DB mapping)", () => {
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

  it("exports real individual and team registrations, participants, text UTRs, and theme counts across all 4 sheets", async () => {
    const indiv = await createRegistration({
      registrationType: "individual",
      teamSize: 1,
      participants: [
        {
          fullName: "Rohan Kulkarni",
          phone: "+919811122233",
          email: "rohan.k@example.com",
          emergencyContact: "+919811122244",
          whatsappConsent: true,
        },
      ],
      ideaTitle: "Smart Drip Irrigation",
      ideaDescription: "Low-cost moisture sensors for small farms.",
      ideaTheme: "Open Innovation",
      informationConfirmed: true,
    });
    await submitPaymentReference({
      registrationId: indiv.registrationId,
      transactionReference: "000451298760",
    });

    const team = await createRegistration({
      registrationType: "team",
      teamSize: 3,
      teamName: "Aurora Builders",
      participants: [
        {
          fullName: "Meera Nair",
          phone: "+919822233344",
          email: "meera.nair@example.com",
          emergencyContact: "+919822233300",
          whatsappConsent: true,
        },
        {
          fullName: "Kabir Verma",
          phone: "+919833344455",
          email: "kabir.v@example.com",
          emergencyContact: "+919833344400",
          whatsappConsent: false,
        },
        {
          fullName: "Ananya Iyer",
          phone: "+919844455566",
          email: "ananya.i@example.com",
          emergencyContact: "+919844455500",
          whatsappConsent: true,
        },
      ],
      ideaTitle: "Phishing Guardrail",
      ideaDescription: "Browser-level detection of fake UPI payment links.",
      ideaTheme: "Cybersecurity & Digital Trust",
      informationConfirmed: true,
    });
    await submitPaymentReference({
      registrationId: team.registrationId,
      transactionReference: "UTR2026AURORA99",
    });

    const { records, issues } = await fetchExportData();
    const workbook = await buildRegistrationWorkbook(records, issues);
    const parsed = await loadWorkbook(await workbook.xlsx.writeBuffer());

    expect(parsed.worksheets.map(w => w.name)).toEqual([
      "Registration Overview",
      "Participant Details",
      "Payment Records",
      "Theme Summary",
      "Integrity Check",
    ]);

    const overview = sheetRows(parsed.getWorksheet("Registration Overview")!);
    expect(overview).toHaveLength(2);
    const o1 = overview.find(r => r["Registration UID"] === indiv.registrationId)!;
    expect(o1["Registration Type"]).toBe("Individual");
    expect(o1["Team Leader Name"]).toBe("Rohan Kulkarni");
    expect(o1["Team Leader Mobile"]).toBe("+919811122233");
    expect(o1["Team Leader Email"]).toBe("rohan.k@example.com");
    expect(o1["Participant Count"]).toBe(1);
    expect(o1["Selected Ideathon Theme"]).toBe("Open Innovation");
    expect(o1["Payment Status"]).toBe("processing");
    const o2 = overview.find(r => r["Registration UID"] === team.registrationId)!;
    expect(o2["Team Name"]).toBe("Aurora Builders");
    expect(o2["Team Leader Name"]).toBe("Meera Nair");
    expect(o2["Participant Count"]).toBe(3);

    const parts = sheetRows(parsed.getWorksheet("Participant Details")!);
    expect(parts).toHaveLength(4);
    const teamParts = parts.filter(r => r["Registration UID"] === team.registrationId);
    expect(teamParts.map(r => r["Participant Name"])).toEqual(["Meera Nair", "Kabir Verma", "Ananya Iyer"]);
    expect(teamParts.map(r => r["Role"])).toEqual(["Team Leader", "Team Member", "Team Member"]);
    expect(teamParts.every(r => r["Team Name"] === "Aurora Builders")).toBe(true);
    expect(teamParts[1]["WhatsApp Consent"]).toBe("No");

    const pays = sheetRows(parsed.getWorksheet("Payment Records")!);
    expect(pays).toHaveLength(2);
    const p1 = pays.find(r => r["Registration UID"] === indiv.registrationId)!;
    expect(p1["UTR / Transaction Reference"]).toBe("000451298760");
    expect(p1["Amount (INR)"]).toBe(150);
    expect(p1["Payment Status"]).toBe("processing");
    expect(pays.find(r => r["Registration UID"] === team.registrationId)!["UTR / Transaction Reference"]).toBe("UTR2026AURORA99");

    const counts = new Map(sheetRows(parsed.getWorksheet("Theme Summary")!).map(r => [String(r["Ideathon Theme"]), Number(r["Registration Count"])]));
    expect(counts.get("Open Innovation")).toBe(1);
    expect(counts.get("Cybersecurity & Digital Trust")).toBe(1);
    expect(counts.get("HealthTech & MedTech")).toBe(0);
    expect(counts.get("Total registrations")).toBe(2);
  });
});
