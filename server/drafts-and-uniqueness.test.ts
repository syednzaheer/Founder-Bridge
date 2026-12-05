import { rm } from "node:fs/promises";
import { join } from "node:path";
import ExcelJS from "exceljs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildRegistrationWorkbook, fetchExportRecords } from "./exportExcel";
import { getLocalRegistrationStore } from "./localRegistrationDb";
import {
  createRegistration,
  getDraftForUser,
  REGISTRATION_DEADLINE,
  releaseTeamNameReservation,
  saveDraftForUser,
  submitPaymentReference,
} from "./registration";

const TEST_DB_PATH = join(process.cwd(), ".local", `drafts-uniq-test-${Date.now()}.sqlite`);
const prevEnv = {
  NODE_ENV: process.env.NODE_ENV,
  DATABASE_URL: process.env.DATABASE_URL,
  FOUNDERBRIDGE_LOCAL_DB_PATH: process.env.FOUNDERBRIDGE_LOCAL_DB_PATH,
};

function makeParticipant(n: number, email?: string) {
  return {
    fullName: `Member ${n}`,
    phone: `+9198000000${String(n).padStart(2, "0")}`,
    email: email ?? `member${n}@example.com`,
    emergencyContact: `+9199000000${String(n).padStart(2, "0")}`,
    whatsappConsent: true,
  };
}

describe("Phase 2: team-name uniqueness, 7-day reservations, Google draft recovery, and Excel filtering", () => {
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

  it("supports individual and teams of 2, 3, 4 and blocks case/whitespace duplicate team names", async () => {
    const indiv = await createRegistration({
      registrationType: "individual",
      teamSize: 1,
      participants: [makeParticipant(1)],
      ideaTitle: "Solo Project",
      ideaDescription: "Solo description.",
      ideaTheme: "Open Innovation",
      informationConfirmed: true,
    });
    expect(indiv.registrationId).toMatch(/^FB-/);

    const team2 = await createRegistration({
      registrationType: "team",
      teamSize: 2,
      teamName: "Team Alpha",
      participants: [makeParticipant(2), makeParticipant(3)],
      ideaTitle: "Alpha Project",
      ideaDescription: "Alpha description.",
      ideaTheme: "HealthTech & MedTech",
      informationConfirmed: true,
    });
    expect(team2.registrationId).toMatch(/^FB-/);

    for (const variant of ["team alpha", "TEAM ALPHA", "  Team   Alpha  "]) {
      await expect(
        createRegistration({
          registrationType: "team",
          teamSize: 3,
          teamName: variant,
          participants: [makeParticipant(4), makeParticipant(5), makeParticipant(6)],
          ideaTitle: "Clone Project",
          ideaDescription: "Should be blocked.",
          ideaTheme: "FinTech & Financial Innovation",
          informationConfirmed: true,
        })
      ).rejects.toThrow(/already taken/i);
    }

    const team4 = await createRegistration({
      registrationType: "team",
      teamSize: 4,
      teamName: "Quad Innovators",
      participants: [makeParticipant(7), makeParticipant(8), makeParticipant(9), makeParticipant(10)],
      ideaTitle: "Quad Project",
      ideaDescription: "Four-member team.",
      ideaTheme: "EdTech & Future of Learning",
      informationConfirmed: true,
    });
    expect(team4.registrationId).toMatch(/^FB-/);
  });

  it("handles two simultaneous attempts to reserve the same team name and simultaneous drafts for the same UID", async () => {
    const results = await Promise.allSettled([
      createRegistration({
        registrationType: "team",
        teamSize: 2,
        teamName: "Concurrent Force",
        participants: [makeParticipant(11), makeParticipant(12)],
        ideaTitle: "Race A",
        ideaDescription: "First racer.",
        ideaTheme: "Open Innovation",
        informationConfirmed: true,
      }),
      createRegistration({
        registrationType: "team",
        teamSize: 2,
        teamName: "  concurrent   force ",
        participants: [makeParticipant(13), makeParticipant(14)],
        ideaTitle: "Race B",
        ideaDescription: "Second racer.",
        ideaTheme: "Open Innovation",
        informationConfirmed: true,
      }),
    ]);

    const fulfilled = results.filter(r => r.status === "fulfilled");
    const rejected = results.filter(r => r.status === "rejected");
    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);

    // Concurrent draft creation for the same Google UID must yield a single registrationId
    const draftPair = await Promise.all([
      saveDraftForUser("uid-concurrent-tab", {
        registrationType: "team",
        teamSize: 2,
        teamName: "Tab Syncers",
        ideaTitle: "Tab Idea",
      }),
      saveDraftForUser("uid-concurrent-tab", {
        registrationType: "team",
        teamSize: 2,
        teamName: "Tab Syncers",
        ideaTitle: "Tab Idea",
      }),
    ]);
    expect(draftPair[0].registrationId).toBe(draftPair[1].registrationId);
  });

  it("preserves all draft fields, never overwrites with empty fields, resumes after 2 days, and retains team name on UTR", async () => {
    const day0 = new Date("2026-12-01T10:00:00+05:30");
    const saved = await saveDraftForUser(
      "uid-alice",
      {
        registrationType: "team",
        teamSize: 2,
        teamName: "Solar Sparks",
        participants: [makeParticipant(20, "alice@example.com"), makeParticipant(21, "bob@example.com")],
        ideaTitle: "Solar Tracker",
        ideaDescription: "Dual-axis solar tracker.",
        ideaTheme: "Open Innovation",
      },
      day0
    );
    expect(saved.registrationStatus).toBe("draft");

    // Partial/empty update must not overwrite existing saved values
    const merged = await saveDraftForUser(
      "uid-alice",
      {
        registrationType: "team",
        teamSize: 2,
        teamName: "",
        ideaTitle: "",
      },
      day0
    );
    expect(merged.data.teamName).toBe("Solar Sparks");
    expect(merged.data.ideaTitle).toBe("Solar Tracker");

    // Submit registration (upgrades draft -> pending_payment keeping original registrationId)
    const submitted = await createRegistration(
      {
        registrationType: "team",
        teamSize: 2,
        teamName: "Solar Sparks",
        participants: [makeParticipant(20, "alice@example.com"), makeParticipant(21, "bob@example.com")],
        ideaTitle: "Solar Tracker",
        ideaDescription: "Dual-axis solar tracker.",
        ideaTheme: "Open Innovation",
        informationConfirmed: true,
      },
      { firebaseUid: "uid-alice", now: day0 }
    );
    expect(submitted.registrationId).toBe(saved.registrationId);

    // Return 2 days later -> restores pending_payment with original registrationId, capped at deadline
    const day2 = new Date("2026-12-03T10:00:00+05:30");
    const resumed = await getDraftForUser("uid-alice", day2);
    expect(resumed).not.toBeNull();
    expect(resumed!.registrationId).toBe(saved.registrationId);
    expect(resumed!.registrationStatus).toBe("pending_payment");
    expect(new Date(resumed!.reservationExpiresAt!).getTime()).toBeLessThanOrEqual(REGISTRATION_DEADLINE.getTime());

    // Another Google UID cannot submit payment for Alice's registration
    await expect(
      submitPaymentReference(
        { registrationId: saved.registrationId, transactionReference: "HIJACKUTR12345" },
        { firebaseUid: "uid-intruder" }
      )
    ).rejects.toThrow(/not authorized/i);

    // Alice submits UTR -> processing, team name permanently retained (cannot be released)
    const pay = await submitPaymentReference(
      { registrationId: saved.registrationId, transactionReference: "000SOLAR9988" },
      { firebaseUid: "uid-alice" }
    );
    expect(pay.status).toBe("processing");

    await expect(releaseTeamNameReservation(saved.registrationId, "test")).rejects.toThrow(/cannot release/i);
  });

  it("releases expired drafts/unpaid registrations automatically and excludes drafts/expired from Excel export", async () => {
    const nov25 = new Date("2026-11-25T10:00:00+05:30");
    await saveDraftForUser(
      "uid-expired-user",
      {
        registrationType: "team",
        teamSize: 2,
        teamName: "Phoenix Reborn",
        ideaTitle: "Old Draft",
      },
      nov25
    );

    // 8 days later (> 7 days): draft expires automatically, releasing "Phoenix Reborn"
    const dec03 = new Date("2026-12-03T11:00:00+05:30");
    const newClaim = await createRegistration(
      {
        registrationType: "team",
        teamSize: 2,
        teamName: "Phoenix Reborn",
        participants: [makeParticipant(30), makeParticipant(31)],
        ideaTitle: "Claimed After Expiry",
        ideaDescription: "Successfully claimed.",
        ideaTheme: "Cybersecurity & Digital Trust",
        informationConfirmed: true,
      },
      { now: dec03 }
    );
    expect(newClaim.registrationId).toMatch(/^FB-/);

    // Excel export must exclude uid-concurrent-tab ("draft") and uid-expired-user ("expired")
    const records = await fetchExportRecords();
    expect(records.some(r => r.teamName === "Tab Syncers")).toBe(false);
    expect(records.some(r => r.teamName === "Solar Sparks")).toBe(true);
    expect(records.some(r => r.teamName === "Phoenix Reborn")).toBe(true);

    const workbook = await buildRegistrationWorkbook(records);
    const buf = await workbook.xlsx.writeBuffer();
    const parsed = new ExcelJS.Workbook();
    await parsed.xlsx.load(buf);

    const overview = parsed.getWorksheet("Registration Overview")!;
    const themeSheet = parsed.getWorksheet("Theme Summary")!;
    let themeTotal = 0;
    themeSheet.eachRow((row, rowNum) => {
      if (rowNum > 1 && row.getCell(1).value !== "Total registrations") themeTotal += Number(row.getCell(2).value);
    });
    expect(themeTotal).toBe(overview.rowCount - 1);
  });

  it("allows the same person (same UID, email, phone) to participate in multiple genuinely different team registrations", async () => {
    const sharedLeader = {
      fullName: "Riya Deshmukh",
      phone: "+919855511122",
      email: "riya.deshmukh@example.com",
      emergencyContact: "+919855511100",
      whatsappConsent: true,
    };

    const teamOne = await createRegistration(
      {
        registrationType: "team",
        teamSize: 2,
        teamName: "Team Phoenix",
        participants: [sharedLeader, makeParticipant(40, "teammate1@example.com")],
        ideaTitle: "Phoenix Grid",
        ideaDescription: "Smart energy routing.",
        ideaTheme: "Open Innovation",
        informationConfirmed: true,
      },
      { firebaseUid: "uid-riya" }
    );
    await submitPaymentReference(
      { registrationId: teamOne.registrationId, transactionReference: "UTRPHOENIX01" },
      { firebaseUid: "uid-riya" }
    );

    const teamTwo = await createRegistration(
      {
        registrationType: "team",
        teamSize: 2,
        teamName: "Team Orion",
        participants: [sharedLeader, makeParticipant(41, "teammate2@example.com")],
        ideaTitle: "Orion Health",
        ideaDescription: "Rural triage assistant.",
        ideaTheme: "HealthTech & MedTech",
        informationConfirmed: true,
      },
      { firebaseUid: "uid-riya" }
    );
    await submitPaymentReference(
      { registrationId: teamTwo.registrationId, transactionReference: "UTRORION002" },
      { firebaseUid: "uid-riya" }
    );

    expect(teamOne.registrationId).not.toBe(teamTwo.registrationId);

    const records = await fetchExportRecords();
    const riyaTeams = records.filter(r => r.participants.some(p => p.email === "riya.deshmukh@example.com"));
    expect(riyaTeams.map(t => t.teamName)).toEqual(["Team Phoenix", "Team Orion"]);
  });
});
