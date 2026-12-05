import { int, mysqlEnum, mysqlTable, text, timestamp, varchar, boolean, decimal, index, uniqueIndex } from "drizzle-orm/mysql-core";

export const users = mysqlTable("users", {
  id: int("id").autoincrement().primaryKey(),
  openId: varchar("openId", { length: 64 }).notNull().unique(),
  name: text("name"),
  email: varchar("email", { length: 320 }),
  loginMethod: varchar("loginMethod", { length: 64 }),
  role: mysqlEnum("role", ["user", "admin", "technical", "pmo", "finance"]).default("user").notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
  lastSignedIn: timestamp("lastSignedIn").defaultNow().notNull(),
});

export const registrations = mysqlTable("registrations", {
  id: varchar("id", { length: 24 }).primaryKey(),
  registrationType: mysqlEnum("registrationType", ["individual", "team"]).notNull(),
  teamName: varchar("teamName", { length: 160 }),
  normalizedTeamName: varchar("normalizedTeamName", { length: 160 }),
  teamSize: int("teamSize").notNull(),
  firebaseUid: varchar("firebaseUid", { length: 128 }),
  activeDraftUid: varchar("activeDraftUid", { length: 128 }),
  submissionHash: varchar("submissionHash", { length: 64 }),
  registrationStatus: mysqlEnum("registrationStatus", ["draft", "submitted", "pending_payment", "confirmed", "rejected", "cancelled", "expired"]).default("pending_payment").notNull(),
  reservationExpiresAt: timestamp("reservationExpiresAt"),
  submittedAt: timestamp("submittedAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
}, table => ({
  teamNameIdx: index("team_name_idx").on(table.teamName),
  normalizedTeamNameUnique: uniqueIndex("registration_normalized_team_name_unique").on(table.normalizedTeamName),
  firebaseUidIdx: index("registration_firebase_uid_idx").on(table.firebaseUid),
  activeDraftUidUnique: uniqueIndex("registration_active_draft_uid_unique").on(table.activeDraftUid),
  statusIdx: index("registration_status_idx").on(table.registrationStatus),
  submissionHashUnique: uniqueIndex("registration_submission_hash_unique").on(table.submissionHash),
}));

export const participants = mysqlTable("participants", {
  id: int("id").autoincrement().primaryKey(),
  registrationId: varchar("registrationId", { length: 24 }).notNull(),
  fullName: varchar("fullName", { length: 160 }).notNull(),
  phone: varchar("phone", { length: 20 }).notNull(),
  email: varchar("email", { length: 320 }).notNull(),
  emergencyContact: varchar("emergencyContact", { length: 20 }).notNull(),
  isTeamLeader: boolean("isTeamLeader").default(false).notNull(),
  whatsappConsent: boolean("whatsappConsent").default(false).notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
}, table => ({ registrationIdx: index("participant_registration_idx").on(table.registrationId), emailIdx: index("participant_email_idx").on(table.email) }));

export const ideas = mysqlTable("ideas", {
  id: int("id").autoincrement().primaryKey(),
  registrationId: varchar("registrationId", { length: 24 }).notNull().unique(),
  theme: varchar("theme", { length: 120 }).notNull(),
  title: varchar("title", { length: 500 }).notNull(),
  description: text("description").notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
});

export const payments = mysqlTable("payments", {
  id: int("id").autoincrement().primaryKey(),
  registrationId: varchar("registrationId", { length: 24 }).notNull().unique(),
  amount: decimal("amount", { precision: 10, scale: 2 }).notNull().default("150.00"),
  currency: varchar("currency", { length: 3 }).notNull().default("INR"),
  gatewayOrderId: varchar("gatewayOrderId", { length: 160 }),
  gatewayPaymentId: varchar("gatewayPaymentId", { length: 160 }),
  transactionReference: varchar("transactionReference", { length: 160 }),
  paymentStatus: mysqlEnum("paymentStatus", ["pending", "processing", "verified", "failed", "rejected", "refund_pending", "refunded"]).default("pending").notNull(),
  evidenceKey: varchar("evidenceKey", { length: 500 }),
  verificationTimestamp: timestamp("verificationTimestamp"),
  verifyingUserId: int("verifyingUserId"),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
}, table => ({ transactionReferenceUnique: uniqueIndex("payment_transaction_reference_unique").on(table.transactionReference) }));

export const notifications = mysqlTable("notifications", {
  id: int("id").autoincrement().primaryKey(),
  participantId: int("participantId").notNull(),
  registrationId: varchar("registrationId", { length: 24 }).notNull(),
  channel: mysqlEnum("channel", ["email", "whatsapp"]).notNull(),
  notificationStatus: mysqlEnum("notificationStatus", ["queued", "sent", "delivered", "failed"]).default("queued").notNull(),
  providerReference: varchar("providerReference", { length: 200 }),
  attemptCount: int("attemptCount").default(0).notNull(),
  failureReason: text("failureReason"),
  attemptedAt: timestamp("attemptedAt"),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
});

export const auditLogs = mysqlTable("auditLogs", {
  id: int("id").autoincrement().primaryKey(),
  userId: int("userId"),
  action: varchar("action", { length: 120 }).notNull(),
  entity: varchar("entity", { length: 120 }).notNull(),
  entityId: varchar("entityId", { length: 120 }).notNull(),
  previousState: text("previousState"),
  newState: text("newState"),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
});

export type User = typeof users.$inferSelect;
export type InsertUser = typeof users.$inferInsert;
export type Registration = typeof registrations.$inferSelect;
export type Participant = typeof participants.$inferSelect;
