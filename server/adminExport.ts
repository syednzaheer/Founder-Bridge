import { createHash, timingSafeEqual } from "node:crypto";
import type { Express, Request, Response } from "express";
import ExcelJS from "exceljs";
import { asc } from "drizzle-orm";
import { ideas, participants, payments, registrations } from "../drizzle/schema";
import { getDb } from "./db";
import { sdk } from "./_core/sdk";

export const THEMES = ["HealthTech & MedTech", "AI, Machine Learning & Automation", "Cybersecurity & Digital Trust", "FinTech & Financial Innovation", "EdTech & Future of Learning", "Open Innovation"] as const;
const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;
const HEADER_FILL = { type: "pattern", pattern: "solid", fgColor: { argb: "FF1F2937" } } as const;

// Excel has no time zones: shift to IST so the cell shows the event's local time.
const ist = (d: Date | null | undefined) => (d ? new Date(d.getTime() + IST_OFFSET_MS) : null);
const digest = (v: string) => createHash("sha256").update(v).digest();

function tokenMatches(supplied: string | undefined) {
  const expected = process.env.ADMIN_EXPORT_TOKEN;
  if (!expected || !supplied) return false;
  return timingSafeEqual(digest(supplied), digest(expected));
}

async function isOrganizerSession(req: Request) {
  try {
    const user = await sdk.authenticateRequest(req);
    return !!user && ["admin", "technical", "pmo", "finance"].includes(user.role);
  } catch {
    return false;
  }
}

function addSheet(wb: ExcelJS.Workbook, name: string, columns: Array<{ header: string; key: string; width: number; numFmt?: string }>, rows: Record<string, unknown>[]) {
  const ws = wb.addWorksheet(name, { views: [{ state: "frozen", ySplit: 1 }] });
  ws.columns = columns.map(c => ({ header: c.header, key: c.key, width: c.width, style: c.numFmt ? { numFmt: c.numFmt } : {} }));
  rows.forEach(r => ws.addRow(r));
  const header = ws.getRow(1);
  header.height = 28;
  header.eachCell(cell => {
    cell.fill = HEADER_FILL;
    cell.font = { bold: true, color: { argb: "FFFFFFFF" } };
    cell.alignment = { vertical: "middle", horizontal: "left", wrapText: true };
  });
  ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: columns.length } };
  ws.eachRow((row, n) => { if (n > 1) row.alignment = { vertical: "top", wrapText: true }; });
  return ws;
}

export async function buildRegistrationWorkbook() {
  const db = await getDb();
  if (!db) throw new Error("Database is not configured");
  const [regs, parts, idea, pays] = await Promise.all([
    db.select().from(registrations).orderBy(asc(registrations.submittedAt), asc(registrations.id)),
    db.select().from(participants).orderBy(asc(participants.registrationId), asc(participants.id)),
    db.select().from(ideas),
    db.select().from(payments),
  ]);
  const partsBy = new Map<string, typeof parts>();
  for (const p of parts) partsBy.set(p.registrationId, [...(partsBy.get(p.registrationId) ?? []), p]);
  const ideaBy = new Map(idea.map(i => [i.registrationId, i]));
  const payBy = new Map(pays.map(p => [p.registrationId, p]));
  const DT = "dd-mmm-yyyy hh:mm:ss";
  const INR = '"₹"#,##0.00';
  const text = "@";

  const wb = new ExcelJS.Workbook();
  wb.creator = "FounderBridge";
  wb.created = new Date();

  const leaderOf = (id: string) => { const list = partsBy.get(id) ?? []; return list.find(p => p.isTeamLeader) ?? list[0]; };

  addSheet(wb, "Registration Overview", [
    { header: "Registration ID", key: "id", width: 18, numFmt: text },
    { header: "Registration Type", key: "type", width: 16 },
    { header: "Team Name", key: "team", width: 26 },
    { header: "Team Leader", key: "leader", width: 26 },
    { header: "Leader Mobile", key: "phone", width: 16, numFmt: text },
    { header: "Leader Email", key: "email", width: 32 },
    { header: "Leader Emergency Contact", key: "emergency", width: 18, numFmt: text },
    { header: "Participant Count", key: "count", width: 12 },
    { header: "Selected Theme", key: "theme", width: 34 },
    { header: "Idea / Project Title", key: "title", width: 40 },
    { header: "Idea / Project Description", key: "description", width: 70 },
    { header: "Registration Submitted (IST)", key: "submitted", width: 22, numFmt: DT },
    { header: "Registration Status", key: "status", width: 18 },
    { header: "Payment Status", key: "payStatus", width: 16 },
  ], regs.map(r => {
    const l = leaderOf(r.id);
    return {
      id: r.id, type: r.registrationType === "team" ? "Team" : "Individual", team: r.teamName ?? "", leader: l?.fullName ?? "", phone: l?.phone ?? "", email: l?.email ?? "", emergency: l?.emergencyContact ?? "",
      count: (partsBy.get(r.id) ?? []).length, theme: ideaBy.get(r.id)?.theme ?? "", title: ideaBy.get(r.id)?.title ?? "", description: ideaBy.get(r.id)?.description ?? "",
      submitted: ist(r.submittedAt), status: r.registrationStatus, payStatus: payBy.get(r.id)?.paymentStatus ?? "",
    };
  }));

  const regById = new Map(regs.map(r => [r.id, r]));
  addSheet(wb, "Participant Details", [
    { header: "Registration ID", key: "id", width: 18, numFmt: text },
    { header: "Registration Type", key: "type", width: 16 },
    { header: "Team Name", key: "team", width: 26 },
    { header: "Role", key: "role", width: 14 },
    { header: "Participant Name", key: "name", width: 28 },
    { header: "Mobile", key: "phone", width: 16, numFmt: text },
    { header: "Email", key: "email", width: 32 },
    { header: "Emergency Contact", key: "emergency", width: 18, numFmt: text },
    { header: "WhatsApp Consent", key: "consent", width: 16 },
  ], parts.filter(p => regById.has(p.registrationId)).map(p => {
    const r = regById.get(p.registrationId)!;
    return { id: p.registrationId, type: r.registrationType === "team" ? "Team" : "Individual", team: r.teamName ?? "", role: r.registrationType === "individual" ? "Individual" : p.isTeamLeader ? "Team Leader" : "Member", name: p.fullName, phone: p.phone, email: p.email, emergency: p.emergencyContact, consent: p.whatsappConsent ? "Yes" : "No" };
  }));

  addSheet(wb, "Payment Records", [
    { header: "Registration ID", key: "id", width: 18, numFmt: text },
    { header: "Team Name", key: "team", width: 26 },
    { header: "Registration Fee (per registration)", key: "amount", width: 20, numFmt: INR },
    { header: "UTR / Transaction Reference", key: "utr", width: 30, numFmt: text },
    { header: "Payment Submitted (IST)", key: "submitted", width: 22, numFmt: DT },
    { header: "Verification Status", key: "status", width: 18 },
    { header: "Verified At (IST)", key: "verifiedAt", width: 22, numFmt: DT },
  ], regs.map(r => {
    const p = payBy.get(r.id);
    return { id: r.id, team: r.teamName ?? "", amount: p ? Number(p.amount) : null, utr: p?.transactionReference ?? "", submitted: p?.transactionReference ? ist(p.updatedAt) : null, status: p?.paymentStatus ?? "", verifiedAt: ist(p?.verificationTimestamp) };
  }));

  const themeCounts = new Map<string, number>(THEMES.map(t => [t, 0]));
  for (const i of idea) if (regById.has(i.registrationId)) themeCounts.set(i.theme, (themeCounts.get(i.theme) ?? 0) + 1);
  const themeRows = [...themeCounts].map(([theme, n]) => ({ theme, n }));
  const ws = addSheet(wb, "Theme Summary", [
    { header: "Ideathon Theme", key: "theme", width: 40 },
    { header: "Registrations", key: "n", width: 16 },
  ], themeRows);
  const total = ws.addRow({ theme: "Total", n: { formula: `SUM(B2:B${themeRows.length + 1})`, result: themeRows.reduce((a, b) => a + b.n, 0) } });
  total.font = { bold: true };
  return wb;
}

export function registerAdminExport(app: Express) {
  const attempts = new Map<string, { n: number; reset: number }>();
  const tooMany = (ip: string) => { const w = attempts.get(ip); return !!w && Date.now() < w.reset && w.n >= 10; };
  const fail = (ip: string) => { const w = attempts.get(ip); if (!w || Date.now() >= w.reset) attempts.set(ip, { n: 1, reset: Date.now() + 15 * 60_000 }); else w.n += 1; };

  app.get("/api/admin/export", (_req, res) => {
    res.set({ "Cache-Control": "no-store", "X-Robots-Tag": "noindex" }).type("html").send(`<!doctype html><meta charset="utf-8"><meta name="robots" content="noindex"><title>Organizer export</title><body style="font-family:system-ui;max-width:420px;margin:15vh auto;padding:0 16px"><h2>Registration export</h2><form method="post" action="/api/admin/export"><label>Organizer access key<br><input type="password" name="token" required autofocus style="width:100%;padding:8px;margin:8px 0"></label><button style="padding:8px 16px">Download Excel</button></form></body>`);
  });

  app.post("/api/admin/export", async (req: Request, res: Response) => {
    res.set({ "Cache-Control": "no-store", "X-Robots-Tag": "noindex" });
    const ip = req.ip ?? "unknown";
    if (tooMany(ip)) { res.status(429).json({ error: "Too many attempts. Try again later." }); return; }
    const bearer = req.headers.authorization?.startsWith("Bearer ") ? req.headers.authorization.slice(7) : undefined;
    const supplied = bearer ?? (typeof req.body?.token === "string" ? req.body.token : undefined);
    if (!tokenMatches(supplied) && !(await isOrganizerSession(req))) {
      fail(ip);
      res.status(process.env.ADMIN_EXPORT_TOKEN ? 401 : 503).json({ error: process.env.ADMIN_EXPORT_TOKEN ? "Unauthorized" : "Export is not configured." });
      return;
    }
    try {
      const wb = await buildRegistrationWorkbook();
      const stamp = new Date().toISOString().replace(/[:T]/g, "-").slice(0, 16);
      res.set({ "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", "Content-Disposition": `attachment; filename="founderbridge-registrations-${stamp}.xlsx"` });
      await wb.xlsx.write(res);
      res.end();
    } catch (error) {
      console.error("[Export] Failed:", error);
      if (!res.headersSent) res.status(500).json({ error: "Export failed." });
    }
  });
}
