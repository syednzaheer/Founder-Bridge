import ExcelJS from "exceljs";
import { asc, notInArray } from "drizzle-orm";
import { ideas, participants, payments, registrations } from "../drizzle/schema";
import { getDb } from "./db";
import { getLocalRegistrationStore } from "./localRegistrationDb";

const KNOWN_THEMES = [
  "HealthTech & MedTech",
  "AI, Machine Learning & Automation",
  "Cybersecurity & Digital Trust",
  "FinTech & Financial Innovation",
  "EdTech & Future of Learning",
  "Open Innovation",
] as const;

export type ExportParticipant = {
  registrationId: string;
  fullName: string;
  phone: string;
  email: string;
  emergencyContact: string;
  isTeamLeader: boolean;
  whatsappConsent: boolean;
};

export type ExportRegistrationRecord = {
  registrationId: string;
  registrationType: "individual" | "team";
  teamName: string;
  teamSize: number;
  ideaTheme: string;
  ideaTitle: string;
  ideaDescription: string;
  submittedAt: string;
  participants: ExportParticipant[];
  paymentAmount: number;
  paymentCurrency: string;
  paymentStatus: string;
  transactionReference: string;
  paymentSubmittedAt: string;
};

function formatIso(value: Date | string | null | undefined): string {
  if (!value) return "";
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? "" : value.toISOString();
  return String(value);
}

export async function fetchExportRecords(): Promise<ExportRegistrationRecord[]> {
  const db = await getDb();
  if (!db) {
    const localStore = await getLocalRegistrationStore();
    if (!localStore) {
      throw new Error("Database is not configured.");
    }
    return localStore.listAllRegistrations().map(row => ({
      registrationId: row.id,
      registrationType: row.input.registrationType,
      teamName: row.input.teamName ?? "",
      teamSize: row.input.teamSize,
      ideaTheme: row.ideaTheme || row.input.ideaTheme || "",
      ideaTitle: row.input.ideaTitle ?? "",
      ideaDescription: row.input.ideaDescription ?? "",
      submittedAt: row.createdAt,
      participants: row.input.participants.map((p, index) => ({
        registrationId: row.id,
        fullName: p.fullName,
        phone: p.phone,
        email: p.email,
        emergencyContact: p.emergencyContact,
        isTeamLeader: index === 0,
        whatsappConsent: p.whatsappConsent,
      })),
      paymentAmount: row.amount,
      paymentCurrency: row.currency,
      paymentStatus: row.paymentStatus,
      transactionReference: row.transactionReference ?? "",
      paymentSubmittedAt: row.transactionReference ? row.updatedAt : "",
    }));
  }

  const [regRows, participantRows, ideaRows, paymentRows] = await Promise.all([
    db.select().from(registrations).where(notInArray(registrations.registrationStatus, ["draft", "expired"])).orderBy(asc(registrations.submittedAt)),
    db.select().from(participants).orderBy(asc(participants.id)),
    db.select().from(ideas),
    db.select().from(payments),
  ]);

  const participantsByReg = new Map<string, ExportParticipant[]>();
  for (const p of participantRows) {
    const list = participantsByReg.get(p.registrationId) ?? [];
    list.push({
      registrationId: p.registrationId,
      fullName: p.fullName,
      phone: p.phone,
      email: p.email,
      emergencyContact: p.emergencyContact,
      isTeamLeader: p.isTeamLeader,
      whatsappConsent: p.whatsappConsent,
    });
    participantsByReg.set(p.registrationId, list);
  }

  const ideaByReg = new Map<string, typeof ideaRows[number]>();
  for (const idea of ideaRows) {
    ideaByReg.set(idea.registrationId, idea);
  }

  const paymentByReg = new Map<string, typeof paymentRows[number]>();
  for (const pay of paymentRows) {
    paymentByReg.set(pay.registrationId, pay);
  }

  return regRows.map(reg => {
    const regParticipants = participantsByReg.get(reg.id) ?? [];
    const idea = ideaByReg.get(reg.id);
    const pay = paymentByReg.get(reg.id);
    const utr = pay?.transactionReference ?? "";

    return {
      registrationId: reg.id,
      registrationType: reg.registrationType,
      teamName: reg.teamName ?? "",
      teamSize: reg.teamSize,
      ideaTheme: idea?.theme ?? "",
      ideaTitle: idea?.title ?? "",
      ideaDescription: idea?.description ?? "",
      submittedAt: formatIso(reg.submittedAt),
      participants: regParticipants,
      paymentAmount: pay ? Number(pay.amount) : 150,
      paymentCurrency: pay?.currency ?? "INR",
      paymentStatus: pay?.paymentStatus ?? "",
      transactionReference: utr,
      paymentSubmittedAt: utr ? formatIso(pay?.updatedAt) : "",
    };
  });
}

function forceTextColumns(sheet: ExcelJS.Worksheet, columnKeys: string[]) {
  for (const key of columnKeys) {
    const col = sheet.getColumn(key);
    col.numFmt = "@";
  }
}

export async function buildRegistrationWorkbook(records: ExportRegistrationRecord[]): Promise<ExcelJS.Workbook> {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = "FounderBridge Ideathon";
  workbook.created = new Date();

  // 1. Registration Overview
  const overview = workbook.addWorksheet("Registration Overview");
  overview.columns = [
    { header: "Registration UID", key: "registrationId", width: 18 },
    { header: "Registration Type", key: "registrationType", width: 16 },
    { header: "Team Name", key: "teamName", width: 24 },
    { header: "Team Leader Name", key: "leaderName", width: 24 },
    { header: "Team Leader Mobile", key: "leaderPhone", width: 18 },
    { header: "Team Leader Email", key: "leaderEmail", width: 28 },
    { header: "Emergency Contact", key: "leaderEmergency", width: 18 },
    { header: "Participant Count", key: "teamSize", width: 17 },
    { header: "Selected Ideathon Theme", key: "ideaTheme", width: 32 },
    { header: "Idea / Project Title", key: "ideaTitle", width: 32 },
    { header: "Idea / Project Description", key: "ideaDescription", width: 48 },
    { header: "Registration Date & Time", key: "submittedAt", width: 26 },
  ];
  forceTextColumns(overview, ["registrationId", "leaderPhone", "leaderEmergency"]);

  for (const rec of records) {
    const leader = rec.participants.find(p => p.isTeamLeader) ?? rec.participants[0];
    overview.addRow({
      registrationId: rec.registrationId,
      registrationType: rec.registrationType === "individual" ? "Individual" : "Team",
      teamName: rec.teamName,
      leaderName: leader?.fullName ?? "",
      leaderPhone: leader?.phone ?? "",
      leaderEmail: leader?.email ?? "",
      leaderEmergency: leader?.emergencyContact ?? "",
      teamSize: rec.teamSize,
      ideaTheme: rec.ideaTheme,
      ideaTitle: rec.ideaTitle,
      ideaDescription: rec.ideaDescription,
      submittedAt: rec.submittedAt,
    });
  }
  overview.getRow(1).font = { bold: true };

  // 2. Participant Details
  const participantSheet = workbook.addWorksheet("Participant Details");
  participantSheet.columns = [
    { header: "Registration UID", key: "registrationId", width: 18 },
    { header: "Participant Name", key: "fullName", width: 24 },
    { header: "Role", key: "role", width: 16 },
    { header: "Mobile Number", key: "phone", width: 18 },
    { header: "Email Address", key: "email", width: 28 },
    { header: "Emergency Contact", key: "emergencyContact", width: 18 },
    { header: "WhatsApp Consent", key: "whatsappConsent", width: 18 },
  ];
  forceTextColumns(participantSheet, ["registrationId", "phone", "emergencyContact"]);

  for (const rec of records) {
    for (const p of rec.participants) {
      participantSheet.addRow({
        registrationId: p.registrationId,
        fullName: p.fullName,
        role: p.isTeamLeader ? "Team Leader" : "Team Member",
        phone: p.phone,
        email: p.email,
        emergencyContact: p.emergencyContact,
        whatsappConsent: p.whatsappConsent ? "Yes" : "No",
      });
    }
  }
  participantSheet.getRow(1).font = { bold: true };

  // 3. Payment Records
  const paymentSheet = workbook.addWorksheet("Payment Records");
  paymentSheet.columns = [
    { header: "Registration UID", key: "registrationId", width: 18 },
    { header: "UTR / Transaction Reference", key: "transactionReference", width: 28 },
    { header: "Payment Amount (INR)", key: "paymentAmount", width: 20 },
    { header: "Currency", key: "paymentCurrency", width: 12 },
    { header: "Payment Status", key: "paymentStatus", width: 18 },
    { header: "Payment Submission Date & Time", key: "paymentSubmittedAt", width: 28 },
  ];
  forceTextColumns(paymentSheet, ["registrationId", "transactionReference"]);

  for (const rec of records) {
    const row = paymentSheet.addRow({
      registrationId: rec.registrationId,
      transactionReference: rec.transactionReference,
      paymentAmount: rec.paymentAmount,
      paymentCurrency: rec.paymentCurrency,
      paymentStatus: rec.paymentStatus,
      paymentSubmittedAt: rec.paymentSubmittedAt,
    });
    row.getCell("transactionReference").numFmt = "@";
    row.getCell("transactionReference").value = rec.transactionReference;
  }
  paymentSheet.getRow(1).font = { bold: true };

  // 4. Theme Summary (counts registrations, NOT individual participants)
  const themeSheet = workbook.addWorksheet("Theme Summary");
  themeSheet.columns = [
    { header: "Ideathon Theme", key: "theme", width: 36 },
    { header: "Registration Count", key: "count", width: 20 },
  ];
  const themeCounts = new Map<string, number>();
  for (const theme of KNOWN_THEMES) {
    themeCounts.set(theme, 0);
  }
  for (const rec of records) {
    const key = rec.ideaTheme || "Unspecified";
    themeCounts.set(key, (themeCounts.get(key) ?? 0) + 1);
  }
  for (const [theme, count] of themeCounts.entries()) {
    themeSheet.addRow({ theme, count });
  }
  themeSheet.getRow(1).font = { bold: true };

  // 5. Integrity Check
  const integritySheet = workbook.addWorksheet("Integrity Check");
  integritySheet.columns = [
    { header: "Check", key: "check", width: 38 },
    { header: "Value", key: "value", width: 28 },
  ];
  const totalParticipants = records.reduce((sum, rec) => sum + rec.participants.length, 0);
  const participantMismatches = records.filter(rec => rec.teamSize !== rec.participants.length).length;
  const withUtrCount = records.filter(rec => Boolean(rec.transactionReference)).length;
  const missingUtrCount = records.length - withUtrCount;
  const themeTotal = Array.from(themeCounts.values()).reduce((sum, count) => sum + count, 0);

  integritySheet.addRow({ check: "Total Exported Registrations", value: records.length });
  integritySheet.addRow({ check: "Total Participants", value: totalParticipants });
  integritySheet.addRow({ check: "Participant Count Mismatches", value: participantMismatches });
  integritySheet.addRow({ check: "Registrations With UTR", value: withUtrCount });
  integritySheet.addRow({ check: "Registrations Missing UTR", value: missingUtrCount });
  integritySheet.addRow({ check: "Theme Summary Total", value: themeTotal });
  integritySheet.addRow({ check: "Status", value: participantMismatches === 0 && themeTotal === records.length ? "PASS" : "CHECK_REQUIRED" });
  integritySheet.addRow({ check: "Generated At (UTC)", value: new Date().toISOString() });
  integritySheet.getRow(1).font = { bold: true };

  return workbook;
}
