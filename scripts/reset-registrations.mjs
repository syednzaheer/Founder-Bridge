// One-off, explicitly gated reset of registration data.
// Runs on start but does nothing unless WIPE_REGISTRATION_DATA is exactly the confirmation phrase below.
// Empties registration-related tables only; schema, indexes, constraints and the users table are untouched.
import mysql from "mysql2/promise";

const CONFIRM = "DELETE-ALL-FOUNDERBRIDGE-REGISTRATIONS";
if (process.env.WIPE_REGISTRATION_DATA !== CONFIRM) process.exit(0);
if (!process.env.DATABASE_URL) { console.error("[reset] DATABASE_URL missing; nothing wiped"); process.exit(1); }

const TABLES = ["notifications", "auditLogs", "payments", "participants", "ideas", "registrations"];
const conn = await mysql.createConnection(process.env.DATABASE_URL);
try {
  const [[{ db }]] = await conn.query("SELECT DATABASE() AS db");
  console.log(`[reset] database: ${db}`);
  const count = async t => Number((await conn.query(`SELECT COUNT(*) AS n FROM \`${t}\``))[0][0].n);
  for (const t of TABLES) console.log(`[reset] before ${t}: ${await count(t)}`);
  await conn.query("SET FOREIGN_KEY_CHECKS = 0");
  for (const t of TABLES) await conn.query(`TRUNCATE TABLE \`${t}\``);
  await conn.query("SET FOREIGN_KEY_CHECKS = 1");
  for (const t of TABLES) console.log(`[reset] after ${t}: ${await count(t)}`);
  console.log("[reset] done");
} finally {
  await conn.end();
}
