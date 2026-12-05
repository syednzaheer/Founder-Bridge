import { COOKIE_NAME } from "@shared/const";
import { getSessionCookieOptions } from "./_core/cookies";
import { systemRouter } from "./_core/systemRouter";
import { adminProcedure, publicProcedure, router } from "./_core/trpc";
import { getDb } from "./db";
import { auditLogs, ideas, participants, payments, registrations } from "../drizzle/schema";
import { TRPCError } from "@trpc/server";
import { count, eq, notInArray } from "drizzle-orm";
import { z } from "zod";
import { createRegistration, paymentReferenceInput, registrationInput, releaseTeamNameReservation, submitPaymentReference } from "./registration";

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
        db.select({ value: count() }).from(registrations).where(notInArray(registrations.registrationStatus, ["draft", "expired"])),
        db.select({ value: count() }).from(payments).where(eq(payments.paymentStatus, "verified")),
        db.select({ value: count() }).from(payments).where(eq(payments.paymentStatus, "pending")),
        db.select({ value: count() }).from(payments).where(eq(payments.paymentStatus, "failed")),
      ]);
      return { totalRegistrations: Number(total[0]?.value ?? 0), verifiedPayments: Number(confirmed[0]?.value ?? 0), pendingPayments: Number(pending[0]?.value ?? 0), failedPayments: Number(failed[0]?.value ?? 0) };
    }),
    releaseTeamName: adminProcedure
      .input(z.object({ registrationId: z.string().trim().min(1), reason: z.string().trim().min(3).max(200) }))
      .mutation(({ input }) => releaseTeamNameReservation(input.registrationId, input.reason)),
  }),
});

export type AppRouter = typeof appRouter;
