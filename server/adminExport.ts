import { createHash, timingSafeEqual } from "node:crypto";
import type { Express, Request, Response } from "express";
import { buildRegistrationWorkbook, fetchExportData } from "./exportExcel";

const digest = (v: string) => createHash("sha256").update(v).digest();

export function exportTokenMatches(supplied: string | undefined | null, expected = process.env.ADMIN_EXPORT_TOKEN) {
  if (!expected || !supplied) return false;
  return timingSafeEqual(digest(supplied), digest(expected));
}

// Failed-attempt limiter per client IP (never keyed on or storing the supplied token).
const failures = new Map<string, { count: number; resetsAt: number }>();
const FAIL_WINDOW_MS = 15 * 60 * 1000;
const MAX_FAILURES = 10;

function blocked(ip: string) {
  const entry = failures.get(ip);
  if (!entry) return false;
  if (Date.now() >= entry.resetsAt) {
    failures.delete(ip);
    return false;
  }
  return entry.count >= MAX_FAILURES;
}
function recordFailure(ip: string) {
  const now = Date.now();
  const entry = failures.get(ip);
  if (!entry || now >= entry.resetsAt) failures.set(ip, { count: 1, resetsAt: now + FAIL_WINDOW_MS });
  else entry.count += 1;
  if (failures.size > 2000) for (const [k, v] of failures) if (now >= v.resetsAt) failures.delete(k);
}

function noStore(res: Response) {
  res.set({ "Cache-Control": "no-store, max-age=0", Pragma: "no-cache", "X-Robots-Tag": "noindex, nofollow", "X-Content-Type-Options": "nosniff" });
}

const PAGE = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="robots" content="noindex,nofollow">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>FounderBridge organizer export</title>
<style>
body{font-family:system-ui,sans-serif;background:#0f172a;color:#e2e8f0;margin:0;display:grid;place-items:center;min-height:100vh}
main{background:#1e293b;padding:2rem;border-radius:12px;width:min(92vw,420px)}
h1{font-size:1.2rem;margin:0 0 .5rem}p{font-size:.9rem;color:#94a3b8}
input,button{width:100%;box-sizing:border-box;padding:.7rem;border-radius:8px;border:1px solid #475569;font-size:1rem;margin-top:.75rem}
input{background:#0f172a;color:#e2e8f0}button{background:#f59e0b;color:#111827;font-weight:600;cursor:pointer;border:0}
button:disabled{opacity:.6;cursor:wait}#msg{min-height:1.4rem;font-size:.9rem;margin-top:.75rem}
</style></head><body><main>
<h1>Organizer registration export</h1>
<p>Enter the organizer key to download the latest registrations workbook. The key is sent in a request header and is kept only in this page's memory.</p>
<form id="f" autocomplete="off"><input id="k" type="password" placeholder="Organizer key" autocomplete="off" required>
<button id="b" type="submit">Download workbook</button></form><div id="msg" role="status"></div>
</main><script>
const f=document.getElementById("f"),k=document.getElementById("k"),b=document.getElementById("b"),m=document.getElementById("msg");
f.addEventListener("submit",async e=>{e.preventDefault();b.disabled=true;m.textContent="Preparing workbook...";
try{const r=await fetch("/api/admin/export",{method:"POST",headers:{Authorization:"Bearer "+k.value},cache:"no-store"});
if(r.ok){const blob=await r.blob();const a=document.createElement("a");a.href=URL.createObjectURL(blob);
a.download="founderbridge-registrations.xlsx";document.body.appendChild(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(a.href),1000);
m.textContent="Download started.";k.value="";}
else if(r.status===401)m.textContent="Incorrect organizer key.";
else if(r.status===429)m.textContent="Too many failed attempts. Try again later.";
else if(r.status===503)m.textContent="Export is not configured on the server.";
else m.textContent="Export failed. Please try again.";}
catch{m.textContent="Network error. Please try again."}finally{b.disabled=false}});
</script></body></html>`;

export function registerAdminExport(app: Express) {
  // Organizer page: contains no data and no secret; the key is typed in and sent via the Authorization header.
  app.get("/api/admin/export", (_req: Request, res: Response) => {
    noStore(res);
    res.type("html").send(PAGE);
  });

  app.post("/api/admin/export", async (req: Request, res: Response) => {
    noStore(res);
    if (!process.env.ADMIN_EXPORT_TOKEN) {
      res.status(503).json({ error: "Export is not configured." });
      return;
    }
    const ip = req.ip ?? "unknown";
    const header = req.headers.authorization;
    const supplied = header?.startsWith("Bearer ") ? header.slice(7).trim() : "";
    if (!exportTokenMatches(supplied)) {
      // Wrong guesses are throttled per client. The correct key is never refused, so an attacker
      // (or a shared proxy IP) cannot lock the organizers out.
      if (blocked(ip)) {
        res.set("Retry-After", String(Math.ceil(FAIL_WINDOW_MS / 1000))).status(429).json({ error: "Too many failed attempts." });
        return;
      }
      recordFailure(ip);
      res.status(401).json({ error: "Unauthorized." });
      return;
    }
    try {
      const { records, issues } = await fetchExportData();
      const workbook = await buildRegistrationWorkbook(records, issues);
      const buffer = await workbook.xlsx.writeBuffer();
      res.setHeader("Content-Type", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
      res.setHeader("Content-Disposition", 'attachment; filename="founderbridge-registrations.xlsx"');
      res.send(Buffer.from(buffer));
    } catch (error) {
      console.error("[Admin Export] Failed:", error instanceof Error ? error.name : "unknown error");
      res.status(500).json({ error: "Could not generate export workbook." });
    }
  });
}
