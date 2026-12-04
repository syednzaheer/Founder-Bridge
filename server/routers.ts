import { COOKIE_NAME } from "@shared/const";
import { getSessionCookieOptions } from "./_core/cookies";
import { systemRouter } from "./_core/systemRouter";
import { adminProcedure, publicProcedure, router } from "./_core/trpc";
import { getDb } from "./db";
import { auditLogs, ideas, participants, payments, registrations } from "../drizzle/schema";
import { TRPCError } from "@trpc/server";
import { count, eq } from "drizzle-orm";
import { createRegistration, paymentReferenceInput, registrationInput, submitPaymentReference } from "./registration";

export const appRouter = router({
  system: systemRouter,
  auth: router({
    me: publicProcedure.query(opts => opts.ctx.user),
    logout: publicProcedure.mutation(({ ctx }) => {
      const cookieOptions = getSessionCookieOptions(ctx.req);
      ctx.res.clearCookie(COOKIE_NAME, { ...cookieOptions, maxAge: -1 });
      return { success: true } as const;
    }),
  }),

  registration: router({
    create: publicProcedure.input(registrationInput).mutation(({ input }) => createRegistration(input)),
    submitPaymentReference: publicProcedure.input(paymentReferenceInput).mutation(({ input }) => submitPaymentReference(input)),
  }),

  admin: router({
    summary: adminProcedure.query(async () => {
      const db = await getDb();
      if (!db) throw new TRPCError({ code: "PRECONDITION_FAILED", message: "Dashboard database is not configured yet." });
      const [total, confirmed, pending, failed] = await Promise.all([
        db.select({ value: count() }).from(registrations),
        db.select({ value: count() }).from(payments).where(eq(payments.paymentStatus, "verified")),
        db.select({ value: count() }).from(payments).where(eq(payments.paymentStatus, "pending")),
        db.select({ value: count() }).from(payments).where(eq(payments.paymentStatus, "failed")),
      ]);
      return { totalRegistrations: Number(total[0]?.value ?? 0), verifiedPayments: Number(confirmed[0]?.value ?? 0), pendingPayments: Number(pending[0]?.value ?? 0), failedPayments: Number(failed[0]?.value ?? 0) };
    }),
  }),
});

export type AppRouter = typeof appRouter;
