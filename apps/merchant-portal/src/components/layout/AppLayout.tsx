import {
  ChevronDown,
  Code2,
  CreditCard,
  Landmark,
  LayoutDashboard,
  LogOut,
  Menu,
  Plus,
  ReceiptText,
  Settings,
  ShieldCheck,
  X,
} from "lucide-react";
import { useMemo, useState, type ReactNode } from "react";
import { Link, Outlet, useLocation, useNavigate } from "react-router-dom";
import { portalApi, setActiveMerchantId, type ApiScope } from "../../api";
import { signOutFromFirebase } from "../../lib/firebase";
import { usePortalSession } from "../../session-context";
import { ThemeToggleButton } from "../../theme-context";
import { SmartPayLogo } from "../ui/SmartPayLogo";
import { HeaderBalanceWidget } from "../wallet/HeaderBalanceWidget";
import {
  HierarchicalNav,
  findActivePathLabel,
  type NavGroupDefinition,
} from "./HierarchicalNav";

interface ScopedLeaf {
  id: string;
  label: string;
  to: string;
  scope?: ApiScope;
  anyOf?: ApiScope[];
}

interface ScopedGroup {
  id: string;
  label: string;
  icon: NavGroupDefinition["icon"];
  to?: string;
  scope?: ApiScope;
  children?: ScopedLeaf[];
}

export const merchantNavigationTree: ScopedGroup[] = [
  {
    id: "/",
    label: "Overview",
    icon: LayoutDashboard,
    to: "/",
    scope: "payments:read",
  },
  {
    id: "payments-group",
    label: "Payments",
    icon: CreditCard,
    children: [
      { id: "/transactions", label: "Transactions", to: "/transactions", scope: "payments:read" },
      { id: "/accept-payments", label: "Accept Payments", to: "/accept-payments", scope: "payments:read" },
      { id: "/refunds", label: "Refunds", to: "/refunds", scope: "refunds:read" },
      { id: "/disputes", label: "Disputes & Chargebacks", to: "/disputes", scope: "chargebacks:write" },
      { id: "/routing", label: "Payment Methods & Routing", to: "/routing", scope: "payments:read" },
    ],
  },
  {
    id: "treasury-group",
    label: "Treasury & Ledger",
    icon: Landmark,
    children: [
      { id: "/wallets", label: "Wallets", to: "/wallets", scope: "payments:read" },
      { id: "/wallets/recharge", label: "Recharge Wallet", to: "/wallets/recharge", scope: "payments:read" },
      { id: "/wallets/transfers", label: "Transfer Hub", to: "/wallets/transfers", scope: "transfers:read" },
      { id: "/wallets/beneficiaries", label: "Beneficiaries", to: "/wallets/beneficiaries", scope: "transfers:read" },
      { id: "/accounts", label: "Accounts & Balances", to: "/accounts", scope: "payments:read" },
      { id: "/ledger", label: "Double-Entry Journal", to: "/ledger", scope: "payments:read" },
      { id: "/transfers", label: "Legacy Payouts", to: "/transfers", scope: "transfers:read" },
      { id: "/settlements", label: "Settlements", to: "/settlements", scope: "settlements:read" },
      { id: "/reconciliation", label: "Reconciliation", to: "/reconciliation", scope: "reconciliation:read" },
      { id: "/global-accounts", label: "Global Accounts", to: "/global-accounts", scope: "payments:read" },
      { id: "/international", label: "FX Converter & Rates", to: "/international", scope: "payments:read" },
      { id: "/virtual-cards", label: "Virtual Cards", to: "/virtual-cards", scope: "payments:read" },
    ],
  },
  {
    id: "billing-group",
    label: "Billing & Customers",
    icon: ReceiptText,
    children: [
      { id: "/customers", label: "Customers", to: "/customers", scope: "payments:read" },
      { id: "/invoices", label: "Invoices", to: "/invoices", scope: "payments:read" },
      { id: "/subscriptions", label: "Subscriptions & Recurring", to: "/subscriptions", scope: "payments:read" },
      { id: "/tax-receipts", label: "Statements & Tax", to: "/tax-receipts", scope: "payments:read" },
      { id: "/financial-intelligence", label: "Financial Intelligence", to: "/financial-intelligence", scope: "payments:read" },
    ],
  },
  {
    id: "risk-group",
    label: "Risk & Governance",
    icon: ShieldCheck,
    children: [
      { id: "/risk", label: "Risk & Fraud Engine", to: "/risk", scope: "risk:read" },
      { id: "/risk-reviews", label: "Review Queue", to: "/risk-reviews", scope: "risk:read" },
      { id: "/approvals", label: "Approval Workflows", to: "/approvals", scope: "approvals:read" },
      { id: "/identity", label: "Identity & KYB Vault", to: "/identity", scope: "identity:read" },
      { id: "/traceability", label: "Traceability Explorer", to: "/traceability", scope: "trace:read" },
      { id: "/operations", label: "Operations & Integrity", to: "/operations", scope: "reconciliation:read" },
      { id: "/team", label: "Team & Roles", to: "/team", scope: "team:read" },
      { id: "/security", label: "Security Center", to: "/security" },
    ],
  },
  {
    id: "developers-group",
    label: "Developers",
    icon: Code2,
    children: [
      { id: "/developers", label: "Developer Overview", to: "/developers", anyOf: ["api_keys:read", "webhooks:read"] },
      { id: "/api-keys", label: "API Keys", to: "/api-keys", scope: "api_keys:read" },
      { id: "/webhooks", label: "Webhooks & Deliveries", to: "/webhooks", scope: "webhooks:read" },
      { id: "/developer", label: "API Sandbox Explorer", to: "/developer", anyOf: ["api_keys:read", "webhooks:read"] },
    ],
  },
  {
    id: "settings-group",
    label: "Settings",
    icon: Settings,
    children: [
      { id: "/business-profile", label: "Business Profile & KYB", to: "/business-profile" },
      { id: "/settings", label: "Refund & Risk Policies", to: "/settings", anyOf: ["policies:read", "policies:write"] },
      { id: "/security-settings", label: "Security & Passkeys", to: "/security-settings" },
      { id: "/integrations", label: "Integrations", to: "/integrations", scope: "payments:read" },
      { id: "/support", label: "Help & Support", to: "/support", scope: "payments:read" },
    ],
  },
];

export default function AppLayout(): ReactNode {
  const session = usePortalSession();
  const [mobileOpen, setMobileOpen] = useState(false);
  const [merchantMenuOpen, setMerchantMenuOpen] = useState(false);
  const [logoutError, setLogoutError] = useState<string | null>(null);
  const [merchantSwitchError, setMerchantSwitchError] = useState<string | null>(null);
  const navigate = useNavigate();
  const location = useLocation();
  const merchant = session.memberships.find((item) => item.merchantId === session.selectedMerchantId);

  const visibleGroups: NavGroupDefinition[] = useMemo(() => {
    const canView = (item: { scope?: ApiScope; anyOf?: ApiScope[] }) => {
      if (item.scope) return session.scopes.includes(item.scope);
      if (item.anyOf) return item.anyOf.some((s) => session.scopes.includes(s));
      return true;
    };

    const result: NavGroupDefinition[] = [];
    for (const group of merchantNavigationTree) {
      if (!group.children) {
        if (canView(group)) {
          result.push({
            id: group.id,
            label: group.label,
            icon: group.icon,
            to: group.to,
          });
        }
        continue;
      }
      const filteredChildren = group.children.filter(canView);
      if (filteredChildren.length === 0) continue;
      result.push({
        id: group.id,
        label: group.label,
        icon: group.icon,
        children: filteredChildren.map((child) => ({
          id: child.id,
          label: child.label,
          to: child.to,
        })),
      });
    }
    return result;
  }, [session.scopes]);

  const activeId = useMemo(() => {
    const path = location.pathname;
    if (path.startsWith("/transactions/")) return "/transactions";
    if (path.startsWith("/settlements/")) return "/settlements";
    if (path === "/send-money") return "/transfers";
    return path;
  }, [location.pathname]);

  const breadcrumb = findActivePathLabel(visibleGroups, activeId);

  async function handleLogout() {
    try {
      setActiveMerchantId(null);
      await signOutFromFirebase().catch(() => {});
      await portalApi.logout(session.csrfToken).catch(() => {});
      navigate("/", { replace: true });
      window.location.reload();
    } catch (error) {
      setLogoutError(error instanceof Error ? error.message : "Sign-out failed");
    }
  }

  return (
    <div className="portal-shell">
      {mobileOpen && (
        <button
          className="mobile-backdrop"
          aria-label="Close navigation"
          onClick={() => setMobileOpen(false)}
        />
      )}
      <aside className={`sidebar ${mobileOpen ? "sidebar-open" : ""}`} aria-label="SmartPay Merchant Portal">
        <div className="sidebar-brand">
          <Link to="/" onClick={() => setMobileOpen(false)}>
            <SmartPayLogo size="sm" variant="dark" />
          </Link>
          <button className="mobile-close" aria-label="Close navigation" onClick={() => setMobileOpen(false)}>
            <X size={18} />
          </button>
        </div>

        <div className="merchant-switcher-wrap">
          <button
            className="merchant-switcher"
            onClick={() => setMerchantMenuOpen((open) => !open)}
            disabled={session.memberships.length < 2}
            aria-expanded={session.memberships.length > 1 ? merchantMenuOpen : undefined}
            aria-haspopup={session.memberships.length > 1 ? "menu" : undefined}
          >
            <span className="merchant-avatar" aria-hidden="true">
              {merchant?.merchantName.slice(0, 1).toUpperCase() ?? "S"}
            </span>
            <span className="merchant-switcher-text">
              <strong>{merchant?.merchantName ?? "SmartPay Merchant"}</strong>
              <small>Merchant workspace</small>
            </span>
            {session.memberships.length > 1 ? <ChevronDown size={15} aria-hidden="true" /> : null}
          </button>
          {merchantMenuOpen && session.memberships.length > 1 && (
            <div className="merchant-menu" role="menu">
              {session.memberships.map((membership) => (
                <button
                  key={membership.merchantId}
                  role="menuitem"
                  onClick={async () => {
                    try {
                      await portalApi.selectMerchant(membership.merchantId, session.csrfToken);
                      setActiveMerchantId(membership.merchantId);
                      setMerchantMenuOpen(false);
                      window.location.reload();
                    } catch (error) {
                      setMerchantSwitchError(
                        error instanceof Error ? error.message : "Merchant selection failed"
                      );
                    }
                  }}
                >
                  {membership.merchantName}
                </button>
              ))}
            </div>
          )}
        </div>

        <HierarchicalNav
          groups={visibleGroups}
          activeId={activeId}
          ariaLabel="Merchant navigation"
          defaultExpandedIds={["payments-group", "treasury-group"]}
          onSelect={(item) => {
            if (item.to) {
              navigate(item.to);
              setMobileOpen(false);
            }
          }}
        />

        <div className="sidebar-bottom">
          <div className="sidebar-divider" />
          <div className="profile-row">
            <div className="profile-avatar" aria-hidden="true">
              {session.user.displayName.slice(0, 1).toUpperCase()}
            </div>
            <div className="profile-info">
              <strong>{session.user.displayName}</strong>
              <small>{session.user.email}</small>
            </div>
            <button
              className="icon-button"
              title="Sign out"
              aria-label="Sign out"
              onClick={() => void handleLogout()}
            >
              <LogOut size={16} />
            </button>
          </div>
        </div>
      </aside>

      <main className="main-area">
        <header className="topbar">
          <div className="flex min-w-0 items-center gap-3">
            <button
              className="mobile-menu"
              aria-label="Open navigation"
              onClick={() => setMobileOpen(true)}
            >
              <Menu size={20} />
            </button>
            <nav className="breadcrumb" aria-label="Breadcrumb">
              <span className="hidden sm:inline">SmartPay</span>
              {breadcrumb.groupLabel && (
                <>
                  <span className="breadcrumb-separator hidden sm:inline" aria-hidden="true">/</span>
                  <span className="hidden md:inline">{breadcrumb.groupLabel}</span>
                </>
              )}
              <span className="breadcrumb-separator hidden sm:inline" aria-hidden="true">/</span>
              <strong>{breadcrumb.itemLabel}</strong>
            </nav>
          </div>

          <div className="topbar-right">
            <span
              className={`environment-label hidden lg:inline ${
                session.environment === "live" ? "environment-label-live" : ""
              }`}
            >
              {session.environment === "unknown" ? "Sandbox" : session.environment}
            </span>
            <HeaderBalanceWidget />
            <ThemeToggleButton className="h-8 w-8 rounded-[5px]" />
            <Link
              to="/accept-payments"
              className="inline-flex h-8 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-[5px] bg-[#059669] px-3 text-[12px] font-semibold text-white transition hover:bg-[#047857]"
            >
              <Plus size={14} strokeWidth={2.4} />
              <span>New payment</span>
            </Link>
          </div>
        </header>

        <div className="page-content">
          {logoutError && <div className="notice notice-error page-alert" role="alert">{logoutError}</div>}
          {merchantSwitchError && (
            <div className="notice notice-error page-alert" role="alert">{merchantSwitchError}</div>
          )}
          <Outlet />
        </div>
      </main>
    </div>
  );
}
