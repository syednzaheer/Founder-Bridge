import { Link } from "wouter";
import { ArrowLeft, Mail, Phone } from "lucide-react";
import { SiteFooter } from "@/components/SiteFooter";

const themes = [
  ["HealthTech & MedTech", "Digital healthcare, medical innovation, health monitoring, diagnostics, and accessibility."],
  ["AI, Machine Learning & Automation", "Artificial intelligence, machine learning, intelligent systems, workflow automation, and predictive solutions."],
  ["Cybersecurity & Digital Trust", "Data privacy, secure systems, fraud prevention, identity protection, and digital safety."],
  ["FinTech & Financial Innovation", "Digital payments, financial inclusion, accounting automation, fraud detection, and financial services."],
  ["EdTech & Future of Learning", "Personalised learning, accessible education, skill development, and innovative learning tools."],
  ["Open Innovation", "Original ideas beyond the other themes, including sustainability, agriculture, smart cities, and emerging fields."],
];

export function CustomerCarePage() {
  const team = [
    { name: "Syed Zaheer", email: "syednzaheer15@gmail.com", phone: "7396567244", avatar: "/avatar-syed.jpg" },
    { name: "Jahangir Ali", email: "zahid.editz6@gmail.com", phone: "8639446180", avatar: "/avatar-jahangir.jpg" },
  ];
  return <><main className="info-page care-page"><Link href="/" className="back-link"><ArrowLeft size={15}/> BACK TO EVENT</Link><span className="eyebrow">WE’RE HERE TO HELP</span><h1>CUSTOMER<br/><em>CARE.</em></h1><p>Questions about registration, payment, or your submission? Contact the support team.</p><div className="care-grid">{team.map(({ name, email, phone, avatar }) => <article className="care-card" key={email}><span className="care-mark care-bitmoji"><img src={avatar} alt={name} /></span><h2>{name}</h2><a href={`mailto:${email}`}><Mail size={17}/>{email}</a><a href={`tel:${phone}`}><Phone size={17}/>{phone}</a></article>)}</div></main><SiteFooter /></>;
}

const faqs = [
 ["What is FounderBridge Ideathon?", "An online ideathon where individuals and teams submit an idea or project for consideration."],
 ["When and where is the event?", "10 December 2026, 4:00 PM–7:00 PM IST. The event is online."],
 ["Can I register alone or as a team?", "Both individual and team registrations are available. A Team Leader submits one registration for the team."],
 ["What is the maximum team size?", "Four participants, including the Team Leader."],
 ["What is the registration fee?", "₹150 per registration, whether individual or team. It is not charged per participant."],
 ["How do I pay?", "Pay ₹150 manually by UPI to aunisa@axl, payee ASHRAF UNNISA, or scan the supplied QR. Enter the payment reference/UTR when asked."],
 ["What is a UTR?", "A UTR or transaction reference is the identifier shown by your UPI app for a payment. Enter it exactly as shown."],
 ["When is my payment confirmed?", "The finance team manually checks the UTR against the payment record. Submitting a UTR does not itself confirm payment; the status remains pending verification until reviewed."],
 ["What are the six themes?", "HealthTech & MedTech; AI, Machine Learning & Automation; Cybersecurity & Digital Trust; FinTech & Financial Innovation; EdTech & Future of Learning; and Open Innovation."],
 ["What does Open Innovation mean?", "Original ideas beyond the other themes, including sustainability, agriculture, smart cities, and other emerging fields."],
 ["Are there idea length limits?", "The Idea or Project Title can be up to 50 words and the Brief Description up to 250 words."],
 ["Do participants receive certificates?", "Every participant receives a certificate. The Winner, First Runner-up, and Second Runner-up receive additional special certificates."],
 ["When does registration close?", "10 December 2026 at 12:00 PM IST."],
 ["When will online meeting details be shared?", "The organizing team will share online meeting details later."],
 ["How can I get registration support?", "Contact Syed Zaheer at syednzaheer15@gmail.com or 7396567244, or Jahangir Ali at zahid.editz6@gmail.com or 8639446180."],
];
export function FAQPage() { return <><main className="info-page faq-page"><Link href="/" className="back-link"><ArrowLeft size={15}/> BACK TO EVENT</Link><span className="eyebrow">FOUNDERBRIDGE IDEATHON</span><h1>FREQUENTLY<br/><em>ASKED.</em></h1><p>Event, registration, ideas, and payment information.</p><div className="faq-list">{faqs.map(([q,a])=><details key={q}><summary>{q}</summary><p>{a}</p></details>)}</div><Link className="button button-primary" href="/customer-care">CONTACT CUSTOMER CARE</Link></main><SiteFooter /></>; }
