import { Toaster } from "@/components/ui/sonner";
import { TooltipProvider } from "@/components/ui/tooltip";
import NotFound from "@/pages/NotFound";
import { Route, Switch } from "wouter";
import { trpc } from "@/lib/trpc";
import ErrorBoundary from "./components/ErrorBoundary";
import { HangingBulb } from "./components/HangingBulb";
import { ThemeProvider } from "./contexts/ThemeContext";
import Home, { RegistrationPage } from "./pages/Home";
import { CustomerCarePage, FAQPage } from "./pages/InfoPages";

function AdminPage() {
  const { data, isLoading, error } = trpc.admin.summary.useQuery();
  return <main className="admin-gate"><span className="status-kicker">FounderBridge / private</span><h1>Organizer<br /><em>dashboard.</em></h1><p>This protected workspace is reserved for authorized technical, PMO, and finance users. Participant data is available only after authentication and role checks.</p>{error ? <a className="button button-primary" href="/api/oauth/login">Sign in to continue</a> : <div className="admin-metrics">{[["Registrations", data?.totalRegistrations ?? (isLoading ? "…" : 0)], ["Verified payments", data?.verifiedPayments ?? (isLoading ? "…" : 0)], ["Pending payments", data?.pendingPayments ?? (isLoading ? "…" : 0)], ["Failed payments", data?.failedPayments ?? (isLoading ? "…" : 0)]].map(([label, value]) => <div className="admin-metric" key={label}><span>{label}</span><strong>{value}</strong></div>)}</div>}</main>;
}

function Router() {
  return <Switch><Route path="/" component={Home} /><Route path="/register" component={RegistrationPage} /><Route path="/faq" component={FAQPage} /><Route path="/customer-care" component={CustomerCarePage} /><Route path="/admin" component={AdminPage} /><Route path="/404" component={NotFound} /><Route component={NotFound} /></Switch>;
}

export default function App() {
  return <ErrorBoundary><ThemeProvider defaultTheme="light" switchable><TooltipProvider><Toaster /><HangingBulb /><Router /></TooltipProvider></ThemeProvider></ErrorBoundary>;
}
