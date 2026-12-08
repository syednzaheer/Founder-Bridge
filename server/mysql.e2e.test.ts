/**
 * End-to-end tests on a REAL MySQL server (not SQLite).
 * Gated: runs only when TEST_MYSQL_URL is set, e.g. mysql://root:pw@127.0.0.1:3307
 * A fresh database is created, built ONLY from the committed migrations via `drizzle-kit migrate`,
 * then the real Express app (buildApp) is exercised over HTTP and the generated .xlsx is read back cell by cell.
 */
import { execFileSync } from "node:child_process";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import mysql from "mysql2/promise";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { loadWorkbook, sheetRows } from "./workbookTestUtils";

const BASE_URL = process.env.TEST_MYSQL_URL;
const suite = BASE_URL ? describe : describe.skip;

const DB_NAME = `fb_e2e_${Date.now()}`;
const EXPORT_TOKEN = `test-export-${Math.random().toString(36).slice(2)}-${Date.now()}`;

let origin = "";
let server: Server;
let admin: mysql.Connection;
let conn: mysql.Connection;
let firebase: typeof import("./_core/firebaseAuth");

const THEMES = {
  health: "HealthTech & MedTech",
  ai: "AI, Machine Learning & Automation",
  cyber: "Cybersecurity & Digital Trust",
  fin: "FinTech & Financial Innovation",
  edu: "EdTech & Future of Learning",
  open: "Open Innovation",
};

const person = (fullName: string, phone: string, email: string, emergencyContact: string) => ({
  fullName, phone, email, emergencyContact, whatsappConsent: true,
});

const individualPayload = {
  registrationType: "individual",
  teamSize: 1,
  participants: [person("TEST_INDIVIDUAL_NOMaan", "9876500001", "individual.audit@example.com", "9876500002")],
  ideaTitle: "Individual Audit Idea",
  ideaDescription: "Individual audit description with symbols & <tags> and, commas.",
  ideaTheme: THEMES.health,
  informationConfirmed: true,
};

const teamPayload = {
  registrationType: "team",
  teamSize: 4,
  teamName: "AUDIT_TEAM_ALPHA",
  participants: [
    person("TEST_LEADER_ALPHA", "9876510001", "leader.alpha@example.com", "9876510101"),
    person("TEST_MEMBER_BRAVO", "9876510002", "member.bravo@example.com", "9876510102"),
    person("TEST_MEMBER_CHARLIE", "9876510003", "member.charlie@example.com", "9876510103"),
    person("TEST_MEMBER_DELTA", "9876510004", "member.delta@example.com", "9876510104"),
  ],
  ideaTitle: "Team Alpha Idea",
  ideaDescription: "Team Alpha description.",
  ideaTheme: THEMES.cyber,
  informationConfirmed: true,
};

const secondPayload = {
  registrationType: "team",
  teamSize: 2,
  teamName: "AUDIT_TEAM_OMEGA",
  participants: [
    person("TEST_LEADER_OMEGA", "9876520001", "leader.omega@example.com", "9876520101"),
    person("TEST_MEMBER_SIGMA", "9876520002", "member.sigma@example.com", "9876520102"),
  ],
  ideaTitle: "Omega Idea",
  ideaDescription: "Omega description.",
  ideaTheme: THEMES.fin,
  informationConfirmed: true,
};

async function api(method: string, path: string, opts: { token?: string; body?: unknown; headers?: Record<string, string> } = {}) {
  const headers: Record<string, string> = { ...(opts.headers ?? {}) };
  if (opts.body !== undefined) headers["Content-Type"] = "application/json";
  if (opts.token) headers.Authorization = `Bearer ${opts.token}`;
  const res = await fetch(origin + path, { method, headers, body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined });
  const text = await res.text();
  let json: any = null;
  try { json = JSON.parse(text); } catch { /* not json */ }
  return { status: res.status, json, text, res };
}

const register = (uid: string | null, body: unknown) => api("POST", "/api/register", { token: uid ? `tok-${uid}` : undefined, body });
const pay = (registrationId: string, transactionReference: string, uid?: string) =>
  api("POST", "/api/payment/submit-reference", { token: uid ? `tok-${uid}` : undefined, body: { registrationId, transactionReference } });

async function downloadWorkbook() {
  const r = await fetch(origin + "/api/admin/export", { method: "POST", headers: { Authorization: `Bearer ${EXPORT_TOKEN}` } });
  expect(r.status).toBe(200);
  const buf = Buffer.from(await r.arrayBuffer());
  return loadWorkbook(buf);
}

const ids: Record<string, string> = {};

suite("MySQL end-to-end (fresh DB from committed migrations)", () => {
  beforeAll(async () => {
    admin = await mysql.createConnection(BASE_URL!);
    await admin.query(`CREATE DATABASE \`${DB_NAME}\``);
    const dbUrl = `${BASE_URL!.replace(/\/$/, "")}/${DB_NAME}`;
    // Build the schema exclusively from the committed migration files, with the real tool.
    execFileSync("npx", ["drizzle-kit", "migrate"], { cwd: process.cwd(), env: { ...process.env, DATABASE_URL: dbUrl }, stdio: "pipe", timeout: 120_000 });
    conn = await mysql.createConnection(dbUrl);

    process.env.DATABASE_URL = dbUrl;
    process.env.REQUIRE_FIREBASE_AUTH = "true";
    process.env.ADMIN_EXPORT_TOKEN = EXPORT_TOKEN;
    process.env.FOUNDERBRIDGE_NO_AUTOSTART = "1";
    delete process.env.FIREBASE_PROJECT_ID;
    delete process.env.FIREBASE_CLIENT_EMAIL;
    delete process.env.FIREBASE_PRIVATE_KEY;

    firebase = await import("./_core/firebaseAuth");
    firebase.setFirebaseTokenVerifierForTests(async idToken => {
      if (!idToken.startsWith("tok-")) throw new Error("bad token");
      return { uid: idToken.slice(4) };
    });
    const { buildApp } = await import("./_core/index");
    ({ server } = await buildApp());
    await new Promise<void>(r => server.listen(0, "127.0.0.1", r));
    origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  }, 180_000);

  afterAll(async () => {
    firebase?.setFirebaseTokenVerifierForTests(null);
    await new Promise<void>(r => (server ? server.close(() => r()) : r()));
    await conn?.end();
    if (admin) {
      await admin.query(`DROP DATABASE IF EXISTS \`${DB_NAME}\``);
      await admin.end();
    }
  });

  it("schema built from migrations has every column/status/index the code needs", async () => {
    const [cols] = await conn.query<any[]>("SELECT COLUMN_NAME c FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=? AND TABLE_NAME='registrations'", [DB_NAME]);
    const names = cols.map(c => c.c);
    for (const c of ["normalizedTeamName", "firebaseUid", "activeDraftUid", "reservationExpiresAt", "submissionHash"]) expect(names).toContain(c);
    const [[statusCol]] = await conn.query<any[]>("SELECT COLUMN_TYPE t FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=? AND TABLE_NAME='registrations' AND COLUMN_NAME='registrationStatus'", [DB_NAME]);
    expect(statusCol.t).toContain("'draft'");
    expect(statusCol.t).toContain("'expired'");
    const [idx] = await conn.query<any[]>("SELECT DISTINCT INDEX_NAME n FROM information_schema.STATISTICS WHERE TABLE_SCHEMA=? AND TABLE_NAME='registrations'", [DB_NAME]);
    const idxNames = idx.map(i => i.n);
    expect(idxNames).toContain("registration_normalized_team_name_unique");
    expect(idxNames).toContain("registration_active_draft_uid_unique");
  });

  describe("Test A - individual", () => {
    it("registers, stores every field under one registration id, records the UTR as processing", async () => {
      const r = await register("uidA", individualPayload);
      expect(r.status).toBe(201);
      ids.A = r.json.registrationId;
      expect(ids.A).toMatch(/^FB-[A-Z0-9_-]{10}$/);
      const p = await pay(ids.A, "0000INDIVIDUAL123", "uidA");
      expect(p.status).toBe(200);
      expect(p.json.status).toBe("processing");

      const [[reg]] = await conn.query<any[]>("SELECT * FROM registrations WHERE id=?", [ids.A]);
      expect(reg.registrationType).toBe("individual");
      expect(reg.teamSize).toBe(1);
      expect(reg.firebaseUid).toBe("uidA");
      const [parts] = await conn.query<any[]>("SELECT * FROM participants WHERE registrationId=?", [ids.A]);
      expect(parts).toHaveLength(1);
      expect(parts[0]).toMatchObject({ fullName: "TEST_INDIVIDUAL_NOMaan", phone: "9876500001", email: "individual.audit@example.com", emergencyContact: "9876500002", isTeamLeader: 1 });
      const [[idea]] = await conn.query<any[]>("SELECT * FROM ideas WHERE registrationId=?", [ids.A]);
      expect(idea).toMatchObject({ theme: THEMES.health, title: "Individual Audit Idea", description: individualPayload.ideaDescription });
      const [[payment]] = await conn.query<any[]>("SELECT * FROM payments WHERE registrationId=?", [ids.A]);
      expect(payment.transactionReference).toBe("0000INDIVIDUAL123");
      expect(payment.paymentStatus).toBe("processing");
      expect(Number(payment.amount)).toBe(150);
    });
  });

  describe("Test B - four-person team", () => {
    it("registers a team of four with exactly four linked participants", async () => {
      const r = await register("uidB", teamPayload);
      expect(r.status).toBe(201);
      ids.B = r.json.registrationId;
      expect((await pay(ids.B, "0000TEAM12345ABC", "uidB")).status).toBe(200);
      const [parts] = await conn.query<any[]>("SELECT * FROM participants WHERE registrationId=? ORDER BY id", [ids.B]);
      expect(parts.map(p => p.fullName)).toEqual(["TEST_LEADER_ALPHA", "TEST_MEMBER_BRAVO", "TEST_MEMBER_CHARLIE", "TEST_MEMBER_DELTA"]);
      expect(parts.map(p => p.isTeamLeader)).toEqual([1, 0, 0, 0]);
      expect(parts.map(p => p.phone)).toEqual(["9876510001", "9876510002", "9876510003", "9876510004"]);
      const [[reg]] = await conn.query<any[]>("SELECT * FROM registrations WHERE id=?", [ids.B]);
      expect(reg.teamName).toBe("AUDIT_TEAM_ALPHA");
      expect(reg.normalizedTeamName).toBe("audit_team_alpha");
    });

    it("rejects a duplicate team name regardless of case/whitespace", async () => {
      const r = await register("uidDup", { ...secondPayload, teamName: "  Audit_Team_Alpha  " });
      expect(r.status).toBe(409);
    });
  });

  describe("Test C - second independent registration", () => {
    it("keeps registrations fully separate in the database", async () => {
      const r = await register("uidC", secondPayload);
      expect(r.status).toBe(201);
      ids.C = r.json.registrationId;
      expect((await pay(ids.C, "0000OMEGA9876XYZ", "uidC")).status).toBe(200);
      expect(new Set([ids.A, ids.B, ids.C]).size).toBe(3);
      const [rows] = await conn.query<any[]>("SELECT registrationId, COUNT(*) n FROM participants GROUP BY registrationId");
      const byId = Object.fromEntries(rows.map(x => [x.registrationId, Number(x.n)]));
      expect(byId).toEqual({ [ids.A]: 1, [ids.B]: 4, [ids.C]: 2 });
      const [utrs] = await conn.query<any[]>("SELECT registrationId, transactionReference t FROM payments");
      expect(Object.fromEntries(utrs.map(x => [x.registrationId, x.t]))).toEqual({
        [ids.A]: "0000INDIVIDUAL123", [ids.B]: "0000TEAM12345ABC", [ids.C]: "0000OMEGA9876XYZ",
      });
    });
  });

  describe("Test D - generated workbook, cell by cell", () => {
    it("has the four required sheets and exact values with no cross-registration leakage", async () => {
      const wb = await downloadWorkbook();
      expect(wb.worksheets.map(w => w.name)).toEqual(["Registration Overview", "Participant Details", "Payment Records", "Theme Summary", "Integrity Check"]);

      const overview = sheetRows(wb.getWorksheet("Registration Overview")!);
      expect(overview).toHaveLength(3);
      const oA = overview.find(r => r["Registration UID"] === ids.A)!;
      expect(oA).toMatchObject({
        "Registration Type": "Individual", "Team Name": "", "Participant Count": 1,
        "Team Leader Name": "TEST_INDIVIDUAL_NOMaan", "Team Leader Mobile": "9876500001",
        "Team Leader Email": "individual.audit@example.com", "Emergency Contact": "9876500002",
        "Selected Ideathon Theme": THEMES.health, "Idea / Project Title": "Individual Audit Idea",
        "Idea / Project Description": individualPayload.ideaDescription,
        "Registration Status": "pending payment", "Payment Status": "processing",
      });
      expect(oA["Registration Date & Time (IST)"]).toBeInstanceOf(Date);
      const oB = overview.find(r => r["Registration UID"] === ids.B)!;
      expect(oB).toMatchObject({
        "Registration Type": "Team", "Team Name": "AUDIT_TEAM_ALPHA", "Participant Count": 4,
        "Team Leader Name": "TEST_LEADER_ALPHA", "Team Leader Mobile": "9876510001",
        "Team Leader Email": "leader.alpha@example.com", "Emergency Contact": "9876510101",
        "Selected Ideathon Theme": THEMES.cyber, "Idea / Project Title": "Team Alpha Idea", "Payment Status": "processing",
      });
      const oC = overview.find(r => r["Registration UID"] === ids.C)!;
      expect(oC).toMatchObject({
        "Team Name": "AUDIT_TEAM_OMEGA", "Participant Count": 2, "Team Leader Name": "TEST_LEADER_OMEGA",
        "Team Leader Mobile": "9876520001", "Selected Ideathon Theme": THEMES.fin,
      });
      expect(JSON.stringify(oC)).not.toContain("ALPHA");
      expect(JSON.stringify(oB)).not.toContain("OMEGA");

      const parts = sheetRows(wb.getWorksheet("Participant Details")!);
      expect(parts).toHaveLength(7);
      const pB = parts.filter(r => r["Registration UID"] === ids.B);
      expect(pB).toHaveLength(4);
      expect(pB.map(r => [r["Participant Name"], r["Role"], r["Mobile Number"], r["Email Address"], r["Emergency Contact"], r["Team Name"]])).toEqual([
        ["TEST_LEADER_ALPHA", "Team Leader", "9876510001", "leader.alpha@example.com", "9876510101", "AUDIT_TEAM_ALPHA"],
        ["TEST_MEMBER_BRAVO", "Team Member", "9876510002", "member.bravo@example.com", "9876510102", "AUDIT_TEAM_ALPHA"],
        ["TEST_MEMBER_CHARLIE", "Team Member", "9876510003", "member.charlie@example.com", "9876510103", "AUDIT_TEAM_ALPHA"],
        ["TEST_MEMBER_DELTA", "Team Member", "9876510004", "member.delta@example.com", "9876510104", "AUDIT_TEAM_ALPHA"],
      ]);
      const pA = parts.filter(r => r["Registration UID"] === ids.A);
      expect(pA).toHaveLength(1);
      expect(pA[0]).toMatchObject({ "Participant Name": "TEST_INDIVIDUAL_NOMaan", "Mobile Number": "9876500001", "Email Address": "individual.audit@example.com", "Team Name": "Individual registration", Role: "Individual" });
      const pC = parts.filter(r => r["Registration UID"] === ids.C);
      expect(pC.map(r => r["Participant Name"])).toEqual(["TEST_LEADER_OMEGA", "TEST_MEMBER_SIGMA"]);
      expect(pC.every(r => r["Team Name"] === "AUDIT_TEAM_OMEGA")).toBe(true);

      const paySheet = wb.getWorksheet("Payment Records")!;
      const pays = sheetRows(paySheet);
      expect(pays).toHaveLength(3);
      const utrOf = (id: string) => pays.find(r => r["Registration UID"] === id)!;
      expect(utrOf(ids.A)["UTR / Transaction Reference"]).toBe("0000INDIVIDUAL123");
      expect(utrOf(ids.B)["UTR / Transaction Reference"]).toBe("0000TEAM12345ABC");
      expect(utrOf(ids.C)["UTR / Transaction Reference"]).toBe("0000OMEGA9876XYZ");
      for (const id of [ids.A, ids.B, ids.C]) {
        expect(utrOf(id)["Payment Status"]).toBe("processing");
        expect(utrOf(id)["Amount (INR)"]).toBe(150);
        expect(utrOf(id)["Payment Submitted (IST)"]).toBeInstanceOf(Date);
      }
      expect(utrOf(ids.A)["Team Name / Reference"]).toBe("Individual registration");
      expect(utrOf(ids.B)["Team Name / Reference"]).toBe("AUDIT_TEAM_ALPHA");
      expect(utrOf(ids.C)["Team Name / Reference"]).toBe("AUDIT_TEAM_OMEGA");

      // Formatting: frozen header, filter, ₹ format, date format, UTR stored as a text cell.
      for (const ws of wb.worksheets) {
        expect(ws.views[0]).toMatchObject({ state: "frozen", ySplit: 1 });
        expect(ws.autoFilter).toBeTruthy();
      }
      const utrColIdx = 5;
      const firstDataRow = paySheet.getRow(2);
      expect(typeof firstDataRow.getCell(utrColIdx).value).toBe("string");
      expect(firstDataRow.getCell(utrColIdx).numFmt).toBe("@");
      expect(firstDataRow.getCell(3).numFmt).toContain("₹");
      expect(firstDataRow.getCell(7).numFmt).toContain("yyyy");

      const counts = Object.fromEntries(sheetRows(wb.getWorksheet("Theme Summary")!).map(r => [String(r["Ideathon Theme"]), Number(r["Registration Count"])]));
      expect(counts).toEqual({
        [THEMES.health]: 1, [THEMES.ai]: 0, [THEMES.cyber]: 1, [THEMES.fin]: 1, [THEMES.edu]: 0, [THEMES.open]: 0, "Total registrations": 3,
      });
      expect(sheetRows(wb.getWorksheet("Integrity Check")!)[0]["Finding"]).toMatch(/^No issues found/);
    });
  });

  describe("Test E - organizer access", () => {
    it("rejects no token and wrong token, serves the correct one, and never echoes the token", async () => {
      const none = await api("POST", "/api/admin/export");
      expect(none.status).toBe(401);
      const wrong = await api("POST", "/api/admin/export", { token: "wrong-token" });
      expect(wrong.status).toBe(401);
      expect(wrong.text).not.toContain("wrong-token");
      const queryToken = await fetch(`${origin}/api/admin/export?token=${EXPORT_TOKEN}`, { method: "POST" });
      expect(queryToken.status).toBe(401);
      const ok = await fetch(origin + "/api/admin/export", { method: "POST", headers: { Authorization: `Bearer ${EXPORT_TOKEN}` } });
      expect(ok.status).toBe(200);
      expect(ok.headers.get("content-type")).toContain("spreadsheetml.sheet");
      expect(ok.headers.get("content-disposition")).toContain("attachment");
      expect(ok.headers.get("cache-control")).toContain("no-store");
      const buf = Buffer.from(await ok.arrayBuffer());
      expect(buf.subarray(0, 2).toString()).toBe("PK");
      expect((await loadWorkbook(buf)).worksheets.length).toBeGreaterThanOrEqual(4);
    });

    it("GET serves only a data-free page that contains no secret; GET never returns the workbook", async () => {
      const page = await api("GET", "/api/admin/export");
      expect(page.status).toBe(200);
      expect(page.res.headers.get("content-type")).toContain("text/html");
      expect(page.text).toContain("Authorization");
      expect(page.text).not.toContain(EXPORT_TOKEN);
      expect(page.text).not.toContain("TEST_LEADER_ALPHA");
    });

    it("returns 503 when ADMIN_EXPORT_TOKEN is not configured and rate-limits repeated failures", async () => {
      const saved = process.env.ADMIN_EXPORT_TOKEN;
      delete process.env.ADMIN_EXPORT_TOKEN;
      expect((await api("POST", "/api/admin/export", { token: "anything" })).status).toBe(503);
      process.env.ADMIN_EXPORT_TOKEN = saved;
      let last = 0;
      for (let i = 0; i < 12; i++) last = (await api("POST", "/api/admin/export", { token: `bad-${i}` })).status;
      expect(last).toBe(429);
      // The correct key still works, so failed guesses can never lock the organizers out.
      expect((await api("POST", "/api/admin/export", { token: EXPORT_TOKEN })).status).toBe(200);
    });
  });

  describe("Test F - authentication, ownership, drafts, repeat submission, expiry", () => {
    it("503 when Firebase auth cannot be verified in a required environment, creating nothing", async () => {
      const [[before]] = await conn.query<any[]>("SELECT COUNT(*) n FROM registrations");
      firebase.setFirebaseTokenVerifierForTests(null);
      const r = await register(null, { ...secondPayload, teamName: "NO_FIREBASE_TEAM" });
      const d = await api("PUT", "/api/registration/draft", { token: "tok-x", body: {} });
      firebase.setFirebaseTokenVerifierForTests(async t => { if (!t.startsWith("tok-")) throw new Error("bad"); return { uid: t.slice(4) }; });
      expect(r.status).toBe(503);
      expect(d.status).toBe(503);
      const [[after]] = await conn.query<any[]>("SELECT COUNT(*) n FROM registrations");
      expect(after.n).toBe(before.n);
    });

    it("401 for missing and invalid tokens; nothing is created", async () => {
      const [[before]] = await conn.query<any[]>("SELECT COUNT(*) n FROM registrations");
      expect((await register(null, { ...secondPayload, teamName: "NO_TOKEN_TEAM" })).status).toBe(401);
      expect((await api("POST", "/api/register", { token: "garbage", body: { ...secondPayload, teamName: "BAD_TOKEN_TEAM" } })).status).toBe(401);
      expect((await api("GET", "/api/registration/draft")).status).toBe(401);
      expect((await api("PUT", "/api/registration/draft", { body: {} })).status).toBe(401);
      expect((await api("GET", "/api/registration/draft", { token: "garbage" })).status).toBe(401);
      const [[after]] = await conn.query<any[]>("SELECT COUNT(*) n FROM registrations");
      expect(after.n).toBe(before.n);
    });

    it("takes the UID from the verified token, ignoring any uid in the request body", async () => {
      const r = await register("uidSpoof", { ...secondPayload, teamName: "SPOOF_TEAM", participants: secondPayload.participants.map((p, i) => ({ ...p, email: `spoof${i}@example.com` })), firebaseUid: "uidA", activeDraftUid: "uidA" });
      expect(r.status).toBe(201);
      const [[reg]] = await conn.query<any[]>("SELECT firebaseUid, activeDraftUid FROM registrations WHERE id=?", [r.json.registrationId]);
      expect(reg).toEqual({ firebaseUid: "uidSpoof", activeDraftUid: "uidSpoof" });
      ids.spoof = r.json.registrationId;
    });

    it("payment ownership: another user gets 403 and no UTR is stored; owner succeeds; unauthenticated is refused for owned registrations", async () => {
      const r = await register("uidOwn", { ...secondPayload, teamName: "OWNED_TEAM", participants: secondPayload.participants.map((p, i) => ({ ...p, email: `own${i}@example.com` })) });
      ids.own = r.json.registrationId;
      expect((await pay(ids.own, "OWNERTRY0001", "uidAttacker")).status).toBe(403);
      expect((await pay(ids.own, "OWNERTRY0002")).status).toBe(403);
      const [[p1]] = await conn.query<any[]>("SELECT transactionReference t, paymentStatus s FROM payments WHERE registrationId=?", [ids.own]);
      expect(p1).toEqual({ t: null, s: "pending" });
      expect((await pay(ids.own, "OWNERTRY0003", "uidOwn")).status).toBe(200);
      const [[p2]] = await conn.query<any[]>("SELECT transactionReference t, paymentStatus s FROM payments WHERE registrationId=?", [ids.own]);
      expect(p2).toEqual({ t: "OWNERTRY0003", s: "processing" });
    });

    it("a UTR submission never marks the payment verified, and a UTR cannot be reused by another registration", async () => {
      const [[s]] = await conn.query<any[]>("SELECT paymentStatus s FROM payments WHERE registrationId=?", [ids.A]);
      expect(s.s).toBe("processing");
      const r = await register("uidReuse", { ...secondPayload, teamName: "REUSE_TEAM", participants: secondPayload.participants.map((p, i) => ({ ...p, email: `reuse${i}@example.com` })) });
      expect((await pay(r.json.registrationId, "0000INDIVIDUAL123", "uidReuse")).status).toBe(409);
    });

    it("legacy registrations without an owner stay payable without a token, but new registrations never skip auth", async () => {
      const now = new Date();
      await conn.query("INSERT INTO registrations (id, registrationType, teamSize, registrationStatus, submissionHash) VALUES ('FB-LEGACYAAAA','individual',1,'pending_payment','legacyhash')");
      await conn.query("INSERT INTO payments (registrationId, amount, currency, paymentStatus) VALUES ('FB-LEGACYAAAA','150.00','INR','pending')");
      expect((await pay("FB-LEGACYAAAA", "LEGACYUTR0001")).status).toBe(200);
      expect(now).toBeTruthy();
      expect((await register(null, individualPayload)).status).toBe(401);
      await conn.query("DELETE FROM payments WHERE registrationId='FB-LEGACYAAAA'");
      await conn.query("DELETE FROM registrations WHERE id='FB-LEGACYAAAA'");
    });

    it("drafts: save, restore, one active draft per user, isolation between users", async () => {
      const draftBody = { registrationType: "team", teamSize: 2, teamName: "DRAFT_TEAM_ONE", participants: [{ fullName: "DRAFT_PERSON_ONE" }], ideaTheme: THEMES.edu };
      const put1 = await api("PUT", "/api/registration/draft", { token: "tok-uidD", body: draftBody });
      expect(put1.status).toBe(200);
      const put2 = await api("PUT", "/api/registration/draft", { token: "tok-uidD", body: { ...draftBody, ideaTitle: "Draft title" } });
      expect(put2.status).toBe(200);
      const [rows] = await conn.query<any[]>("SELECT id, registrationStatus FROM registrations WHERE activeDraftUid='uidD'");
      expect(rows).toHaveLength(1);
      expect(rows[0].registrationStatus).toBe("draft");
      const get = await api("GET", "/api/registration/draft", { token: "tok-uidD" });
      expect(get.status).toBe(200);
      expect(JSON.stringify(get.json)).toContain("DRAFT_TEAM_ONE");
      expect(JSON.stringify(get.json)).toContain("Draft title");
      const other = await api("GET", "/api/registration/draft", { token: "tok-uidOther" });
      expect(other.status).toBe(200);
      expect(JSON.stringify(other.json)).not.toContain("DRAFT_TEAM_ONE");
      // A draft is invisible in the export and theme counts.
      const wb = await downloadWorkbook();
      expect(JSON.stringify(sheetRows(wb.getWorksheet("Registration Overview")!))).not.toContain("DRAFT_TEAM_ONE");
      ids.draftRow = rows[0].id;
    });

    it("completing a draft reuses the same registration (no duplicate) and retains team name and payment link after the UTR", async () => {
      const r = await register("uidD", { ...secondPayload, teamName: "DRAFT_TEAM_ONE", participants: secondPayload.participants.map((p, i) => ({ ...p, email: `draft${i}@example.com` })) });
      expect(r.status).toBe(201);
      expect(r.json.registrationId).toBe(ids.draftRow);
      const [[count]] = await conn.query<any[]>("SELECT COUNT(*) n FROM registrations WHERE firebaseUid='uidD'");
      expect(count.n).toBe(1);
    });

    it("resubmitting an unpaid registration with changed details updates it in place instead of ignoring the change", async () => {
      const changed = { ...secondPayload, teamName: "DRAFT_TEAM_RENAMED", ideaTitle: "Changed Title", participants: [person("CHANGED_LEADER", "9876530001", "changed.leader@example.com", "9876530101"), person("CHANGED_MEMBER", "9876530002", "changed.member@example.com", "9876530102")] };
      const r = await register("uidD", changed);
      expect(r.status).toBe(201);
      expect(r.json.registrationId).toBe(ids.draftRow);
      const [parts] = await conn.query<any[]>("SELECT fullName FROM participants WHERE registrationId=? ORDER BY id", [ids.draftRow]);
      expect(parts.map(p => p.fullName)).toEqual(["CHANGED_LEADER", "CHANGED_MEMBER"]);
      const [[reg]] = await conn.query<any[]>("SELECT teamName, normalizedTeamName FROM registrations WHERE id=?", [ids.draftRow]);
      expect(reg).toEqual({ teamName: "DRAFT_TEAM_RENAMED", normalizedTeamName: "draft_team_renamed" });
      const [[idea]] = await conn.query<any[]>("SELECT title FROM ideas WHERE registrationId=?", [ids.draftRow]);
      expect(idea.title).toBe("Changed Title");
      const [[cnt]] = await conn.query<any[]>("SELECT COUNT(*) n FROM payments WHERE registrationId=?", [ids.draftRow]);
      expect(cnt.n).toBe(1);

      expect((await pay(ids.draftRow, "DRAFTUTR000111", "uidD")).status).toBe(200);
      const [[after]] = await conn.query<any[]>("SELECT teamName FROM registrations WHERE id=?", [ids.draftRow]);
      expect(after.teamName).toBe("DRAFT_TEAM_RENAMED");
    });

    it("after the UTR is submitted the same user cannot create a duplicate registration; identical retry returns the same one", async () => {
      const different = await register("uidD", { ...secondPayload, teamName: "SECOND_TRY_TEAM", participants: secondPayload.participants.map((p, i) => ({ ...p, email: `second${i}@example.com` })) });
      expect(different.status).toBe(409);
      const [[n]] = await conn.query<any[]>("SELECT COUNT(*) n FROM registrations WHERE firebaseUid='uidD'");
      expect(n.n).toBe(1);
      const changedAgain = await register("uidD", { ...secondPayload, teamName: "DRAFT_TEAM_RENAMED", ideaTitle: "Changed Title", participants: [person("CHANGED_LEADER", "9876530001", "changed.leader@example.com", "9876530101"), person("CHANGED_MEMBER", "9876530002", "changed.member@example.com", "9876530102")] });
      expect(changedAgain.status).toBe(201);
      expect(changedAgain.json.registrationId).toBe(ids.draftRow);
    });

    it("expired unpaid registrations are excluded from the export and theme counts before any cleanup sweep", async () => {
      const r = await register("uidExp", { ...individualPayload, participants: [person("EXPIRING_PERSON", "9876540001", "expiring@example.com", "9876540002")], ideaTheme: THEMES.open });
      expect(r.status).toBe(201);
      let wb = await downloadWorkbook();
      expect(JSON.stringify(sheetRows(wb.getWorksheet("Registration Overview")!))).toContain("EXPIRING_PERSON");
      let counts = Object.fromEntries(sheetRows(wb.getWorksheet("Theme Summary")!).map(x => [String(x["Ideathon Theme"]), Number(x["Registration Count"])]));
      expect(counts[THEMES.open]).toBe(1);

      await conn.query("UPDATE registrations SET reservationExpiresAt = DATE_SUB(NOW(), INTERVAL 1 HOUR) WHERE id=?", [r.json.registrationId]);
      const [[st]] = await conn.query<any[]>("SELECT registrationStatus s FROM registrations WHERE id=?", [r.json.registrationId]);
      expect(st.s).toBe("pending_payment"); // sweep has NOT run
      wb = await downloadWorkbook();
      expect(JSON.stringify(sheetRows(wb.getWorksheet("Registration Overview")!))).not.toContain("EXPIRING_PERSON");
      expect(JSON.stringify(sheetRows(wb.getWorksheet("Participant Details")!))).not.toContain("EXPIRING_PERSON");
      counts = Object.fromEntries(sheetRows(wb.getWorksheet("Theme Summary")!).map(x => [String(x["Ideathon Theme"]), Number(x["Registration Count"])]));
      expect(counts[THEMES.open]).toBe(0);
    });

    it("the 7-day reservation is capped at the 13 December 2026 12:00 IST deadline", async () => {
      const { computeReservationExpiry, REGISTRATION_DEADLINE } = await import("./registration");
      const early = new Date("2026-11-01T00:00:00Z");
      expect(computeReservationExpiry(early)!.getTime()).toBe(early.getTime() + 7 * 24 * 3600 * 1000);
      const late = new Date("2026-12-08T00:00:00Z");
      expect(computeReservationExpiry(late)!.getTime()).toBe(REGISTRATION_DEADLINE.getTime());
      expect(REGISTRATION_DEADLINE.toISOString()).toBe("2026-12-13T06:30:00.000Z");
      const [[row]] = await conn.query<any[]>("SELECT reservationExpiresAt r FROM registrations WHERE id=?", [ids.spoof]);
      expect(row.r).toBeTruthy();
    });

    it("orphan rows are reported on the Integrity Check sheet and never shown under another registration", async () => {
      await conn.query("INSERT INTO participants (registrationId, fullName, phone, email, emergencyContact) VALUES ('FB-ORPHANXXXX','ORPHAN_PERSON','9876550001','orphan@example.com','9876550002')");
      await conn.query("INSERT INTO payments (registrationId, amount, currency, paymentStatus, transactionReference) VALUES ('FB-ORPHANYYYY','150.00','INR','processing','ORPHANUTR0001')");
      const wb = await downloadWorkbook();
      const findings = sheetRows(wb.getWorksheet("Integrity Check")!).map(r => String(r["Finding"]));
      expect(findings.some(f => f.includes("Orphan participant") && f.includes("FB-ORPHANXXXX"))).toBe(true);
      expect(findings.some(f => f.includes("Orphan payment") && f.includes("FB-ORPHANYYYY"))).toBe(true);
      expect(JSON.stringify(sheetRows(wb.getWorksheet("Participant Details")!))).not.toContain("ORPHAN_PERSON");
      expect(JSON.stringify(sheetRows(wb.getWorksheet("Payment Records")!))).not.toContain("ORPHANUTR0001");
      await conn.query("DELETE FROM participants WHERE registrationId='FB-ORPHANXXXX'");
      await conn.query("DELETE FROM payments WHERE registrationId='FB-ORPHANYYYY'");
    });
  });
});
