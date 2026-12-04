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
import { createRegistration, submitPaymentReference } from "../registration";
import { TRPCError } from "@trpc/server";
import { ZodError } from "zod";
import { serveStatic, setupVite } from "./vite";
import { registerAdminExport } from "../adminExport";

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

async function startServer() {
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
  app.post("/api/register", async (req, res) => {
    try {
      const result = await createRegistration(req.body);
      res.status(201).json(result);
    } catch (error) {
      if (error instanceof ZodError) {
        res.status(400).json({ error: error.issues[0]?.message ?? "Please check the registration details." });
        return;
      }
      if (error instanceof TRPCError) {
        res.status(error.code === "PRECONDITION_FAILED" ? 412 : 400).json({ error: error.message });
        return;
      }
      console.error("[Registration] Failed:", error);
      res.status(500).json({ error: "Registration could not be saved. Please try again." });
    }
  });
  app.post("/api/payment/submit-reference", async (req, res) => {
    try {
      const result = await submitPaymentReference(req.body);
      res.status(200).json(result);
    } catch (error) {
      if (error instanceof ZodError) {
        res.status(400).json({ error: error.issues[0]?.message ?? "Enter a valid transaction ID." });
        return;
      }
      if (error instanceof TRPCError) {
        const status = error.code === "NOT_FOUND" ? 404 : error.code === "PRECONDITION_FAILED" ? 412 : error.code === "CONFLICT" ? 409 : 400;
        res.status(status).json({ error: error.message });
        return;
      }
      console.error("[Payment] Reference submission failed:", error);
      res.status(500).json({ error: "Payment reference could not be submitted. Please try again." });
    }
  });
  app.get("/manus-routes.json", async (_req, res) => {
    const manifest = await readFile(join(process.cwd(), "public/manus-routes.json"), "utf8");
    res.type("application/json").send(manifest);
  });
  registerAdminExport(app);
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

  const port = Number(process.env.PORT || "3000");
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error("Invalid PORT");
  server.on("error", error => { console.error("Server failed:", error.message); process.exit(1); });
  server.listen(port, "0.0.0.0", () => console.log(`Server listening on port ${port}`));
}

startServer().catch(error => { console.error(error); process.exit(1); });
