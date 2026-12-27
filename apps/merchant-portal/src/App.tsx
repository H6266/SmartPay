import { useQuery } from "@tanstack/react-query";
import {
  Activity,
  ArrowUpRight,
  BarChart3,
  BookOpenText,
  Building2,
  CreditCard,
  FileSpreadsheet,
  Fingerprint,
  Globe2,
  Headphones,
  KeyRound,
  PlugZap,
  Repeat,
  Route as RouteIcon,
  ShieldAlert,
  ShieldCheck,
  Users,
  Webhook,
} from "lucide-react";
import { lazy, Suspense, useEffect, type ReactNode } from "react";
import { Link, Navigate, Route, Routes, useLocation, useNavigate } from "react-router-dom";
import { ApiError, portalApi, setActiveMerchantId, type ApiScope } from "./api";
import { SessionContext, usePortalSession } from "./session-context";
import { formatMinorUnits } from "./format";
import AppLayout from "./components/layout/AppLayout";
import LoginPage from "./features/auth/LoginPage";
import SignupPage from "./features/auth/SignupPage";
import OtpVerifyPage from "./features/auth/OtpVerifyPage";
import EmailVerifyPage from "./features/auth/EmailVerifyPage";
import ForgotPasswordPage from "./features/auth/ForgotPasswordPage";
import ResetPasswordPage from "./features/auth/ResetPasswordPage";
import OnboardingPage from "./features/auth/OnboardingPage";
import MfaChallengePage from "./features/auth/MfaChallengePage";
import "./features/auth/auth.css";
import DemoPortal from "./DemoPortal";
import AdminDemoPortal from "./AdminDemoPortal";
import PlatformAdminConsole from "./PlatformAdminConsole";
import DeveloperPortal from "./DeveloperPortal";
import CheckoutExperience from "./CheckoutExperience";
import BusinessCapabilityPage from "./features/capabilities/BusinessCapabilityPage";
import AccountsPage from "./features/accounts/AccountsPage";
import { Card, CardHeader } from "./components/ui/Card";
import { PageHeader } from "./components/ui/PageHeader";
import { StatusBadge } from "./components/ui/StatusBadge";
import { SmartPayLogo } from "./components/ui/SmartPayLogo";
import { WalletBalanceProvider } from "./components/wallet/WalletBalanceContext";
import FrontPage from "./features/marketing/FrontPage";

const ApiKeysPage = lazy(() => import("./features/api-keys/ApiKeysPage"));
const RefundsPage = lazy(() => import("./features/refunds/RefundsPage"));
const SettlementsPage = lazy(() => import("./features/settlements/SettlementsPage"));
const RefundSettingsPage = lazy(() => import("./features/settings/RefundSettingsPage"));
const SecurityActivityPage = lazy(() => import("./features/settings/SecurityActivityPage"));
const TransfersPage = lazy(() => import("./features/transfers/TransfersPage"));
const DisputesPage = lazy(() => import("./features/disputes/DisputesPage"));
const ReconciliationPage = lazy(() => import("./features/reconciliation/ReconciliationPage"));
const TransactionDetailsPage = lazy(() => import("./features/transactions/TransactionDetailsPage"));
const TransactionsPage = lazy(() => import("./features/transactions/TransactionsPage"));
const WebhooksPage = lazy(() => import("./features/webhooks/WebhooksPage"));
const AcceptPaymentsPage = lazy(() => import("./features/payments/AcceptPaymentsPage"));
const CustomersPage = lazy(() => import("./features/billing/CustomersPage"));
const InvoicesPage = lazy(() => import("./features/billing/InvoicesPage"));
const RiskEnginePage = lazy(() => import("./features/risk/RiskEnginePage"));
const TeamAndApprovalsPage = lazy(() => import("./features/team/TeamAndApprovalsPage"));
const WalletsPage = lazy(() => import("./features/wallets/WalletsPage"));
const RechargeWalletPage = lazy(() => import("./features/wallets/RechargeWalletPage"));
const TransferHubPage = lazy(() => import("./features/wallets/TransferHubPage"));
const BeneficiariesPage = lazy(() => import("./features/wallets/BeneficiariesPage"));

function FeatureLoading() {
  return (
    <div className="era-state" role="status" aria-live="polite">
      <span className="era-loading-spinner" aria-hidden="true" />
      <strong>Loading SmartPay workspace</strong>
    </div>
  );
}

function App() {
  const location = useLocation();
  const isAdminPath = location.pathname === "/admin" || location.pathname.startsWith("/admin/");
  const isDemoPath = location.pathname === "/demo" || location.pathname.startsWith("/demo/");
  const isAdminDemoPath =
    location.pathname === "/admin-demo" || location.pathname.startsWith("/admin-demo/");
  const isDeveloperPath =
    location.pathname === "/developers" || location.pathname.startsWith("/developers/");
  const isCheckoutPath =
    location.pathname === "/checkout" ||
    location.pathname.startsWith("/checkout/") ||
    location.pathname.startsWith("/pay/");

  const sessionQuery = useQuery({
    queryKey: ["portal-session"],
    queryFn: portalApi.getSession,
    retry: false,
    enabled: !isDemoPath && !isAdminPath && !isAdminDemoPath && !isCheckoutPath,
  });

  useEffect(() => {
    if (sessionQuery.data?.selectedMerchantId) {
      setActiveMerchantId(sessionQuery.data.selectedMerchantId);
    }
  }, [sessionQuery.data?.selectedMerchantId]);

  const navigate = useNavigate();

  if (isCheckoutPath) return <CheckoutExperience />;
  if (isAdminPath) return <PlatformAdminConsole />;
  if (isAdminDemoPath) return <AdminDemoPortal />;
  if (isDemoPath) return <DemoPortal />;

  if (sessionQuery.isPending) {
    return (
      <main className="loading-screen" aria-label="Loading SmartPay">
        <SmartPayLogo size="lg" variant="light" />
        <span className="loading-indicator" />
      </main>
    );
  }

  if (sessionQuery.data?.onboardingRequired) {
    return (
      <SessionContext.Provider value={sessionQuery.data}>
        <Routes>
          <Route path="/onboarding" element={<OnboardingPage />} />
          <Route path="*" element={<Navigate to="/onboarding" replace />} />
        </Routes>
      </SessionContext.Provider>
    );
  }

  function DeveloperPage() {
    const developerSession = usePortalSession();
    return (
      <div className="page-wrap">
        <PageHeader
          eyebrow="Develop"
          title="Developer tools"
          description="Manage API credentials, event destinations, and integration contracts for SmartPay."
        />
        <div className="developer-grid">
          {developerSession.scopes.includes("api_keys:read") && (
            <Link className="developer-card" to="/api-keys">
              <span className="developer-card-icon"><KeyRound size={19} /></span>
              <strong>API keys</strong>
              <p>Create, rotate, and revoke scoped credentials. New secrets are displayed once.</p>
              <span className="developer-card-link">Manage API keys →</span>
            </Link>
          )}
          {developerSession.scopes.includes("webhooks:read") && (
            <Link className="developer-card" to="/webhooks">
              <span className="developer-card-icon"><Webhook size={19} /></span>
              <strong>Webhooks</strong>
              <p>Configure signed event endpoints, inspect delivery attempts, and replay failures.</p>
              <span className="developer-card-link">Manage webhooks →</span>
            </Link>
          )}
          <a
            className="developer-card"
            href="https://github.com/H6266/Era/blob/main/docs/openapi.yaml"
            target="_blank"
            rel="noreferrer"
          >
            <span className="developer-card-icon"><BookOpenText size={19} /></span>
            <strong>API reference</strong>
            <p>Browse the SmartPay OpenAPI contract, request formats, and response schemas.</p>
            <span className="developer-card-link">View contract ↗</span>
          </a>
        </div>
      </div>
    );
  }

  if (sessionQuery.isError) {
    if (sessionQuery.error instanceof ApiError && sessionQuery.error.status === 401) {
      return (
        <Routes>
          <Route index element={<FrontPage />} />
          <Route path="/onboarding" element={<Navigate to="/" replace />} />
          <Route path="/login" element={<LoginPage onSignup={() => navigate("/signup")} />} />
          <Route path="/signup" element={<SignupPage onLogin={() => navigate("/login")} />} />
          <Route path="/verify-otp" element={<OtpVerifyPage />} />
          <Route path="/mfa-challenge" element={<MfaChallengePage />} />
          <Route path="/verify-email" element={<EmailVerifyPage />} />
          <Route path="/forgot-password" element={<ForgotPasswordPage />} />
          <Route path="/reset-password" element={<ResetPasswordPage />} />
          <Route path="*" element={<FrontPage />} />
        </Routes>
      );
    }
    return <ErrorScreen message={sessionQuery.error.message} />;
  }

  if (isDeveloperPath) {
    return (
      <SessionContext.Provider value={sessionQuery.data}>
        <DeveloperPortal />
      </SessionContext.Provider>
    );
  }

  return (
    <SessionContext.Provider value={sessionQuery.data}>
      <WalletBalanceProvider>
      <Suspense fallback={<FeatureLoading />}>
        <Routes>
          <Route element={<AppLayout />}>
            <Route index element={<OverviewPage />} />
            <Route path="/wallets" element={<ScopeRequired scope="payments:read"><WalletsPage /></ScopeRequired>} />
            <Route path="/wallets/recharge" element={<ScopeRequired scope="payments:read"><RechargeWalletPage /></ScopeRequired>} />
            <Route path="/wallets/transfers" element={<ScopeRequired scope="transfers:read"><TransferHubPage /></ScopeRequired>} />
            <Route path="/wallets/beneficiaries" element={<ScopeRequired scope="transfers:read"><BeneficiariesPage /></ScopeRequired>} />
            <Route path="/accounts" element={<ScopeRequired scope="payments:read"><AccountsPage /></ScopeRequired>} />
            <Route path="/ledger" element={<ScopeRequired scope="payments:read"><AccountsPage /></ScopeRequired>} />
            <Route path="/accept-payments" element={<ScopeRequired scope="payments:read"><AcceptPaymentsPage /></ScopeRequired>} />
            <Route path="/send-money" element={<ScopeRequired scope="transfers:write"><TransfersPage /></ScopeRequired>} />
            <Route path="/invoices" element={<ScopeRequired scope="payments:read"><InvoicesPage /></ScopeRequired>} />
            <Route path="/customers" element={<ScopeRequired scope="payments:read"><CustomersPage /></ScopeRequired>} />
            <Route path="/risk" element={<ScopeRequired scope="risk:read"><RiskEnginePage /></ScopeRequired>} />
            <Route path="/risk-reviews" element={<ScopeRequired scope="risk:read"><RiskEnginePage /></ScopeRequired>} />
            <Route path="/approvals" element={<ScopeRequired scope="approvals:read"><TeamAndApprovalsPage initialTab="approvals" /></ScopeRequired>} />
            <Route
              path="/routing"
              element={
                <BusinessCapabilityPage
                  eyebrow="Payments"
                  title="Payment methods & routing"
                  description="Manage enabled collection rails and deterministic failover order across Cards, Mobile Money, Bank Transfer, USSD, and QR."
                  icon={RouteIcon}
                  items={[
                    { title: "Primary rail selection", description: "Assign default processors by currency, corridor, and ticket size." },
                    { title: "Failover rules", description: "Route soft declines automatically to backup acquiring rails when configured." },
                    { title: "Method availability", description: "Toggle Visa/Mastercard, Mobile Money, Bank Transfer, USSD, QR, and Tap rails." },
                  ]}
                  related={[{ label: "Accept Payments", to: "/accept-payments" }, { label: "Transactions", to: "/transactions" }]}
                />
              }
            />
            <Route
              path="/subscriptions"
              element={
                <BusinessCapabilityPage
                  eyebrow="Billing & Customers"
                  title="Subscriptions & recurring"
                  description="Define recurring plans, billing cycles, and automated retry schedules linked to your customer directory."
                  icon={Repeat}
                  items={[
                    { title: "Plan catalog", description: "Standardize monthly, quarterly, and annual billing intervals across currencies." },
                    { title: "Dunning & retries", description: "Notify customers and retry failed renewals with bounded backoff limits." },
                    { title: "Invoice linkage", description: "Generate immutable ledger-backed invoices for each billing cycle." },
                  ]}
                  related={[{ label: "Invoices", to: "/invoices" }, { label: "Customers", to: "/customers" }]}
                />
              }
            />
            <Route
              path="/tax-receipts"
              element={
                <BusinessCapabilityPage
                  eyebrow="Billing & Customers"
                  title="Tax & receipts"
                  description="Configure tax presets, receipt letterhead branding, and exportable transaction statements."
                  icon={FileSpreadsheet}
                  items={[
                    { title: "Tax rate presets", description: "Attach VAT, GST, or sales tax rates cleanly to invoices and payment links." },
                    { title: "Branded receipts", description: "Display your legal entity name and SmartPay verification stamp on receipts." },
                    { title: "Monthly statements", description: "Export ledger-balanced PDF/CSV statements for accounting close." },
                  ]}
                  related={[{ label: "Invoices", to: "/invoices" }, { label: "Accounts & Balances", to: "/accounts" }]}
                />
              }
            />
            <Route
              path="/business-profile"
              element={
                <BusinessCapabilityPage
                  eyebrow="Settings"
                  title="Business profile & KYB"
                  description="Manage legal entity details, beneficial ownership records, and verification status for production settlement."
                  icon={Building2}
                  items={[
                    { title: "Legal entity details", description: "Maintain registered name, trading name, jurisdiction, and tax identifier." },
                    { title: "KYB documents", description: "Upload incorporation records and proof of authority securely (10MB cap)." },
                    { title: "Verification lifecycle", description: "Track status transitions from In Progress through Approved production access." },
                  ]}
                  related={[{ label: "Team & Roles", to: "/team" }, { label: "Refund & Risk Policies", to: "/settings" }]}
                />
              }
            />
            <Route
              path="/security-settings"
              element={
                <BusinessCapabilityPage
                  eyebrow="Settings"
                  title="Security & passkeys"
                  description="Control MFA enrollment, passkey/biometric credentials, active sessions, and password policies."
                  icon={Fingerprint}
                  items={[
                    { title: "Two-factor authentication", description: "Require authenticator codes or hardware keys for sensitive mutations." },
                    { title: "Passkeys & biometrics", description: "Register WebAuthn platform authenticators for passwordless sign-in." },
                    { title: "Session revocation", description: "Review device fingerprints and terminate active browser sessions immediately." },
                  ]}
                  related={[{ label: "Sign-in & Audit Activity", to: "/security" }, { label: "Team & Roles", to: "/team" }]}
                />
              }
            />
            <Route
              path="/international"
              element={
                <BusinessCapabilityPage
                  eyebrow="Global Commerce"
                  title="International payments"
                  description="Multi-currency and cross-border capabilities with provider-authorized configuration only."
                  icon={Globe2}
                  items={[
                    { title: "International beneficiaries", description: "Store cross-border payout destinations after jurisdictional validation exists." },
                    { title: "Exchange quotations", description: "Display executable FX only through an authorized provider and quote endpoint." },
                    { title: "Country requirements", description: "Show verification and compliance requirements for the selected country." },
                  ]}
                  related={[{ label: "Transfers", to: "/transfers" }, { label: "Settlements", to: "/settlements" }]}
                />
              }
            />
            <Route
              path="/financial-intelligence"
              element={
                <BusinessCapabilityPage
                  eyebrow="Insights"
                  title="Financial intelligence"
                  description="Authorized reporting for revenue, cash flow, fees, and customer behavior."
                  icon={BarChart3}
                  items={[
                    { title: "Revenue reporting", description: "Build reports from verified ledger and settlement records." },
                    { title: "Cash-flow forecasts", description: "Forecast only with versioned, auditable financial data sources." },
                    { title: "Fee analysis", description: "Show fees only when provider and settlement fee breakdowns exist." },
                  ]}
                  related={[{ label: "Accounts", to: "/accounts" }, { label: "Transactions", to: "/transactions" }]}
                />
              }
            />
            <Route path="/team" element={<ScopeRequired scope="team:read"><TeamAndApprovalsPage initialTab="team" /></ScopeRequired>} />
            <Route
              path="/integrations"
              element={
                <BusinessCapabilityPage
                  eyebrow="Integrations"
                  title="Integrations"
                  description="Connect accounting, commerce, and banking providers through authorized configuration."
                  icon={PlugZap}
                  items={[
                    { title: "Accounting software", description: "Export or synchronize verified records after connector authorization exists." },
                    { title: "Commerce platforms", description: "Use signed integrations to manage checkout and events." },
                    { title: "Third-party applications", description: "List providers only when their status and permissions are server-side configured." },
                  ]}
                  related={[{ label: "Developer tools", to: "/developer" }, { label: "Webhooks", to: "/webhooks" }]}
                />
              }
            />
            <Route
              path="/support"
              element={
                <BusinessCapabilityPage
                  eyebrow="Support"
                  title="Help and support"
                  description="Track transaction complaints and support conversations."
                  icon={Headphones}
                  items={[
                    { title: "Support requests", description: "Create and track merchant support tickets after ticket storage exists." },
                    { title: "Transaction complaints", description: "Link complaints to authorized payment records and audit events." },
                    { title: "Dispute management", description: "Use the connected chargeback workflow for supported dispute operations." },
                  ]}
                  related={[{ label: "Disputes", to: "/disputes" }, { label: "Transactions", to: "/transactions" }]}
                />
              }
            />
            <Route path="/transactions" element={<ScopeRequired scope="payments:read"><TransactionsPage /></ScopeRequired>} />
            <Route path="/transactions/:id" element={<ScopeRequired scope="payments:read"><TransactionDetailsPage /></ScopeRequired>} />
            <Route path="/refunds" element={<ScopeRequired scope="refunds:read"><RefundsPage /></ScopeRequired>} />
            <Route path="/transfers" element={<ScopeRequired scope="transfers:read"><TransfersPage /></ScopeRequired>} />
            <Route path="/settlements" element={<ScopeRequired scope="settlements:read"><SettlementsPage /></ScopeRequired>} />
            <Route path="/settlements/:id" element={<ScopeRequired scope="settlements:read"><SettlementsPage /></ScopeRequired>} />
            <Route path="/reconciliation" element={<ScopeRequired scope="reconciliation:read"><ReconciliationPage /></ScopeRequired>} />
            <Route path="/disputes" element={<ScopeRequired scope="chargebacks:write"><DisputesPage /></ScopeRequired>} />
            <Route path="/api-keys" element={<ScopeRequired scope="api_keys:read"><ApiKeysPage /></ScopeRequired>} />
            <Route path="/webhooks" element={<ScopeRequired scope="webhooks:read"><WebhooksPage /></ScopeRequired>} />
            <Route path="/developer" element={<ScopeRequired anyOf={["api_keys:read", "webhooks:read"]}><DeveloperPage /></ScopeRequired>} />
            <Route path="/settings" element={<ScopeRequired anyOf={["policies:read", "policies:write"]}><RefundSettingsPage /></ScopeRequired>} />
            <Route path="/security" element={<SecurityActivityPage />} />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Route>
        </Routes>
      </Suspense>
      </WalletBalanceProvider>
    </SessionContext.Provider>
  );
}

function ScopeRequired({
  scope,
  anyOf,
  children,
}: {
  scope?: ApiScope;
  anyOf?: ApiScope[];
  children: ReactNode;
}) {
  const session = usePortalSession();
  const permitted = scope
    ? session.scopes.includes(scope)
    : anyOf?.some((requiredScope) => session.scopes.includes(requiredScope)) ?? false;
  if (!permitted) {
    return (
      <div className="page-wrap">
        <div className="eyebrow">Access Control</div>
        <h1>Access not available</h1>
        <div className="notice notice-info mt-4" role="status">
          <div className="notice-icon"><ShieldCheck size={17} /></div>
          <div>
            <strong>Your merchant role does not grant this view</strong>
            <p>Ask a merchant administrator to review your access. SmartPay enforces permissions on every API request.</p>
          </div>
        </div>
      </div>
    );
  }
  return <>{children}</>;
}

function OverviewPage() {
  const session = usePortalSession();
  const merchant = session.memberships.find((item) => item.merchantId === session.selectedMerchantId);
  const summaryQuery = useQuery({
    queryKey: ["merchant-summary"],
    queryFn: portalApi.getMerchantSummary,
  });
  const recentTransactionsQuery = useQuery({
    queryKey: ["transactions", { limit: 6, page: 1 }],
    queryFn: () => portalApi.getTransactions({ limit: 6, page: 1 }),
  });
  const riskQueueQuery = useQuery({
    queryKey: ["risk-evaluations"],
    queryFn: portalApi.getRiskEvaluations,
    enabled: session.scopes.includes("risk:read"),
    retry: false,
  });
  const teamQuery = useQuery({
    queryKey: ["team-overview"],
    queryFn: portalApi.getTeam,
    enabled: session.scopes.includes("approvals:read") || session.scopes.includes("team:read"),
    retry: false,
  });

  const totals = (summaryQuery.data ?? []).reduce(
    (acc, row) => ({
      transactions: acc.transactions + row.transactionCount,
      captured: acc.captured + row.capturedCount,
      pending: acc.pending + row.pendingCount,
      failed: acc.failed + row.failedCount,
    }),
    { transactions: 0, captured: 0, pending: 0, failed: 0 }
  );

  const primaryCurrency = summaryQuery.data?.[0];
  const openRiskCount = (riskQueueQuery.data ?? []).filter(
    (r) => r.decision === "review" && !r.resolvedAt
  ).length;
  const pendingApprovalCount = (teamQuery.data?.requests ?? []).filter(
    (a) => a.status === "pending"
  ).length;

  return (
    <div className="page-wrap space-y-6">
      <PageHeader
        eyebrow="Executive Overview"
        title={`Good to see you, ${session.user.displayName.split(" ")[0]}.`}
        description={`${merchant?.merchantName ?? "SmartPay Merchant"} · ${session.environment.toUpperCase()} environment`}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Link
              to="/transactions"
              className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-700 transition hover:border-emerald-500/60 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
            >
              View transactions
            </Link>
            <Link
              to="/accept-payments"
              className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-emerald-600 px-3 text-xs font-semibold text-white transition hover:bg-emerald-500"
            >
              Create payment link
              <ArrowUpRight size={14} />
            </Link>
          </div>
        }
      />

      {/* Calm 4-column KPI strip backed strictly by live API data */}
      <section className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4" aria-label="Workspace metrics">
        <div className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
          <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
            Captured volume {primaryCurrency ? `(${primaryCurrency.currency})` : ""}
          </p>
          <p className="mt-2 font-['Plus_Jakarta_Sans',sans-serif] text-2xl font-bold tracking-tight text-slate-900 tabular-nums dark:text-slate-50">
            {summaryQuery.isPending
              ? "—"
              : primaryCurrency
                ? formatMinorUnits(primaryCurrency.capturedGrossMinor)
                : "0.00"}
          </p>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            {totals.captured.toLocaleString()} captured · {totals.transactions.toLocaleString()} total
          </p>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
          <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
            Net captured {primaryCurrency ? `(${primaryCurrency.currency})` : ""}
          </p>
          <p className="mt-2 font-['Plus_Jakarta_Sans',sans-serif] text-2xl font-bold tracking-tight text-emerald-600 tabular-nums dark:text-emerald-400">
            {summaryQuery.isPending
              ? "—"
              : primaryCurrency
                ? formatMinorUnits(primaryCurrency.netCapturedMinor)
                : "0.00"}
          </p>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            After refunds ·{" "}
            <Link to="/accounts" className="font-medium text-emerald-600 hover:underline dark:text-emerald-400">
              View ledger
            </Link>
          </p>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
          <p className="text-xs font-medium text-slate-500 dark:text-slate-400">Pending risk reviews</p>
          <p className="mt-2 font-['Plus_Jakarta_Sans',sans-serif] text-2xl font-bold tracking-tight text-slate-900 tabular-nums dark:text-slate-50">
            {openRiskCount.toLocaleString()}
          </p>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            <Link to="/risk" className="font-medium text-cyan-600 hover:underline dark:text-cyan-400">
              Open risk engine
            </Link>
          </p>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
          <p className="text-xs font-medium text-slate-500 dark:text-slate-400">Pending approvals</p>
          <p className="mt-2 font-['Plus_Jakarta_Sans',sans-serif] text-2xl font-bold tracking-tight text-slate-900 tabular-nums dark:text-slate-50">
            {pendingApprovalCount.toLocaleString()}
          </p>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            <Link to="/approvals" className="font-medium text-cyan-600 hover:underline dark:text-cyan-400">
              Review inbox
            </Link>
          </p>
        </div>
      </section>

      {summaryQuery.isError && (
        <div className="notice notice-error" role="alert">
          {summaryQuery.error.message}
        </div>
      )}

      {summaryQuery.data && summaryQuery.data.length > 0 && (
        <section>
          <div className="section-heading !mt-0">
            <div>
              <h2>Currency breakdown</h2>
              <p>Authoritative ledger-backed totals per currency.</p>
            </div>
          </div>
          <div className="currency-summary-list">
            {summaryQuery.data.map((currency) => (
              <Card className="currency-summary-card" key={currency.currency}>
                <CardHeader
                  title={`${currency.currency} activity`}
                  description={`${currency.transactionCount} transactions · ${currency.capturedCount} captured`}
                />
                <div className="currency-summary-counts">
                  <div><small>Total</small><strong>{currency.transactionCount}</strong></div>
                  <div><small>Pending</small><strong>{currency.pendingCount}</strong></div>
                  <div><small>Captured</small><strong>{currency.capturedCount}</strong></div>
                  <div><small>Failed</small><strong>{currency.failedCount}</strong></div>
                </div>
                <div className="currency-summary-grid">
                  <div><small>Captured gross</small><strong>{formatMinorUnits(currency.capturedGrossMinor)} {currency.currency}</strong></div>
                  <div><small>Refunded</small><strong>{formatMinorUnits(currency.refundedMinor)} {currency.currency}</strong></div>
                  <div><small>Net captured</small><strong>{formatMinorUnits(currency.netCapturedMinor)} {currency.currency}</strong></div>
                  <div><small>Pending value</small><strong>{formatMinorUnits(currency.pendingAmountMinor)} {currency.currency}</strong></div>
                </div>
              </Card>
            ))}
          </div>
        </section>
      )}

      <section className="overview-lower !mt-0">
        <div className="activity-card">
          <div className="card-heading">
            <div>
              <h3>Recent transactions</h3>
              <p>Latest payment events recorded in Cloud SQL</p>
            </div>
            <Link to="/transactions" className="text-link">View all →</Link>
          </div>
          {recentTransactionsQuery.isPending && (
            <div className="empty-activity"><span className="loading-indicator" /></div>
          )}
          {recentTransactionsQuery.isError && (
            <div className="table-state table-error" role="alert">
              {recentTransactionsQuery.error.message}
            </div>
          )}
          {recentTransactionsQuery.data?.transactions.length === 0 && (
            <div className="empty-activity">
              <div className="empty-icon"><Activity size={18} /></div>
              <strong>No transactions yet</strong>
              <p>Create a payment link or record a sandbox charge to see activity here.</p>
            </div>
          )}
          {recentTransactionsQuery.data && recentTransactionsQuery.data.transactions.length > 0 && (
            <div className="recent-list">
              {recentTransactionsQuery.data.transactions.map((transaction) => (
                <Link
                  key={transaction.id}
                  to={`/transactions/${encodeURIComponent(transaction.id)}`}
                  className="recent-item"
                >
                  <span className="recent-item-icon"><CreditCard size={15} /></span>
                  <span className="recent-item-description">
                    <strong>{transaction.description || transaction.id}</strong>
                    <small>
                      {transaction.paymentMethod.replaceAll("_", " ")} · {formatDate(transaction.createdAt)}
                    </small>
                  </span>
                  <span className="recent-item-value">
                    <strong>{formatMinorUnits(transaction.amountMinor)} {transaction.currency}</strong>
                    <StatusBadge status={transaction.status} />
                  </span>
                </Link>
              ))}
            </div>
          )}
        </div>

        <div className="quick-card">
          <h3>Quick workflows</h3>
          <p>Launch common merchant operations.</p>
          <Link to="/accept-payments" className="quick-link">
            <span className="quick-link-icon"><CreditCard size={16} /></span>
            <span><strong>Accept payments</strong><small>Payment links &amp; hosted checkout</small></span>
            <span className="quick-arrow">→</span>
          </Link>
          <Link to="/risk" className="quick-link">
            <span className="quick-link-icon"><ShieldAlert size={16} /></span>
            <span><strong>Risk &amp; fraud rules</strong><small>Configure scoring &amp; review queue</small></span>
            <span className="quick-arrow">→</span>
          </Link>
          <Link to="/team" className="quick-link">
            <span className="quick-link-icon"><Users size={16} /></span>
            <span><strong>Team &amp; approvals</strong><small>Roles, invites &amp; dual control</small></span>
            <span className="quick-arrow">→</span>
          </Link>
          <Link to="/developer" className="quick-link">
            <span className="quick-link-icon"><Webhook size={16} /></span>
            <span><strong>Developer tools</strong><small>API keys &amp; webhook endpoints</small></span>
            <span className="quick-arrow">→</span>
          </Link>
        </div>
      </section>

      <footer className="page-footer">
        <span>SmartPay Business</span>
        <span>All balances and transactions are verified server-side against the atomic ledger.</span>
      </footer>
    </div>
  );
}

function formatDate(value: string): string {
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? "Unavailable"
    : new Intl.DateTimeFormat(undefined, { dateStyle: "medium" }).format(date);
}

function ErrorScreen({ message }: { message: string }) {
  return (
    <main className="error-screen">
      <SmartPayLogo size="lg" variant="light" />
      <h1>SmartPay is having trouble connecting</h1>
      <p>{message}</p>
      <button className="button button-primary" onClick={() => window.location.reload()}>
        Try again
      </button>
    </main>
  );
}

export default App;
