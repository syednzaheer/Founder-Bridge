/**
 * Read-only pre-migration audit script to detect case-insensitive / whitespace-normalized
 * team-name collisions in an existing MySQL database before applying the UNIQUE index.
 *
 * Usage: DATABASE_URL="mysql://..." npx tsx server/checkTeamNameCollisions.ts
 */
import "dotenv/config";
import { eq, isNotNull, and } from "drizzle-orm";
import { registrations } from "../drizzle/schema";
import { getDb } from "./db";
import { normalizeTeamName } from "./registration";

async function main() {
  const db = await getDb();
  if (!db) {
    console.error("DATABASE_URL is not configured. Nothing to inspect.");
    process.exit(1);
  }

  const rows = await db
    .select({
      id: registrations.id,
      teamName: registrations.teamName,
      registrationStatus: registrations.registrationStatus,
    })
    .from(registrations)
    .where(and(eq(registrations.registrationType, "team"), isNotNull(registrations.teamName)));

  const groups = new Map<string, Array<{ id: string; teamName: string; status: string }>>();
  for (const row of rows) {
    if (!row.teamName) continue;
    if (row.registrationStatus === "expired" || row.registrationStatus === "cancelled" || row.registrationStatus === "rejected") {
      continue;
    }
    const key = normalizeTeamName(row.teamName);
    if (!key) continue;
    const list = groups.get(key) ?? [];
    list.push({ id: row.id, teamName: row.teamName, status: row.registrationStatus });
    groups.set(key, list);
  }

  const collisions = Array.from(groups.entries()).filter(([, list]) => list.length > 1);
  if (collisions.length > 0) {
    console.error(`Found ${collisions.length} team-name collision(s). Resolve before applying unique index:`);
    for (const [normalized, list] of collisions) {
      console.error(`- "${normalized}":`, list);
    }
    process.exit(1);
  }

  console.log(`Checked ${rows.length} team registration(s). Zero collisions found.`);
  process.exit(0);
}

main().catch(err => {
  console.error("Collision audit failed:", err);
  process.exit(1);
});
