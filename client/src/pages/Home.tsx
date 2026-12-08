import { ArrowRight, Award, CalendarDays, Clock3, Compass, Globe2, Handshake, Mail, Menu, Phone, X } from "lucide-react";
import { motion, MotionConfig } from "framer-motion";
import { useState } from "react";
import { Link } from "wouter";
import { SiteFooter } from "@/components/SiteFooter";

const GOOGLE_FORM_URL =
  "https://docs.google.com/forms/d/e/1FAIpQLSdfh2wLL4SV3R2j75IaH0aMjijl9hadrpQ47w8oEtaD5nmUqA/viewform?usp=sharing&ouid=111440337982387661822";

const THEMES = [
  { name: "HealthTech & MedTech", text: "Digital healthcare, medical innovation, monitoring, diagnostics, and accessibility.", icon: "✚" },
  { name: "AI, Machine Learning & Automation", text: "Artificial intelligence, intelligent systems, workflow automation, and predictive solutions.", icon: "⌘" },
  { name: "Cybersecurity & Digital Trust", text: "Data privacy, secure systems, fraud prevention, identity protection, and digital safety.", icon: "◇" },
  { name: "FinTech & Financial Innovation", text: "Digital payments, financial inclusion, accounting automation, and financial services.", icon: "₹" },
  { name: "EdTech & Future of Learning", text: "Personalised learning, accessible education, skill development, and innovative learning tools.", icon: "▤" },
  { name: "Open Innovation", text: "Original ideas in sustainability, agriculture, smart cities, and other emerging fields.", icon: "✳" },
] as const;

function BrandMark() { return <Link href="/" className="brand-lockup" aria-label="FounderBridge home"><img src="/founderbridge-logo.jpeg" alt="FounderBridge" /></Link>; }
function Nav() {
  const [open, setOpen] = useState(false);
  return <header className="site-nav"><div className="nav-inner"><BrandMark /><nav className={open ? "nav-links is-open" : "nav-links"}><a href="/#event" onClick={() => setOpen(false)}>Event Details</a><a href="/#contact" onClick={() => setOpen(false)}>Organizing Team</a><a className="nav-cta" href={GOOGLE_FORM_URL} target="_blank" rel="noopener noreferrer" onClick={() => setOpen(false)}>REGISTER NOW <ArrowRight size={16} /></a></nav><button className="menu-button" onClick={() => setOpen(!open)} aria-label="Toggle menu">{open ? <X size={22} /> : <Menu size={22} />}</button></div></header>;
}
function SectionLabel({ number, children }: { number: string; children: string }) { return <div className="section-label"><span>{number}</span>{children}</div>; }
function Pill({ children }: { children: React.ReactNode }) { return <span className="pill">{children}</span>; }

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
        <div className="eyebrow">FOUNDERBRIDGE PRESENTS</div><h1>FOUNDERBRIDGE<br />IDEATHON</h1><p className="hero-lede">An online ideathon for individuals and teams ready to submit a clear project idea.</p><a href={GOOGLE_FORM_URL} target="_blank" rel="noopener noreferrer" className="button button-primary hero-register">REGISTER NOW <ArrowRight size={19} /></a><div className="hero-meta"><Pill><Clock3 size={14} /> REGISTRATION CLOSES 13 DECEMBER · 12 PM IST</Pill><Pill><span className="rupee">₹</span> ₹150 ENTRY FEE</Pill></div>
      </motion.div>
      <motion.div className="hero-facts" initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.65, delay: 0.1, ease: EASE_OUT_EXPO }}>
        <div className="logo-display"><img src="/founderbridge-logo.jpeg" alt="Official FounderBridge logo" /></div><div className="fact-list"><div><CalendarDays size={20} /><span>13 DECEMBER 2026<small>SUNDAY</small></span></div><div><Clock3 size={20} /><span>4:00 PM - 7:00 PM<small>IST</small></span></div><div><Globe2 size={20} /><span>ONLINE EVENT<small>JOIN FROM ANYWHERE</small></span></div><div><span className="fact-rupee">₹150</span><span>REGISTRATION FEE<small>INDIVIDUAL OR TEAM OF UP TO 4</small></span></div></div>
      </motion.div>
    </section>

    <motion.section id="event" className="essential-section section-shell" initial={{ opacity: 0, y: 22 }} whileInView={{ opacity: 1, y: 0 }} viewport={{ once: true, amount: 0.15 }} transition={{ duration: 0.55, ease: EASE_OUT_EXPO }}>
      <div className="essential-heading"><div><SectionLabel number="01">EVENT DETAILS</SectionLabel><h2 className="section-title-uppercase">EVERYTHING<br />YOU NEED.</h2></div><div className="deadline-card"><span>REGISTRATION DEADLINE</span><strong>13 DECEMBER · 12:00 PM IST</strong><small>Register alone or as a team of up to four — ₹150 total per registration, not per participant.</small></div></div>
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

    <motion.section className="simple-cta" initial={{ opacity: 0, y: 20 }} whileInView={{ opacity: 1, y: 0 }} viewport={{ once: true, amount: 0.25 }} transition={{ duration: 0.5, ease: EASE_OUT_EXPO }}><div><span>READY TO REGISTER?</span><h2>SUBMIT YOUR<br /><em>IDEA.</em></h2></div><a href={GOOGLE_FORM_URL} target="_blank" rel="noopener noreferrer" className="button button-light">REGISTER NOW <ArrowRight size={17} /></a></motion.section>

    <motion.section id="contact" className="contact section-shell organizer-section" initial={{ opacity: 0, y: 20 }} whileInView={{ opacity: 1, y: 0 }} viewport={{ once: true, amount: 0.2 }} transition={{ duration: 0.5, ease: EASE_OUT_EXPO }}><div><SectionLabel number="02">ORGANIZING TEAM</SectionLabel><h2 className="section-title-uppercase">TALK DIRECTLY<br />TO THE TEAM.</h2></div><div className="contact-card"><div className="contact-avatar">VC</div><div><h3>Vyshnavi Chakravartula</h3><p>Strategy, Operations &amp; Community Development</p><a href="mailto:vyshnavichakravartula10@gmail.com"><Mail size={15} /> vyshnavichakravartula10@gmail.com</a><a href="tel:+919502239185"><Phone size={15} /> +91 95022 39185</a></div></div></motion.section>
  </main><SiteFooter /></MotionConfig>;
}
