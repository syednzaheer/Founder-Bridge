import { ArrowRight, Award, CalendarDays, Check, CheckCircle2, Clock3, Compass, Copy, Globe2, Handshake, Mail, Menu, Phone, ShieldCheck, Users, X } from "lucide-react";
import { motion, MotionConfig } from "framer-motion";
import { FormEvent, useEffect, useState } from "react";
import { Link } from "wouter";
import QRCode from "qrcode";
import { buildPaymentUpiIntent, PAYMENT_UPI_ID } from "@/lib/payment";
import {
  completeGoogleRedirect,
  getCurrentIdToken,
  isFirebaseConfigured,
  signInWithGoogle,
  signOutGoogle,
  subscribeAuthState,
} from "@/lib/firebase";
import { SiteFooter } from "@/components/SiteFooter";
import type { User as FirebaseUser } from "firebase/auth";

async function requestJson<T>(
  method: "GET" | "POST" | "PUT",
  url: string,
  body: unknown,
  fallbackError: string,
  authToken?: string | null
): Promise<T> {
  const controller = new AbortController();
  const timeout = window.setTimeout(() => controller.abort(), 15000);
  const headers: Record<string, string> = {};
  if (body !== undefined) headers["content-type"] = "application/json";
  if (authToken) headers["authorization"] = `Bearer ${authToken}`;
  let response: Response;
  try {
    response = await fetch(url, {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
      signal: controller.signal,
    });
  } catch (err) {
    if (err instanceof DOMException && err.name === "AbortError") {
      throw new Error("Request timed out. Please check your connection and try again.");
    }
    throw new Error("Network error or server unavailable. Please check your connection and try again.");
  } finally {
    window.clearTimeout(timeout);
  }
  const raw = await response.text();
  let payload: Record<string, unknown> | undefined;
  if (raw.trim()) {
    try {
      payload = JSON.parse(raw) as Record<string, unknown>;
    } catch {
      payload = undefined;
    }
  }
  if (!response.ok) {
    const serverError = typeof payload?.error === "string" ? payload.error : "";
    if (serverError) throw new Error(serverError);
    if (response.status === 404) {
      throw new Error("Registration service was not found. Make sure the full application server is running.");
    }
    throw new Error(`${fallbackError} (HTTP ${response.status})`);
  }
  if (!payload) {
    throw new Error("Server returned an empty or invalid response. Please try again.");
  }
  return payload as T;
}

const postJson = <T,>(url: string, body: unknown, fallbackError: string, authToken?: string | null) =>
  requestJson<T>("POST", url, body, fallbackError, authToken);

type Participant = { fullName: string; phone: string; email: string; emergencyContact: string; whatsappConsent: boolean };
const emptyParticipant = (): Participant => ({ fullName: "", phone: "", email: "", emergencyContact: "", whatsappConsent: false });
const THEMES = [
  { name: "HealthTech & MedTech", text: "Digital healthcare, medical innovation, monitoring, diagnostics, and accessibility.", icon: "✚" },
  { name: "AI, Machine Learning & Automation", text: "Artificial intelligence, intelligent systems, workflow automation, and predictive solutions.", icon: "⌘" },
  { name: "Cybersecurity & Digital Trust", text: "Data privacy, secure systems, fraud prevention, identity protection, and digital safety.", icon: "◇" },
  { name: "FinTech & Financial Innovation", text: "Digital payments, financial inclusion, accounting automation, and financial services.", icon: "₹" },
  { name: "EdTech & Future of Learning", text: "Personalised learning, accessible education, skill development, and innovative learning tools.", icon: "▤" },
  { name: "Open Innovation", text: "Original ideas in sustainability, agriculture, smart cities, and other emerging fields.", icon: "✳" },
] as const;
const wordCount = (value: string) => value.trim() ? value.trim().split(/\s+/).length : 0;
const WHATSAPP_URL = "https://chat.whatsapp.com/KDGTXvCC5AF6jfbu4YOYu4?s=cl&p=a&iam=2";

function PersonSilhouette({ index }: { index: number }) {
  return (
    <svg
      viewBox="0 0 18 20"
      width="15"
      height="17"
      fill="currentColor"
      style={{ ["--i" as string]: index }}
      aria-hidden="true"
    >
      <circle cx="9" cy="5.5" r="3.4" />
      <path d="M2.5 18.5c0-3.4 2.9-5.8 6.5-5.8s6.5 2.4 6.5 5.8v.5h-13v-.5z" />
    </svg>
  );
}

function BrandMark() { return <Link href="/" className="brand-lockup" aria-label="FounderBridge home"><img src="/founderbridge-logo.jpeg" alt="FounderBridge" /></Link>; }
function Nav() {
  const [open, setOpen] = useState(false);
  return <header className="site-nav"><div className="nav-inner"><BrandMark /><nav className={open ? "nav-links is-open" : "nav-links"}><a href="/#event" onClick={() => setOpen(false)}>Event Details</a><a href="/#contact" onClick={() => setOpen(false)}>Organizing Team</a><Link className="nav-cta" href="/register" onClick={() => setOpen(false)}>REGISTER NOW <ArrowRight size={16} /></Link></nav><button className="menu-button" onClick={() => setOpen(!open)} aria-label="Toggle menu">{open ? <X size={22} /> : <Menu size={22} />}</button></div></header>;
}
function SectionLabel({ number, children }: { number: string; children: string }) { return <div className="section-label"><span>{number}</span>{children}</div>; }
function Pill({ children }: { children: React.ReactNode }) { return <span className="pill">{children}</span>; }
function normalizeIndianPhone(value: string) { return value.replace(/[^\d+]/g, "").replace(/(?!^)\+/g, "").slice(0, 13); }
const isIndianPhone = (value: string) => /^(?:\+91|91)?[6-9]\d{9}$/.test(value);

const BENEFITS = [
  {
    title: "RECOGNITION & CERTIFICATES",
    icon: Award,
    points: [
      "Every participant receives a participation certificate.",
      "Winners, first runners-up and second runners-up receive special certificates.",
    ],
  },
  {
    title: "LEARNING & EXPERT GUIDANCE",
    icon: Compass,
    points: [
      "Training sessions and expert guidance are being planned.",
      "Further details will be announced soon.",
    ],
  },
  {
    title: "OPPORTUNITIES & NETWORKING",
    icon: Handshake,
    points: [
      "Networking opportunities are being planned for participants.",
      "Prize money is planned for winners and runners-up, subject to final confirmation.",
    ],
  },
] as const;

const EASE_OUT_EXPO = [0.22, 1, 0.36, 1] as const;

function applyCardTilt(event: React.MouseEvent<HTMLElement>) {
  const r = event.currentTarget.getBoundingClientRect();
  const xRatio = (event.clientX - r.left) / r.width;
  const yRatio = (event.clientY - r.top) / r.height;
  event.currentTarget.style.setProperty("--rx", `${(yRatio - 0.5) * -6}deg`);
  event.currentTarget.style.setProperty("--ry", `${(xRatio - 0.5) * 6}deg`);
  event.currentTarget.style.setProperty("--px", `${xRatio * 12 - 6}px`);
  event.currentTarget.style.setProperty("--py", `${yRatio * 12 - 6}px`);
  event.currentTarget.style.setProperty("--mx", `${(xRatio * 100).toFixed(1)}%`);
  event.currentTarget.style.setProperty("--my", `${(yRatio * 100).toFixed(1)}%`);
}

function resetCardTilt(event: React.MouseEvent<HTMLElement>) {
  ["--rx", "--ry", "--px", "--py", "--mx", "--my"].forEach(prop => event.currentTarget.style.removeProperty(prop));
}

export default function Home() {
  return <MotionConfig reducedMotion="user"><Nav /><main>
    <section className="hero hero-focused">
      <motion.div className="hero-copy" initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.55, ease: EASE_OUT_EXPO }}>
        <div className="eyebrow">FOUNDERBRIDGE PRESENTS</div><h1>FOUNDERBRIDGE<br />IDEATHON</h1><p className="hero-lede">An online ideathon for individuals and teams ready to submit a clear project idea.</p><Link href="/register" className="button button-primary hero-register">REGISTER NOW <ArrowRight size={19} /></Link><div className="hero-meta"><Pill><Clock3 size={14} /> REGISTRATION CLOSES 10 DECEMBER · 12 PM IST</Pill><Pill><span className="rupee">₹</span> ₹150 ENTRY FEE</Pill></div>
      </motion.div>
      <motion.div className="hero-facts" initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.65, delay: 0.1, ease: EASE_OUT_EXPO }}>
        <div className="logo-display"><img src="/founderbridge-logo.jpeg" alt="Official FounderBridge logo" /></div><div className="fact-list"><div><CalendarDays size={20} /><span>10 DECEMBER 2026<small>SUNDAY</small></span></div><div><Clock3 size={20} /><span>4:00 PM - 7:00 PM<small>IST</small></span></div><div><Globe2 size={20} /><span>ONLINE EVENT<small>JOIN FROM ANYWHERE</small></span></div><div><span className="fact-rupee">₹150</span><span>REGISTRATION FEE<small>INDIVIDUAL OR TEAM OF UP TO 4</small></span></div></div>
      </motion.div>
    </section>

    <motion.section id="event" className="essential-section section-shell" initial={{ opacity: 0, y: 22 }} whileInView={{ opacity: 1, y: 0 }} viewport={{ once: true, amount: 0.15 }} transition={{ duration: 0.55, ease: EASE_OUT_EXPO }}>
      <div className="essential-heading"><div><SectionLabel number="01">EVENT DETAILS</SectionLabel><h2 className="section-title-uppercase">EVERYTHING<br />YOU NEED.</h2></div><div className="deadline-card"><span>REGISTRATION DEADLINE</span><strong>10 DECEMBER · 12:00 PM IST</strong><small>Register alone or as a team of up to four — ₹150 total per registration, not per participant.</small></div></div>
      <div className="essential-grid">{BENEFITS.map((benefit, index) => { const Icon = benefit.icon; return <motion.article className="benefit-card" key={benefit.title} initial={{ opacity: 0, y: 18 }} whileInView={{ opacity: 1, y: 0 }} viewport={{ once: true, amount: 0.15 }} transition={{ duration: 0.45, delay: index * 0.08, ease: EASE_OUT_EXPO }} onMouseMove={applyCardTilt} onMouseLeave={resetCardTilt}><Icon size={20} /><strong>{benefit.title}</strong><ul>{benefit.points.map(point => <li key={point}>{point}</li>)}</ul></motion.article>; })}</div>
      <p className="benefits-note">Additional benefits such as training, expert guidance, networking and prize money are subject to final confirmation.</p>
    </motion.section>

    <motion.section className="opportunity-hook section-shell" aria-label="Why participate" initial={{ opacity: 0, y: 20 }} whileInView={{ opacity: 1, y: 0 }} viewport={{ once: true, amount: 0.25 }} transition={{ duration: 0.55, ease: EASE_OUT_EXPO }}>
      <div className="opportunity-hook-inner"><span className="status-kicker">WHY PARTICIPATE · ₹150 PER REGISTRATION</span><h2>Your Idea Deserves More Than Just a Submission.</h2><p>For just ₹150 per registration, take a step towards recognition, new learning experiences and exciting opportunities.</p></div>
    </motion.section>

    <motion.section className="theme-section section-shell" id="themes" initial={{ opacity: 0, y: 22 }} whileInView={{ opacity: 1, y: 0 }} viewport={{ once: true, amount: 0.12 }} transition={{ duration: 0.55, ease: EASE_OUT_EXPO }}>
      <SectionLabel number="02">IDEATHON THEMES</SectionLabel><h2>CHOOSE A FIELD<br /><em>TO REIMAGINE.</em></h2>
      <div className="theme-grid">{THEMES.map((theme, index) => <motion.article className="theme-card" key={theme.name} initial={{ opacity: 0, y: 18 }} whileInView={{ opacity: 1, y: 0 }} viewport={{ once: true, amount: 0.12 }} transition={{ duration: 0.42, delay: index * 0.055, ease: EASE_OUT_EXPO }} onMouseMove={applyCardTilt} onMouseLeave={resetCardTilt}><span className="theme-icon">{theme.icon}</span><h3>{theme.name}</h3><p>{theme.text}</p></motion.article>)}</div>
    </motion.section>

    <motion.section className="simple-cta" initial={{ opacity: 0, y: 20 }} whileInView={{ opacity: 1, y: 0 }} viewport={{ once: true, amount: 0.25 }} transition={{ duration: 0.5, ease: EASE_OUT_EXPO }}><div><span>READY TO REGISTER?</span><h2>SUBMIT YOUR<br /><em>IDEA.</em></h2></div><Link href="/register" className="button button-light">REGISTER NOW <ArrowRight size={17} /></Link></motion.section>

    <motion.section id="contact" className="contact section-shell organizer-section" initial={{ opacity: 0, y: 20 }} whileInView={{ opacity: 1, y: 0 }} viewport={{ once: true, amount: 0.2 }} transition={{ duration: 0.5, ease: EASE_OUT_EXPO }}><div><SectionLabel number="02">ORGANIZING TEAM</SectionLabel><h2 className="section-title-uppercase">TALK DIRECTLY<br />TO THE TEAM.</h2></div><div className="contact-card"><div className="contact-avatar">VC</div><div><h3>Vyshnavi Chakravartula</h3><p>Strategy, Operations &amp; Community Development</p><a href="mailto:vyshnavichakravartula10@gmail.com"><Mail size={15} /> vyshnavichakravartula10@gmail.com</a><a href="tel:+919502239185"><Phone size={15} /> +91 95022 39185</a></div></div></motion.section>
  </main><SiteFooter /></MotionConfig>;
}

type RestoredDraft = {
  registrationId: string;
  registrationStatus: string;
  paymentStatus: string;
  data: {
    registrationType?: "individual" | "team";
    teamSize?: number;
    teamName?: string;
    participants?: Array<Partial<Participant>>;
    ideaTitle?: string;
    ideaDescription?: string;
    ideaTheme?: string;
  };
};

export function RegistrationPage() {
  const [teamSize, setTeamSize] = useState(0), [teamName, setTeamName] = useState(""), [participants, setParticipants] = useState<Participant[]>([emptyParticipant()]);
  const [ideaTitle, setIdeaTitle] = useState(""), [ideaDescription, setIdeaDescription] = useState(""), [ideaTheme, setIdeaTheme] = useState(""), [confirmed, setConfirmed] = useState(false);
  const [step, setStep] = useState<"details" | "review" | "pending">("details"), [error, setError] = useState("");
  const [submitState, setSubmitState] = useState<{ pending: boolean; data?: { registrationId: string } }>({ pending: false });
  const [transactionReference, setTransactionReference] = useState(""), [confirmationSubmitted, setConfirmationSubmitted] = useState(false), [confirmationLoading, setConfirmationLoading] = useState(false);
  const [paymentQr, setPaymentQr] = useState("");
  const [googleUser, setGoogleUser] = useState<FirebaseUser | null>(null);
  const [authLoading, setAuthLoading] = useState(false);
  const [draftStatus, setDraftStatus] = useState<"" | "loading" | "saved" | "saving" | "restored">("");
  const [draftReady, setDraftReady] = useState(false);
  const firebaseEnabled = isFirebaseConfigured();
  const kind = teamSize === 1 ? "individual" : "team";

  useEffect(() => {
    if (!firebaseEnabled) return;
    completeGoogleRedirect().catch(() => {});
    return subscribeAuthState(user => {
      setGoogleUser(user);
      if (!user) {
        setDraftReady(false);
        setDraftStatus("");
      }
    });
  }, [firebaseEnabled]);

  useEffect(() => {
    if (!googleUser) return;
    let cancelled = false;
    setDraftStatus("loading");
    setDraftReady(false);
    (async () => {
      try {
        const token = await googleUser.getIdToken();
        const res = await requestJson<{ draft: RestoredDraft | null }>("GET", "/api/registration/draft", undefined, "Could not load saved draft.", token);
        if (cancelled) return;
        const draft = res.draft;
        if (draft) {
          const d = draft.data;
          const restoredSize = d.teamSize ?? (d.registrationType === "team" ? Math.max(d.participants?.length ?? 2, 2) : 1);
          setTeamSize(restoredSize);
          setTeamName(d.teamName ?? "");
          const restoredParticipants = Array.from({ length: restoredSize }, (_, idx) => {
            const p = d.participants?.[idx];
            return {
              fullName: p?.fullName ?? "",
              phone: p?.phone ?? "",
              email: p?.email ?? "",
              emergencyContact: p?.emergencyContact ?? "",
              whatsappConsent: Boolean(p?.whatsappConsent),
            };
          });
          setParticipants(restoredParticipants);
          setIdeaTitle(d.ideaTitle ?? "");
          setIdeaDescription(d.ideaDescription ?? "");
          setIdeaTheme(d.ideaTheme ?? "");
          setDraftStatus("restored");
          if (draft.registrationStatus === "pending_payment" && draft.paymentStatus === "pending") {
            setSubmitState({ pending: false, data: { registrationId: draft.registrationId } });
            setStep("pending");
          }
        } else {
          setDraftStatus("");
        }
      } catch (err) {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : "Could not restore draft.");
          setDraftStatus("");
        }
      } finally {
        if (!cancelled) setDraftReady(true);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [googleUser]);

  useEffect(() => {
    if (!googleUser || !draftReady || step !== "details" || teamSize === 0) return;
    const timer = window.setTimeout(async () => {
      try {
        setDraftStatus("saving");
        const token = await getCurrentIdToken();
        await requestJson(
          "PUT",
          "/api/registration/draft",
          {
            registrationType: teamSize === 1 ? "individual" : "team",
            teamSize,
            teamName: teamSize > 1 ? teamName : "",
            participants,
            ideaTitle,
            ideaDescription,
            ideaTheme,
          },
          "Could not save draft.",
          token
        );
        setDraftStatus("saved");
      } catch (err) {
        setDraftStatus("");
        if (err instanceof Error && err.message.toLowerCase().includes("team name")) {
          setError(err.message);
        }
      }
    }, 900);
    return () => window.clearTimeout(timer);
  }, [googleUser, draftReady, step, teamSize, teamName, participants, ideaTitle, ideaDescription, ideaTheme]);

  const handleGoogleSignIn = async () => {
    setError("");
    setAuthLoading(true);
    try {
      await signInWithGoogle();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Google sign-in could not be completed.");
    } finally {
      setAuthLoading(false);
    }
  };

  useEffect(() => {
    if (step !== "pending" || !submitState.data?.registrationId) return;
    QRCode.toDataURL(buildPaymentUpiIntent(submitState.data.registrationId), { width: 300, margin: 2, errorCorrectionLevel: "M" })
      .then(setPaymentQr)
      .catch(() => setPaymentQr(""));
  }, [step, submitState.data?.registrationId]);

  const updateSize = (size: number) => { setTeamSize(size); setParticipants(prev => Array.from({ length: size }, (_, index) => prev[index] || emptyParticipant())); if (size === 1) setTeamName(""); };
  const updateParticipant = (index: number, key: keyof Participant, value: string | boolean) => setParticipants(prev => prev.map((participant, current) => current === index ? { ...participant, [key]: (key === "phone" || key === "emergencyContact") && typeof value === "string" ? normalizeIndianPhone(value) : value } : participant));
  const review = async (event: FormEvent) => { event.preventDefault(); setError(""); if (teamSize === 0) return setError("Choose Individual or a team size to continue."); if (kind === "team" && !teamName.trim()) return setError("Add a Team Name before continuing."); if (participants.some(p => !p.fullName.trim() || !p.phone.trim() || !p.email.trim() || !p.emergencyContact.trim())) return setError("Complete every participant field before continuing."); if (participants.some(p => p.fullName.trim().length < 2)) return setError("Enter a valid full name for every participant."); if (participants.some(p => !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(p.email.trim()))) return setError("Enter a valid email address for every participant."); if (participants.some(p => !isIndianPhone(p.phone) || !isIndianPhone(p.emergencyContact))) return setError("Enter a valid Indian mobile number and emergency contact for every participant."); if (!ideaTheme) return setError("Select a Theme."); if (wordCount(ideaTitle) > 50 || wordCount(ideaDescription) > 250) return setError("Stay within 50 words for the title and 250 words for the description."); if (!ideaTitle.trim() || !ideaDescription.trim()) return setError("Enter an idea title and description."); if (googleUser) { try { setDraftStatus("saving"); const token = await getCurrentIdToken(); await requestJson("PUT", "/api/registration/draft", { registrationType: kind, teamSize, teamName: teamSize > 1 ? teamName : "", participants, ideaTitle, ideaDescription, ideaTheme }, "Could not save draft.", token); setDraftStatus("saved"); } catch (err) { setDraftStatus(""); setError(err instanceof Error ? err.message : "Could not save draft."); return; } } setStep("review"); window.scrollTo({ top: 0, behavior: "smooth" }); };
  const submit = async () => { if (submitState.pending) return; setError(""); setSubmitState({ pending: true }); try { const token = googleUser ? await getCurrentIdToken() : null; const payload = await postJson<{ registrationId: string }>("/api/register", { registrationType: kind, teamSize, teamName: teamName || undefined, participants, ideaTitle, ideaDescription, ideaTheme, informationConfirmed: true }, "Registration could not be saved. Please try again.", token); setSubmitState({ pending: false, data: payload }); setStep("pending"); window.scrollTo({ top: 0, behavior: "smooth" }); } catch (submitError) { setSubmitState({ pending: false }); setError(submitError instanceof Error ? submitError.message : "Registration could not be saved. Please try again."); } };
  const copyUpi = () => navigator.clipboard?.writeText(PAYMENT_UPI_ID);
  const submitTransactionReference = async (event: FormEvent) => { event.preventDefault(); if (confirmationSubmitted || confirmationLoading) return; setError(""); setConfirmationLoading(true); try { const token = googleUser ? await getCurrentIdToken() : null; await postJson("/api/payment/submit-reference", { registrationId: submitState.data?.registrationId, transactionReference }, "Transaction ID could not be submitted.", token); setConfirmationSubmitted(true); } catch (submitError) { setError(submitError instanceof Error ? submitError.message : "Transaction ID could not be submitted."); } finally { setConfirmationLoading(false); } };

  if (step === "pending") return <><Nav /><main className="status-page"><div className="status-icon"><CheckCircle2 size={28} /></div><Pill>PAYMENT STATUS: AWAITING CONFIRMATION</Pill><h1>REGISTRATION<br /><em>RECEIVED.</em></h1><p>Your registration <strong>{submitState.data?.registrationId}</strong> is saved. Complete the exact ₹150 payment below. Your payment will be checked by our team, and your registration confirmation will follow verification.</p><div className="pending-card"><div><span className="status-kicker">PAYMENT REQUIRED</span><h3>Pay exactly ₹150</h3><p>This registration QR is set to ₹150. Scan it with your UPI app and confirm the amount and payee before paying.</p></div>{paymentQr ? <img className="payment-qr" src={paymentQr} alt="UPI QR code prefilled with a payment amount of 150 rupees" /> : <div className="payment-qr qr-loading">Preparing your ₹150 payment QR…</div>}<details className="official-qr-fallback"><summary>Use the official PhonePe QR</summary><img className="payment-qr" src="/qr-code.jpeg" alt="Official PhonePe merchant QR for Ashraf Unnisa" /><small>Enter ₹150 in your UPI app. This static QR does not send automatic payment updates, so submit your transaction ID below.</small></details><div className="upi-row"><span>aunisa@axl</span><button className="icon-button" onClick={copyUpi} aria-label="Copy UPI ID"><Copy size={17} /></button></div><small>PAYEE: ASHRAF UNNISA · AMOUNT: ₹150 EXACT</small><div className="waiting-state"><span className="waiting-dot" /> WAITING FOR PAYMENT CONFIRMATION</div><form className="transaction-form" onSubmit={submitTransactionReference}><label>Transaction ID / UTR<input value={transactionReference} onChange={e => setTransactionReference(e.target.value)} placeholder="Enter the ID shown in your payment app" required minLength={8} maxLength={160} disabled={confirmationSubmitted} /></label>{error && <div className="form-error" role="alert">{error}</div>}<button className="button button-primary" type="submit" disabled={confirmationLoading || confirmationSubmitted}>{confirmationSubmitted ? "TRANSACTION ID SUBMITTED" : confirmationLoading ? "SUBMITTING…" : "SUBMIT TRANSACTION ID"} <ArrowRight size={16} /></button></form><p className="whatsapp-pending">After submission, the team will verify the payment. Your confirmation email will be sent to the registered email after verification.</p></div>{confirmationSubmitted && <div className="confirmation-modal" role="dialog" aria-modal="true"><div className="confirmation-modal-card"><div className="status-icon"><Check size={25} /></div><h2>Payment Confirmation is in Progress...</h2><p>We’ve received your transaction ID. The organizing team is verifying your payment. Your confirmation email will be sent to your registered email address.</p><a className="button button-primary" href={WHATSAPP_URL} target="_blank" rel="noreferrer">JOIN WHATSAPP COMMUNITY <ArrowRight size={16} /></a><button className="text-button" onClick={() => setConfirmationSubmitted(false)}>CLOSE</button></div></div>}<Link href="/" className="text-link">Return to event page <ArrowRight size={16} /></Link></main><SiteFooter /></>;

  return <><Nav /><main className="register-page"><div className="register-intro"><Link href="/" className="back-link">← BACK TO EVENT</Link><SectionLabel number="">FOUNDERBRIDGE IDEATHON</SectionLabel><h1>REGISTER<br /><em>NOW.</em></h1><p className="leader-instruction">Only the Team Leader Should Complete This Form for the Entire Team. One Registration Costs ₹150.</p><div className="registration-deadline-note"><Clock3 size={16} /><span>Registration closes <strong>10 December 2026 at 12:00 PM IST</strong>.</span></div><div className="register-fee"><span>ENTRY FEE</span><strong>₹150</strong><small>REGARDLESS OF TEAM SIZE</small></div></div><div className="form-wrap">{firebaseEnabled && <div className="google-auth-bar">{googleUser ? <><div><strong>Signed in as {googleUser.email || googleUser.displayName || "Google account"}</strong><span>{draftStatus === "loading" ? "Checking saved draft…" : draftStatus === "restored" ? "Saved draft restored." : draftStatus === "saving" ? "Saving draft…" : draftStatus === "saved" ? "Draft saved." : "Your progress auto-saves to this account."}</span></div><button type="button" className="text-button" onClick={() => signOutGoogle()}>Switch account</button></> : <><div><strong>Save &amp; resume your registration</strong><span>Sign in with Google to auto-save your progress and resume later.</span></div><button type="button" className="google-auth-button" onClick={handleGoogleSignIn} disabled={authLoading}>{authLoading ? "Connecting…" : "Continue with Google"}</button></>}</div>}<div className="form-progress"><span className={step === "details" ? "active" : "done"}>1 <i>Details</i></span><div /><span className={step === "review" ? "active" : ""}>2 <i>Review</i></span></div>{step === "details" ? <form onSubmit={review} className="registration-form"><fieldset><legend>01 / REGISTRATION TYPE</legend><div className="choice-grid">{[1, 2, 3, 4].map(size => <button type="button" key={size} className={teamSize === size ? "choice-card selected" : "choice-card"} onClick={() => updateSize(size)}><span>{size === 1 ? "Individual" : `Team · ${size}`}</span><small>{size === 1 ? "Just Me" : `${size} Participants`}</small><span className="choice-people" aria-hidden="true">{Array.from({ length: size }, (_, i) => <PersonSilhouette key={i} index={i} />)}</span>{teamSize === size && <Check className="choice-check" size={16} />}</button>)}</div>{teamSize > 1 && <label>Team Name<input value={teamName} onChange={e => setTeamName(e.target.value)} placeholder="e.g. The North Star" maxLength={160} /></label>}</fieldset><fieldset><legend>02 / PARTICIPANTS</legend><p className="fieldset-note">The first participant is automatically marked as the Team Leader.</p><div className="participant-stack">{participants.map((participant, index) => <div className="participant-card" key={index}><div className="participant-heading"><h3>{index === 0 ? "Team Leader" : "Team Member"}</h3>{index === 0 && <Pill>LEADER</Pill>}</div><div className="input-grid"><label>Full Name<input value={participant.fullName} onChange={e => updateParticipant(index, "fullName", e.target.value)} placeholder="Your full name" required /></label><label>Mobile Number<input type="tel" value={participant.phone} onChange={e => updateParticipant(index, "phone", e.target.value)} placeholder="+91 98765 43210" inputMode="tel" pattern="(?:\+91|91)?[6-9][0-9]{9}" maxLength={13} autoComplete="tel" required /></label><label>Email Address<input value={participant.email} onChange={e => updateParticipant(index, "email", e.target.value)} placeholder="you@example.com" type="email" autoComplete="email" required /></label><label>Emergency Contact<input type="tel" value={participant.emergencyContact} onChange={e => updateParticipant(index, "emergencyContact", e.target.value)} placeholder="+91 98765 43210" inputMode="tel" pattern="(?:\+91|91)?[6-9][0-9]{9}" maxLength={13} autoComplete="tel" required /></label></div><label className="consent"><input type="checkbox" checked={participant.whatsappConsent} onChange={e => updateParticipant(index, "whatsappConsent", e.target.checked)} /><span>I consent to receive FounderBridge updates on WhatsApp.</span></label></div>)}</div></fieldset><fieldset><legend>03 / YOUR IDEA</legend><label>Select a Theme<select value={ideaTheme} onChange={e => setIdeaTheme(e.target.value)} required><option value="">Select a Theme</option>{THEMES.map(t => <option key={t.name} value={t.name}>{t.name}</option>)}</select></label><label>Idea or Project Title<input value={ideaTitle} onChange={e => setIdeaTitle(e.target.value)} maxLength={500} required /><small>{wordCount(ideaTitle)} / 50 words</small></label><label>Brief Description<textarea value={ideaDescription} onChange={e => setIdeaDescription(e.target.value)} rows={6} maxLength={2500} required /><small>{wordCount(ideaDescription)} / 250 words</small></label></fieldset>{error && <div className="form-error">{error}</div>}<button className="button button-primary submit-button" type="submit">REVIEW REGISTRATION <ArrowRight size={17} /></button></form> : <Review participants={participants} kind={kind} teamName={teamName} teamSize={teamSize} ideaTitle={ideaTitle} ideaDescription={ideaDescription} ideaTheme={ideaTheme} confirmed={confirmed} setConfirmed={setConfirmed} error={error} submit={submit} loading={submitState.pending} onEdit={() => setStep("details")} />}</div></main><SiteFooter /></>;
}

function Review({ participants, kind, teamName, teamSize, ideaTitle, ideaDescription, ideaTheme, confirmed, setConfirmed, error, submit, loading, onEdit }: { participants: Participant[]; kind: "individual" | "team"; teamName: string; teamSize: number; ideaTitle: string; ideaDescription: string; ideaTheme: string; confirmed: boolean; setConfirmed: (v: boolean) => void; error: string; submit: () => void; loading: boolean; onEdit: () => void }) {
  return <div className="review-card"><div className="review-head"><div><span className="status-kicker">FINAL CHECK</span><h2>CONFIRM<br /><em>DETAILS.</em></h2></div><button className="text-button" onClick={onEdit}>EDIT DETAILS</button></div><div className="review-summary"><div><span>REGISTRATION</span><strong>{kind === "individual" ? "Individual" : `Team of ${teamSize}`}</strong></div>{teamName && <div><span>TEAM NAME</span><strong>{teamName}</strong></div>}<div><span>ENTRY FEE</span><strong>₹150</strong></div></div><div className="review-section"><span className="status-kicker">PARTICIPANTS</span>{participants.map((p, index) => <div className="review-person" key={index}><b>{p.fullName || "Unnamed Participant"}</b><span>{index === 0 ? "Team Leader" : "Team Member"} · {p.email || "No email"}</span></div>)}</div><div className="review-section"><span className="status-kicker">IDEA / PROJECT · {ideaTheme}</span><h3>{ideaTitle}</h3><p>{ideaDescription}</p></div><label className="consent review-consent"><input type="checkbox" checked={confirmed} onChange={e => setConfirmed(e.target.checked)} /><span>I CONFIRM THAT THE INFORMATION ABOVE IS ACCURATE AND I AM AUTHORIZED TO SUBMIT IT.</span></label>{error && <div className="form-error">{error}</div>}<button className="button button-primary submit-button" disabled={!confirmed || loading} onClick={submit}>{loading ? "SUBMITTING…" : "CONFIRM & CONTINUE TO PAYMENT"} <ArrowRight size={17} /></button><p className="privacy-note"><ShieldCheck size={15} /> Your information is used for event registration and confirmation only.</p></div>;
}

