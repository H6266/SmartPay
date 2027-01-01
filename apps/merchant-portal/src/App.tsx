import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Activity,
  ArrowLeftRight,
  ArrowUpRight,
  BookOpenText,
  Building2,
  CreditCard,
  Eye,
  EyeOff,
  KeyRound,
  PlusCircle,
  ReceiptText,
  Send,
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
import "./features/auth/auth.css";
import { Card, CardHeader } from "./components/ui/Card";
import { PageHeader } from "./components/ui/PageHeader";
import { StatusBadge } from "./components/ui/StatusBadge";
import { SmartPayLogo } from "./components/ui/SmartPayLogo";
import { maskAmount } from "./components/wallet/HeaderBalanceWidget";
import { useWalletBalance, WalletBalanceProvider } from "./components/wallet/WalletBalanceContext";
import { consumePendingRedirectSignIn } from "./lib/firebase";

const LoginPage = lazy(() => import("./features/auth/LoginPage"));
const SignupPage = lazy(() => import("./features/auth/SignupPage"));
const OtpVerifyPage = lazy(() => import("./features/auth/OtpVerifyPage"));
const EmailVerifyPage = lazy(() => import("./features/auth/EmailVerifyPage"));
const ForgotPasswordPage = lazy(() => import("./features/auth/ForgotPasswordPage"));
const ResetPasswordPage = lazy(() => import("./features/auth/ResetPasswordPage"));
const OnboardingPage = lazy(() => import("./features/auth/OnboardingPage"));
const MfaChallengePage = lazy(() => import("./features/auth/MfaChallengePage"));
const DemoPortal = lazy(() => import("./DemoPortal"));
const AdminDemoPortal = lazy(() => import("./AdminDemoPortal"));
const PlatformAdminConsole = lazy(() => import("./PlatformAdminConsole"));
const DeveloperPortal = lazy(() => import("./DeveloperPortal"));
const CheckoutExperience = lazy(() => import("./CheckoutExperience"));
const AccountsPage = lazy(() => import("./features/accounts/AccountsPage"));
const SubscriptionsPage = lazy(() => import("./features/billing/SubscriptionsPage"));
const IntegrationsPage = lazy(() => import("./features/settings/IntegrationsPage"));
const SupportPage = lazy(() => import("./features/settings/SupportPage"));
const FrontPage = lazy(() => import("./features/marketing/FrontPage"));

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
const IdentityVerificationPage = lazy(() => import("./features/identity/IdentityVerificationPage"));
const SecurityCenterPage = lazy(() => import("./features/security/SecurityCenterPage"));
const TraceabilityExplorerPage = lazy(() => import("./features/traceability/TraceabilityExplorerPage"));
const OperationsCenterPage = lazy(() => import("./features/operations/OperationsCenterPage"));
const InternationalFxPage = lazy(() => import("./features/international/InternationalFxPage"));
const StatementsAndTaxPage = lazy(() => import("./features/billing/StatementsAndTaxPage"));
const FinancialIntelligencePage = lazy(() => import("./features/insights/FinancialIntelligencePage"));
const PaymentRoutingPage = lazy(() => import("./features/payments/PaymentRoutingPage"));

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
  const queryClient = useQueryClient();

  useEffect(() => {
    let active = true;
    let hasPendingMarker = false;
    try {
      hasPendingMarker = Boolean(sessionStorage.getItem("smartpay_pending_oauth_provider"));
    } catch {
      hasPendingMarker = false;
    }
    if (!hasPendingMarker) return;

    void consumePendingRedirectSignIn().then(async (result) => {
      if (!active) return;
      if (result.status === "signed_in") {
        await queryClient.invalidateQueries({ queryKey: ["portal-session"] });
        await queryClient.refetchQueries({ queryKey: ["portal-session"] });
        navigate("/", { replace: true });
      } else if (result.status === "error") {
        try {
          sessionStorage.setItem("smartpay_redirect_auth_error", JSON.stringify(result.detail));
        } catch {
          // Ignore storage restrictions.
        }
        navigate("/login", { replace: true });
      }
    });

    return () => {
      active = false;
    };
  }, [navigate, queryClient]);

  if (isCheckoutPath) {
    return (
      <Suspense fallback={<FeatureLoading />}>
        <CheckoutExperience />
      </Suspense>
    );
  }
  if (isAdminPath) {
    return (
      <Suspense fallback={<FeatureLoading />}>
        <PlatformAdminConsole />
      </Suspense>
    );
  }
  if (isAdminDemoPath) {
    return (
      <Suspense fallback={<FeatureLoading />}>
        <AdminDemoPortal />
      </Suspense>
    );
  }
  if (isDemoPath) {
    return (
      <Suspense fallback={<FeatureLoading />}>
        <DemoPortal />
      </Suspense>
    );
  }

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
        <Suspense fallback={<FeatureLoading />}>
          <Routes>
            <Route path="/onboarding" element={<OnboardingPage />} />
            <Route path="*" element={<Navigate to="/onboarding" replace />} />
          </Routes>
        </Suspense>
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
        <Suspense fallback={<FeatureLoading />}>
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
        </Suspense>
      );
    }
    return <ErrorScreen message={sessionQuery.error.message} />;
  }

  if (isDeveloperPath) {
    return (
      <SessionContext.Provider value={sessionQuery.data}>
        <Suspense fallback={<FeatureLoading />}>
          <DeveloperPortal />
        </Suspense>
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
                <ScopeRequired scope="payments:read">
                  <PaymentRoutingPage />
                </ScopeRequired>
              }
            />
            <Route
              path="/subscriptions"
              element={
                <ScopeRequired scope="payments:read">
                  <SubscriptionsPage />
                </ScopeRequired>
              }
            />
            <Route
              path="/tax-receipts"
              element={
                <ScopeRequired scope="payments:read">
                  <StatementsAndTaxPage />
                </ScopeRequired>
              }
            />
            <Route
              path="/business-profile"
              element={
                <ScopeRequired scope="identity:read">
                  <IdentityVerificationPage />
                </ScopeRequired>
              }
            />
            <Route
              path="/identity"
              element={
                <ScopeRequired scope="identity:read">
                  <IdentityVerificationPage />
                </ScopeRequired>
              }
            />
            <Route
              path="/security-settings"
              element={<SecurityCenterPage />}
            />
            <Route
              path="/international"
              element={
                <ScopeRequired scope="payments:read">
                  <InternationalFxPage initialTab="fx" />
                </ScopeRequired>
              }
            />
            <Route
              path="/global-accounts"
              element={
                <ScopeRequired scope="payments:read">
                  <InternationalFxPage initialTab="accounts" />
                </ScopeRequired>
              }
            />
            <Route
              path="/virtual-cards"
              element={
                <ScopeRequired scope="payments:read">
                  <InternationalFxPage initialTab="cards" />
                </ScopeRequired>
              }
            />
            <Route
              path="/financial-intelligence"
              element={
                <ScopeRequired scope="payments:read">
                  <FinancialIntelligencePage />
                </ScopeRequired>
              }
            />
            <Route path="/team" element={<ScopeRequired scope="team:read"><TeamAndApprovalsPage initialTab="team" /></ScopeRequired>} />
            <Route
              path="/integrations"
              element={
                <ScopeRequired scope="payments:read">
                  <IntegrationsPage />
                </ScopeRequired>
              }
            />
            <Route
              path="/support"
              element={
                <ScopeRequired scope="payments:read">
                  <SupportPage />
                </ScopeRequired>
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
            <Route path="/security" element={<SecurityCenterPage />} />
            <Route
              path="/traceability"
              element={
                <ScopeRequired scope="trace:read">
                  <TraceabilityExplorerPage />
                </ScopeRequired>
              }
            />
            <Route
              path="/operations"
              element={
                <ScopeRequired scope="reconciliation:read">
                  <OperationsCenterPage />
                </ScopeRequired>
              }
            />
            <Route path="/security-activity-legacy" element={<SecurityActivityPage />} />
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
  const { merchantWallets, balancesHidden, toggleBalancesHidden } = useWalletBalance();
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

      {/* Grey-style Multi-Currency Wallet Strip & Quick Actions */}
      <section className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900" aria-label="Global balances and quick actions">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="font-['Plus_Jakarta_Sans',sans-serif] text-sm font-bold text-slate-900 dark:text-slate-50">
              Global currency accounts
            </h2>
            <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
              Live wallet balances backed by your atomic ledger.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={toggleBalancesHidden}
              className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-700 transition hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-200"
            >
              {balancesHidden ? <Eye size={13} /> : <EyeOff size={13} />}
              {balancesHidden ? "Show" : "Hide"}
            </button>
            <Link
              to="/wallets"
              className="text-xs font-semibold text-emerald-700 hover:underline dark:text-emerald-400"
            >
              Manage wallets →
            </Link>
          </div>
        </div>

        <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {merchantWallets.slice(0, 4).map((w) => (
            <Link
              key={w.id}
              to={`/international?tab=fx&from=${encodeURIComponent(w.currency)}`}
              className="rounded-lg border border-slate-200 bg-slate-50/60 p-3.5 transition hover:border-emerald-500/60 dark:border-slate-800 dark:bg-slate-950/60 dark:hover:border-emerald-500/50"
            >
              <div className="flex items-center justify-between text-xs">
                <span className="font-mono font-bold text-slate-900 dark:text-slate-100">
                  {w.currency}
                </span>
                <span className="text-[11px] text-slate-500 dark:text-slate-400 truncate max-w-[120px]">
                  {w.label}
                </span>
              </div>
              <p className="mt-2 font-mono text-lg font-bold tracking-tight tabular-nums text-slate-900 dark:text-slate-50">
                {maskAmount(formatMinorUnits(w.availableMinor), balancesHidden)}{" "}
                <span className="text-xs font-normal text-slate-400">{w.currency}</span>
              </p>
            </Link>
          ))}
          {merchantWallets.length === 0 && (
            <Link
              to="/wallets"
              className="sm:col-span-2 lg:col-span-4 rounded-lg border border-dashed border-slate-300 px-4 py-5 text-center text-xs text-slate-500 transition hover:border-emerald-500 hover:text-slate-800 dark:border-slate-700 dark:text-slate-400"
            >
              Open your USD, GBP, EUR, or local currency wallets to start holding and swapping globally.
            </Link>
          )}
        </div>

        <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-slate-100 pt-4 dark:border-slate-800">
          {[
            { label: "Send money", to: "/wallets/transfers", icon: Send },
            { label: "Convert FX", to: "/international", icon: ArrowLeftRight },
            { label: "Global accounts", to: "/global-accounts", icon: Building2 },
            { label: "Fund wallet", to: "/wallets/recharge", icon: PlusCircle },
            { label: "Virtual cards", to: "/virtual-cards", icon: CreditCard },
            { label: "Create invoice", to: "/invoices", icon: ReceiptText },
            { label: "Statements", to: "/tax-receipts", icon: BookOpenText },
            { label: "Verify identity", to: "/identity", icon: ShieldCheck },
          ].map((action) => {
            const Icon = action.icon;
            return (
              <Link
                key={action.to}
                to={action.to}
                className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 text-xs font-medium text-slate-700 transition hover:border-emerald-500/60 hover:text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-200 dark:hover:text-white"
              >
                <Icon size={13} className="text-emerald-600 dark:text-emerald-400" />
                {action.label}
              </Link>
            );
          })}
        </div>
      </section>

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
