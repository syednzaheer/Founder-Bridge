import ExcelJS from "exceljs";
import { asc, eq } from "drizzle-orm";
import { auditLogs, ideas, participants, payments, registrations } from "../drizzle/schema";
import { getDb } from "./db";
import { getLocalRegistrationStore } from "./localRegistrationDb";

export const EXPORT_THEMES = [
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
  registrationStatus: string;
  ideaTheme: string;
  ideaTitle: string;
  ideaDescription: string;
  submittedAt: Date | null;
  participants: ExportParticipant[];
  hasPayment: boolean;
  paymentAmount: number | null;
  paymentCurrency: string;
  paymentStatus: string;
  transactionReference: string;
  paymentSubmittedAt: Date | null;
  paymentVerifiedAt: Date | null;
};

export type ExportData = { records: ExportRegistrationRecord[]; issues: string[] };

const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;
const DATE_FMT = "dd-mmm-yyyy hh:mm:ss";
const INR_FMT = '"₹"#,##0.00';
const HEADER_FILL = { type: "pattern", pattern: "solid", fgColor: { argb: "FF1F2937" } } as const;

// Excel has no time zones: shift to IST so the cell shows the event's local time (headers say IST).
const ist = (d: Date | null | undefined) => (d && !Number.isNaN(d.getTime()) ? new Date(d.getTime() + IST_OFFSET_MS) : null);
const toDate = (v: Date | string | null | undefined) => {
  if (!v) return null;
  const d = v instanceof Date ? v : new Date(v);
  return Number.isNaN(d.getTime()) ? null : d;
};

export function isHiddenFromExport(
  reg: { registrationStatus: string; reservationExpiresAt: Date | null },
  paymentStatus: string | undefined,
  now: Date = new Date()
): boolean {
  if (reg.registrationStatus === "draft" || reg.registrationStatus === "expired") return true;
  // Unpaid reservation past its expiry is dead even before the cleanup sweep marks it expired.
  if (
    reg.registrationStatus === "pending_payment" &&
    (paymentStatus === undefined || paymentStatus === "pending") &&
    reg.reservationExpiresAt &&
    reg.reservationExpiresAt.getTime() < now.getTime()
  ) {
    return true;
  }
  return false;
}

export async function fetchExportData(now: Date = new Date()): Promise<ExportData> {
  const db = await getDb();
  if (!db) {
    const localStore = await getLocalRegistrationStore();
    if (!localStore) throw new Error("Database is not configured.");
    const records = localStore.listAllRegistrations().map(row => ({
      registrationId: row.id,
      registrationType: row.input.registrationType,
      teamName: row.input.teamName ?? "",
      teamSize: row.input.teamSize,
      registrationStatus: "pending_payment",
      ideaTheme: row.ideaTheme || row.input.ideaTheme || "",
      ideaTitle: row.input.ideaTitle ?? "",
      ideaDescription: row.input.ideaDescription ?? "",
      submittedAt: toDate(row.createdAt),
      participants: row.input.participants.map((p, index) => ({
        registrationId: row.id,
        fullName: p.fullName,
        phone: p.phone,
        email: p.email,
        emergencyContact: p.emergencyContact,
        isTeamLeader: index === 0,
        whatsappConsent: p.whatsappConsent,
      })),
      hasPayment: true,
      paymentAmount: row.amount,
      paymentCurrency: row.currency,
      paymentStatus: row.paymentStatus,
      transactionReference: row.transactionReference ?? "",
      paymentSubmittedAt: row.transactionReference ? toDate(row.updatedAt) : null,
      paymentVerifiedAt: null,
    }));
    return { records, issues: [] };
  }

  const [regRows, participantRows, ideaRows, paymentRows, refLogs] = await Promise.all([
    db.select().from(registrations).orderBy(asc(registrations.submittedAt), asc(registrations.id)),
    db.select().from(participants).orderBy(asc(participants.registrationId), asc(participants.id)),
    db.select().from(ideas),
    db.select().from(payments),
    db.select().from(auditLogs).where(eq(auditLogs.action, "payment.reference_submitted")).orderBy(asc(auditLogs.id)),
  ]);

  // Everything is keyed by the registration primary key; nothing relies on order, names or team names.
  const regById = new Map(regRows.map(r => [r.id, r]));
  const issues: string[] = [];

  const participantsByReg = new Map<string, ExportParticipant[]>();
  for (const p of participantRows) {
    if (!regById.has(p.registrationId)) {
      issues.push(`Orphan participant row (participants.id=${p.id}) points to missing registration ${p.registrationId}.`);
      continue;
    }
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
  const ideaByReg = new Map<string, (typeof ideaRows)[number]>();
  for (const i of ideaRows) {
    if (!regById.has(i.registrationId)) issues.push(`Orphan idea row (ideas.id=${i.id}) points to missing registration ${i.registrationId}.`);
    else ideaByReg.set(i.registrationId, i);
  }
  const paymentByReg = new Map<string, (typeof paymentRows)[number]>();
  for (const p of paymentRows) {
    if (!regById.has(p.registrationId)) issues.push(`Orphan payment row (payments.id=${p.id}) points to missing registration ${p.registrationId}.`);
    else paymentByReg.set(p.registrationId, p);
  }
  const firstRefLog = new Map<string, Date>();
  for (const l of refLogs) if (!firstRefLog.has(l.entityId)) firstRefLog.set(l.entityId, l.createdAt);

  const records: ExportRegistrationRecord[] = [];
  for (const reg of regRows) {
    const pay = paymentByReg.get(reg.id);
    if (isHiddenFromExport(reg, pay?.paymentStatus, now)) continue;
    const idea = ideaByReg.get(reg.id);
    const parts = participantsByReg.get(reg.id) ?? [];

    if (!idea) issues.push(`Registration ${reg.id} has no idea row.`);
    if (!pay) issues.push(`Registration ${reg.id} has no payment row.`);
    if (parts.length !== reg.teamSize) issues.push(`Registration ${reg.id} declares team size ${reg.teamSize} but has ${parts.length} participant rows.`);
    const leaders = parts.filter(p => p.isTeamLeader).length;
    if (leaders !== 1) issues.push(`Registration ${reg.id} has ${leaders} team leaders (expected exactly 1).`);
    if (reg.registrationType === "individual" && reg.teamSize !== 1) issues.push(`Registration ${reg.id} is individual but has team size ${reg.teamSize}.`);
    if (reg.registrationType === "team" && !reg.teamName?.trim()) issues.push(`Team registration ${reg.id} has no team name.`);
    if (pay && ["processing", "verified"].includes(pay.paymentStatus) && !pay.transactionReference) {
      issues.push(`Registration ${reg.id} payment is ${pay.paymentStatus} but has no UTR.`);
    }

    const utr = pay?.transactionReference ?? "";
    records.push({
      registrationId: reg.id,
      registrationType: reg.registrationType,
      teamName: reg.teamName ?? "",
      teamSize: reg.teamSize,
      registrationStatus: reg.registrationStatus,
      ideaTheme: idea?.theme ?? "",
      ideaTitle: idea?.title ?? "",
      ideaDescription: idea?.description ?? "",
      submittedAt: toDate(reg.submittedAt),
      participants: parts,
      hasPayment: Boolean(pay),
      paymentAmount: pay ? Number(pay.amount) : null,
      paymentCurrency: pay?.currency ?? "INR",
      paymentStatus: pay?.paymentStatus ?? "missing",
      transactionReference: utr,
      paymentSubmittedAt: utr ? toDate(firstRefLog.get(reg.id) ?? pay?.updatedAt) : null,
      paymentVerifiedAt: toDate(pay?.verificationTimestamp),
    });
  }
  return { records, issues };
}

export async function fetchExportRecords(): Promise<ExportRegistrationRecord[]> {
  return (await fetchExportData()).records;
}

type Col = { header: string; key: string; width: number; numFmt?: string; text?: boolean };

function addSheet(wb: ExcelJS.Workbook, name: string, columns: Col[], rows: Record<string, unknown>[]) {
  const ws = wb.addWorksheet(name, { views: [{ state: "frozen", ySplit: 1 }] });
  ws.columns = columns.map(c => ({ header: c.header, key: c.key, width: c.width }));
  for (const r of rows) {
    const row = ws.addRow(r);
    for (const c of columns) {
      const cell = row.getCell(c.key);
      if (c.numFmt) cell.numFmt = c.numFmt;
      if (c.text) {
        cell.numFmt = "@";
        // Force a plain string so Excel never reinterprets UTRs/phones/IDs (leading zeros, long digits, formulas).
        cell.value = String(r[c.key] ?? "");
      }
    }
    row.alignment = { vertical: "top", wrapText: true };
  }
  const header = ws.getRow(1);
  header.height = 30;
  header.eachCell(cell => {
    cell.fill = HEADER_FILL;
    cell.font = { bold: true, color: { argb: "FFFFFFFF" } };
    cell.alignment = { vertical: "middle", horizontal: "left", wrapText: true };
  });
  ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: columns.length } };
  return ws;
}

const typeLabel = (t: string) => (t === "individual" ? "Individual" : "Team");
const statusLabel = (s: string) => s.replace(/_/g, " ");

export async function buildRegistrationWorkbook(
  records: ExportRegistrationRecord[],
  issues: string[] = []
): Promise<ExcelJS.Workbook> {
  const wb = new ExcelJS.Workbook();
  wb.creator = "FounderBridge Ideathon";
  wb.created = new Date();

  addSheet(
    wb,
    "Registration Overview",
    [
      { header: "Registration UID", key: "id", width: 18, text: true },
      { header: "Registration Type", key: "type", width: 16 },
      { header: "Team Name", key: "teamName", width: 24 },
      { header: "Participant Count", key: "teamSize", width: 17, numFmt: "0" },
      { header: "Team Leader Name", key: "leaderName", width: 24 },
      { header: "Team Leader Mobile", key: "leaderPhone", width: 18, text: true },
      { header: "Team Leader Email", key: "leaderEmail", width: 30 },
      { header: "Emergency Contact", key: "leaderEmergency", width: 18, text: true },
      { header: "Selected Ideathon Theme", key: "theme", width: 34 },
      { header: "Idea / Project Title", key: "title", width: 32 },
      { header: "Idea / Project Description", key: "description", width: 54 },
      { header: "Registration Status", key: "regStatus", width: 18 },
      { header: "Payment Status", key: "payStatus", width: 16 },
      { header: "Registration Date & Time (IST)", key: "submittedAt", width: 26, numFmt: DATE_FMT },
    ],
    records.map(r => {
      const leader = r.participants.find(p => p.isTeamLeader);
      return {
        id: r.registrationId,
        type: typeLabel(r.registrationType),
        teamName: r.registrationType === "individual" ? "" : r.teamName,
        teamSize: r.teamSize,
        leaderName: leader?.fullName ?? "",
        leaderPhone: leader?.phone ?? "",
        leaderEmail: leader?.email ?? "",
        leaderEmergency: leader?.emergencyContact ?? "",
        theme: r.ideaTheme,
        title: r.ideaTitle,
        description: r.ideaDescription,
        regStatus: statusLabel(r.registrationStatus),
        payStatus: statusLabel(r.paymentStatus),
        submittedAt: ist(r.submittedAt),
      };
    })
  );

  addSheet(
    wb,
    "Participant Details",
    [
      { header: "Registration UID", key: "id", width: 18, text: true },
      { header: "Team Name", key: "teamName", width: 24 },
      { header: "Registration Type", key: "type", width: 16 },
      { header: "Role", key: "role", width: 14 },
      { header: "Participant Name", key: "fullName", width: 26 },
      { header: "Mobile Number", key: "phone", width: 18, text: true },
      { header: "Email Address", key: "email", width: 30 },
      { header: "Emergency Contact", key: "emergency", width: 18, text: true },
      { header: "WhatsApp Consent", key: "consent", width: 16 },
    ],
    records.flatMap(r =>
      r.participants.map(p => ({
        id: p.registrationId,
        teamName: r.registrationType === "individual" ? "Individual registration" : r.teamName,
        type: typeLabel(r.registrationType),
        role: p.isTeamLeader ? (r.registrationType === "individual" ? "Individual" : "Team Leader") : "Team Member",
        fullName: p.fullName,
        phone: p.phone,
        email: p.email,
        emergency: p.emergencyContact,
        consent: p.whatsappConsent ? "Yes" : "No",
      }))
    )
  );

  addSheet(
    wb,
    "Payment Records",
    [
      { header: "Registration UID", key: "id", width: 18, text: true },
      { header: "Team Name / Reference", key: "teamName", width: 26 },
      { header: "Amount (INR)", key: "amount", width: 14, numFmt: INR_FMT },
      { header: "Currency", key: "currency", width: 10 },
      { header: "UTR / Transaction Reference", key: "utr", width: 30, text: true },
      { header: "Payment Status", key: "status", width: 16 },
      { header: "Payment Submitted (IST)", key: "submittedAt", width: 24, numFmt: DATE_FMT },
      { header: "Verified At (IST)", key: "verifiedAt", width: 24, numFmt: DATE_FMT },
    ],
    records.map(r => ({
      id: r.registrationId,
      teamName: r.registrationType === "individual" ? "Individual registration" : r.teamName,
      amount: r.paymentAmount,
      currency: r.paymentCurrency,
      utr: r.transactionReference,
      status: statusLabel(r.paymentStatus),
      submittedAt: ist(r.paymentSubmittedAt),
      verifiedAt: ist(r.paymentVerifiedAt),
    }))
  );

  // Counts registrations (one per team), never participants. Drafts/expired are already excluded from `records`.
  const counts = new Map<string, number>(EXPORT_THEMES.map(t => [t, 0]));
  for (const r of records) {
    const key = r.ideaTheme || "Unspecified";
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  const themeRows: Record<string, unknown>[] = [...counts.entries()].map(([theme, count]) => ({ theme, count }));
  themeRows.push({ theme: "Total registrations", count: records.length });
  const themeSheet = addSheet(
    wb,
    "Theme Summary",
    [
      { header: "Ideathon Theme", key: "theme", width: 38 },
      { header: "Registration Count", key: "count", width: 20, numFmt: "0" },
    ],
    themeRows
  );
  themeSheet.getRow(themeRows.length + 1).font = { bold: true };

  addSheet(
    wb,
    "Integrity Check",
    [{ header: "Finding", key: "finding", width: 120 }],
    (issues.length ? issues : ["No issues found: every participant, idea and payment row belongs to an exported registration."]).map(finding => ({ finding }))
  );

  return wb;
}

