import { rm } from "node:fs/promises";
import { join } from "node:path";
import ExcelJS from "exceljs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildRegistrationWorkbook, fetchExportRecords } from "./exportExcel";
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

    const records = await fetchExportRecords();
    const workbook = await buildRegistrationWorkbook(records);
    const buffer = await workbook.xlsx.writeBuffer();

    const parsed = new ExcelJS.Workbook();
    await parsed.xlsx.load(buffer);

    expect(parsed.worksheets.map(w => w.name)).toEqual([
      "Registration Overview",
      "Participant Details",
      "Payment Records",
      "Theme Summary",
      "Integrity Check",
    ]);

    // 1. Registration Overview
    const overview = parsed.getWorksheet("Registration Overview")!;
    expect(overview.rowCount).toBe(3);
    expect(overview.getRow(2).getCell(1).value).toBe(indiv.registrationId);
    expect(overview.getRow(2).getCell(2).value).toBe("Individual");
    expect(overview.getRow(2).getCell(3).value).toBe("");
    expect(overview.getRow(2).getCell(4).value).toBe("Rohan Kulkarni");
    expect(overview.getRow(2).getCell(5).value).toBe("+919811122233");
    expect(overview.getRow(2).getCell(6).value).toBe("rohan.k@example.com");
    expect(overview.getRow(2).getCell(8).value).toBe(1);
    expect(overview.getRow(2).getCell(9).value).toBe("Open Innovation");

    expect(overview.getRow(3).getCell(1).value).toBe(team.registrationId);
    expect(overview.getRow(3).getCell(2).value).toBe("Team");
    expect(overview.getRow(3).getCell(3).value).toBe("Aurora Builders");
    expect(overview.getRow(3).getCell(4).value).toBe("Meera Nair");
    expect(overview.getRow(3).getCell(8).value).toBe(3);
    expect(overview.getRow(3).getCell(9).value).toBe("Cybersecurity & Digital Trust");

    // 2. Participant Details (1 + 3 = 4 participants)
    const participantSheet = parsed.getWorksheet("Participant Details")!;
    expect(participantSheet.rowCount).toBe(5);
    expect(participantSheet.getRow(3).getCell(1).value).toBe(team.registrationId);
    expect(participantSheet.getRow(3).getCell(2).value).toBe("Meera Nair");
    expect(participantSheet.getRow(3).getCell(3).value).toBe("Team Leader");
    expect(participantSheet.getRow(4).getCell(2).value).toBe("Kabir Verma");
    expect(participantSheet.getRow(4).getCell(3).value).toBe("Team Member");
    expect(participantSheet.getRow(4).getCell(7).value).toBe("No");

    // 3. Payment Records (text UTRs preserved with leading zeros)
    const paymentSheet = parsed.getWorksheet("Payment Records")!;
    expect(paymentSheet.rowCount).toBe(3);
    expect(paymentSheet.getRow(2).getCell(1).value).toBe(indiv.registrationId);
    expect(paymentSheet.getRow(2).getCell(2).value).toBe("000451298760");
    expect(paymentSheet.getRow(2).getCell(3).value).toBe(150);
    expect(paymentSheet.getRow(2).getCell(5).value).toBe("processing");
    expect(paymentSheet.getRow(3).getCell(2).value).toBe("UTR2026AURORA99");

    // 4. Theme Summary (counts registrations, NOT individual participants)
    const themeSheet = parsed.getWorksheet("Theme Summary")!;
    const counts = new Map<string, number>();
    themeSheet.eachRow((row, rowNumber) => {
      if (rowNumber === 1) return;
      counts.set(String(row.getCell(1).value), Number(row.getCell(2).value));
    });
    expect(counts.get("Open Innovation")).toBe(1);
    expect(counts.get("Cybersecurity & Digital Trust")).toBe(1);
    expect(counts.get("HealthTech & MedTech")).toBe(0);

    // 5. Integrity Check
    const integritySheet = parsed.getWorksheet("Integrity Check")!;
    const checks = new Map<string, unknown>();
    integritySheet.eachRow((row, rowNumber) => {
      if (rowNumber === 1) return;
      checks.set(String(row.getCell(1).value), row.getCell(2).value);
    });
    expect(checks.get("Total Exported Registrations")).toBe(2);
    expect(checks.get("Total Participants")).toBe(4);
    expect(checks.get("Participant Count Mismatches")).toBe(0);
    expect(checks.get("Registrations With UTR")).toBe(2);
    expect(checks.get("Theme Summary Total")).toBe(2);
    expect(checks.get("Status")).toBe("PASS");
  });
});
