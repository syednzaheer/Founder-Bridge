import "dotenv/config";
import express from "express";
import { createServer } from "http";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { createExpressMiddleware } from "@trpc/server/adapters/express";
import { registerOAuthRoutes } from "./oauth";
import { publicPlatformScript } from "./publicConfig";
import { appRouter } from "../routers";
import { createContext } from "./context";
import { createRegistration, getDraftForUser, saveDraftForUser, submitPaymentReference } from "../registration";
import { registerAdminExport } from "../adminExport";
import { extractBearerToken, isFirebaseAuthAvailable, isFirebaseAuthRequired, verifyFirebaseIdToken } from "./firebaseAuth";
import { TRPCError } from "@trpc/server";
import { ZodError } from "zod";
import { serveStatic, setupVite } from "./vite";

const requestWindows = new Map<string, { count: number; resetsAt: number }>();
const RATE_LIMIT_WINDOW_MS = 10 * 60 * 1000;
function registrationRateLimit(req: express.Request, res: express.Response, next: express.NextFunction) {
  const path = req.path;
  const isCreate = path === "/register" || path.endsWith("/registration.create");
  const isPaymentReference = path === "/payment/submit-reference" || path.endsWith("/registration.submitPaymentReference");
  if (!isCreate && !isPaymentReference) return next();
  const key = `${req.ip}:${isCreate ? "create" : "payment"}`;
  const now = Date.now();
  let window = requestWindows.get(key);
  if (!window || now >= window.resetsAt) {
    window = { count: 0, resetsAt: now + RATE_LIMIT_WINDOW_MS };
    requestWindows.set(key, window);
  }
  const limit = 30;
  if (window.count >= limit) {
    res.set("Retry-After", String(Math.ceil((window.resetsAt - now) / 1000)));
    res.status(429).json({ error: "Too many requests. Please wait a few minutes and try again." });
    return;
  }
  window.count += 1;
  if (requestWindows.size > 5000) {
    for (const [entry, value] of requestWindows) if (now >= value.resetsAt) requestWindows.delete(entry);
    while (requestWindows.size > 5000) requestWindows.delete(requestWindows.keys().next().value!);
  }
  next();
}

/**
 * Resolve the Firebase user for a request. Returns null after sending a response when the request must stop.
 * In production (or REQUIRE_FIREBASE_AUTH=true): 503 if auth cannot be verified, 401 for missing/invalid token.
 * Otherwise (local dev) a token is optional but, if present, must be valid. The UID only ever comes from the verified token.
 */
async function resolveFirebaseUser(
  req: express.Request,
  res: express.Response,
  opts: { required: boolean; action: string }
): Promise<{ uid?: string } | null> {
  const mustAuthenticate = opts.required && isFirebaseAuthRequired();
  if (mustAuthenticate && !isFirebaseAuthAvailable()) {
    res.status(503).json({ error: "Sign-in is temporarily unavailable. Please try again later." });
    return null;
  }
  const token = extractBearerToken(req.headers.authorization);
  if (!token) {
    if (mustAuthenticate) {
      res.status(401).json({ error: `Google sign-in is required to ${opts.action}.` });
      return null;
    }
    return {};
  }
  try {
    const user = await verifyFirebaseIdToken(token);
    return { uid: user.uid };
  } catch {
    res.status(401).json({ error: "Invalid or expired Google session. Please sign in again." });
    return null;
  }
}

export async function buildApp() {
  const app = express();
  const server = createServer(app);
  // Configure body parser with larger size limit for file uploads
  app.use(express.json({ limit: "50mb" }));
  app.use(express.urlencoded({ limit: "50mb", extended: true }));
  app.use("/api", registrationRateLimit);
  app.get("/api/health", (_req, res) => res.json({ status: "ok" }));
  app.get("/api/platform/config.js", (_req, res) => {
    res.set("Cache-Control", "no-store").type("application/javascript").send(publicPlatformScript());
  });
  app.get("/api/registration/draft", async (req, res) => {
    const auth = await resolveFirebaseUser(req, res, { required: true, action: "resume a draft" });
    if (!auth) return;
    if (!auth.uid) {
      res.status(401).json({ error: "Google sign-in is required to resume a draft." });
      return;
    }
    try {
      const draft = await getDraftForUser(auth.uid);
      res.status(200).json({ draft });
    } catch (error) {
      if (error instanceof TRPCError) {
        res.status(error.code === "PRECONDITION_FAILED" ? 412 : 400).json({ error: error.message });
        return;
      }
      console.error("[Draft] Load failed:", error instanceof Error ? error.message : "unknown error");
      res.status(500).json({ error: "Draft could not be loaded." });
    }
  });

  app.put("/api/registration/draft", async (req, res) => {
    const auth = await resolveFirebaseUser(req, res, { required: true, action: "save a draft" });
    if (!auth) return;
    if (!auth.uid) {
      res.status(401).json({ error: "Google sign-in is required to save a draft." });
      return;
    }
    try {
      const draft = await saveDraftForUser(auth.uid, req.body);
      res.status(200).json({ draft });
    } catch (error) {
      if (error instanceof ZodError) {
        res.status(400).json({ error: error.issues[0]?.message ?? "Invalid draft payload." });
        return;
      }
      if (error instanceof TRPCError) {
        const status = error.code === "CONFLICT" ? 409 : error.code === "PRECONDITION_FAILED" ? 412 : 400;
        res.status(status).json({ error: error.message });
        return;
      }
      console.error("[Draft] Save failed:", error instanceof Error ? error.message : "unknown error");
      res.status(500).json({ error: "Draft could not be saved." });
    }
  });

  app.post("/api/register", async (req, res) => {
    const auth = await resolveFirebaseUser(req, res, { required: true, action: "submit a registration" });
    if (!auth) return;
    const firebaseUid = auth.uid;
    try {
      const result = await createRegistration(req.body, { firebaseUid });
      res.status(201).json(result);
    } catch (error) {
      if (error instanceof ZodError) {
        res.status(400).json({ error: error.issues[0]?.message ?? "Please check the registration details." });
        return;
      }
      if (error instanceof TRPCError) {
        const status = error.code === "CONFLICT" ? 409 : error.code === "PRECONDITION_FAILED" ? 412 : 400;
        res.status(status).json({ error: error.message });
        return;
      }
      const dbCode = (error as { code?: string } | null)?.code;
      if (dbCode === "ER_BAD_FIELD_ERROR" || dbCode === "ER_NO_SUCH_TABLE" || dbCode === "WARN_DATA_TRUNCATED") {
        console.error("[Registration] Schema mismatch:", dbCode);
        res.status(503).json({ error: "Registration service is temporarily unavailable while updating. Please try again shortly." });
        return;
      }
      if (dbCode === "ECONNREFUSED" || dbCode === "ETIMEDOUT" || dbCode === "PROTOCOL_CONNECTION_LOST") {
        console.error("[Registration] Database connection error:", dbCode);
        res.status(503).json({ error: "Database connection is temporarily unavailable. Please try again in a moment." });
        return;
      }
      console.error("[Registration] Failed:", error instanceof Error ? error.message : "unknown error");
      res.status(500).json({ error: "Registration could not be saved. Please try again." });
    }
  });
  app.post("/api/payment/submit-reference", async (req, res) => {
    // Token optional: legacy registrations without an owner stay payable; owned ones are enforced in submitPaymentReference.
    const auth = await resolveFirebaseUser(req, res, { required: false, action: "submit a payment reference" });
    if (!auth) return;
    const firebaseUid = auth.uid;
    try {
      const result = await submitPaymentReference(req.body, { firebaseUid });
      res.status(200).json(result);
    } catch (error) {
      if (error instanceof ZodError) {
        res.status(400).json({ error: error.issues[0]?.message ?? "Enter a valid transaction ID." });
        return;
      }
      if (error instanceof TRPCError) {
        const status =
          error.code === "FORBIDDEN"
            ? 403
            : error.code === "NOT_FOUND"
              ? 404
              : error.code === "PRECONDITION_FAILED"
                ? 412
                : error.code === "CONFLICT"
                  ? 409
                  : 400;
        res.status(status).json({ error: error.message });
        return;
      }
      console.error("[Payment] Reference submission failed:", error instanceof Error ? error.message : "unknown error");
      res.status(500).json({ error: "Payment reference could not be submitted. Please try again." });
    }
  });
  registerAdminExport(app);
  app.get("/manus-routes.json", async (_req, res) => {
    const manifest = await readFile(join(process.cwd(), "public/manus-routes.json"), "utf8");
    res.type("application/json").send(manifest);
  });
  registerOAuthRoutes(app);
  // tRPC API
  app.use(
    "/api/trpc",
    createExpressMiddleware({
      router: appRouter,
      createContext,
    })
  );
  app.use("/api", (err: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
    if (err instanceof SyntaxError && "body" in err) {
      res.status(400).json({ error: "Invalid JSON request body." });
      return;
    }
    console.error("[API] Unhandled error:", err);
    res.status(500).json({ error: "Unexpected server error. Please try again." });
  });
  // development mode uses Vite, production mode uses static files
  if (process.env.NODE_ENV === "development") {
    await setupVite(app, server);
  } else {
    serveStatic(app);
  }

  return { app, server };
}

async function startServer() {
  const { server } = await buildApp();
  const port = Number(process.env.PORT || "3000");
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error("Invalid PORT");
  server.on("error", error => { console.error("Server failed:", error.message); process.exit(1); });
  server.listen(port, "0.0.0.0", () => console.log(`Server listening on port ${port}`));
}

if (process.env.FOUNDERBRIDGE_NO_AUTOSTART !== "1") {
  startServer().catch(error => { console.error(error); process.exit(1); });
}
