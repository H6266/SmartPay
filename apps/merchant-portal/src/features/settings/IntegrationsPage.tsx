import { useQuery } from "@tanstack/react-query";
import {
  ArrowRight,
  Building2,
  CheckCircle2,
  Code2,
  CreditCard,
  FileSpreadsheet,
  Globe2,
  KeyRound,
  Landmark,
  Webhook,
} from "lucide-react";
import { Link } from "react-router-dom";
import { portalApi } from "../../api";
import { PageHeader } from "../../components/ui/PageHeader";
import { usePortalSession } from "../../session-context";

export default function IntegrationsPage() {
  const session = usePortalSession();
  const canReadKeys = session.scopes.includes("api_keys:read");
  const canReadWebhooks = session.scopes.includes("webhooks:read");

  const railsQuery = useQuery({
    queryKey: ["payment-rails"],
    queryFn: portalApi.getRails,
    staleTime: 120_000,
  });

  const fxRatesQuery = useQuery({
    queryKey: ["wallet-fx-rates"],
    queryFn: portalApi.getWalletFxRates,
    staleTime: 60_000,
  });

  const apiKeysQuery = useQuery({
    queryKey: ["api-keys"],
    queryFn: portalApi.getApiKeys,
    enabled: canReadKeys,
    retry: false,
  });

  const webhooksQuery = useQuery({
    queryKey: ["webhooks"],
    queryFn: portalApi.getWebhooks,
    enabled: canReadWebhooks,
    retry: false,
  });

  const cardRail = railsQuery.data?.find((r) => r.id === "card");
  const momoRail = railsQuery.data?.find((r) => r.id === "mobile_money");

  const connectors = [
    {
      category: "Payment & Payout Rails",
      items: [
        {
          name: "SmartPay Atomic Ledger",
          description: "Internal multi-currency wallets, transfers, holds, and FX swaps.",
          connected: true,
          statusLabel: "Live",
          icon: Landmark,
          to: "/wallets",
          cta: "Open wallets",
        },
        {
          name: "Stripe (Cards)",
          description: "Global Visa, Mastercard, Amex collection and 3DS2 verification.",
          connected: cardRail?.mode === "live",
          statusLabel: cardRail?.mode === "live" ? "Live" : "Sandbox (STRIPE_API_KEY needed)",
          icon: CreditCard,
          to: "/routing",
          cta: "View routing",
        },
        {
          name: "MTN MoMo (Mobile Money)",
          description: "Direct mobile money collection and disbursement across Africa.",
          connected: momoRail?.mode === "live",
          statusLabel: momoRail?.mode === "live" ? "Live" : "Sandbox (MTN MoMo keys needed)",
          icon: Globe2,
          to: "/routing",
          cta: "View routing",
        },
      ],
    },
    {
      category: "Global Banking, FX & Virtual Cards",
      items: [
        {
          name: "Live FX Feed",
          description: "Real-time interbank reference quotes replacing indicative desk rates.",
          connected: fxRatesQuery.data?.mode === "live",
          statusLabel:
            fxRatesQuery.data?.mode === "live" ? "Live" : "Indicative (FX provider key optional)",
          icon: Globe2,
          to: "/international",
          cta: "Open FX desk",
        },
        {
          name: "Global Accounts (BaaS)",
          description: "Bridge, Currencycloud, ClearBank, or Stripe Treasury for ACH/Sort Code/IBAN.",
          connected: Boolean(fxRatesQuery.data?.globalAccountPartnerConfigured),
          statusLabel: fxRatesQuery.data?.globalAccountPartnerConfigured
            ? "Connected"
            : "Pending partner keys",
          icon: Building2,
          to: "/global-accounts",
          cta: "View accounts",
        },
        {
          name: "Virtual Card Issuing",
          description: "Stripe Issuing, Marqeta, or Lithic for live USD/EUR virtual cards.",
          connected: Boolean(fxRatesQuery.data?.cardIssuingPartnerConfigured),
          statusLabel: fxRatesQuery.data?.cardIssuingPartnerConfigured
            ? "Connected"
            : "Pending issuer keys",
          icon: CreditCard,
          to: "/virtual-cards",
          cta: "View cards",
        },
      ],
    },
    {
      category: "Developer API, Webhooks & Accounting",
      items: [
        {
          name: "REST API v1 Keys",
          description: canReadKeys
            ? `${apiKeysQuery.data?.length ?? 0} credential(s) configured for external apps.`
            : "Scoped credentials for server-to-server integrations.",
          connected: Boolean((apiKeysQuery.data?.length ?? 0) > 0),
          statusLabel: canReadKeys ? `${apiKeysQuery.data?.length ?? 0} active` : "Manage access",
          icon: KeyRound,
          to: "/api-keys",
          cta: "Manage API keys",
        },
        {
          name: "Signed Webhooks",
          description: canReadWebhooks
            ? `${webhooksQuery.data?.length ?? 0} endpoint(s) receiving signed event payloads.`
            : "HMAC-signed event delivery with replay support.",
          connected: Boolean((webhooksQuery.data?.length ?? 0) > 0),
          statusLabel: canReadWebhooks ? `${webhooksQuery.data?.length ?? 0} endpoint(s)` : "Manage access",
          icon: Webhook,
          to: "/webhooks",
          cta: "Manage webhooks",
        },
        {
          name: "Accounting Exports (Xero / QuickBooks)",
          description: "Download RFC 4180 CSV or printable PDF statements from your ledger.",
          connected: true,
          statusLabel: "Ready",
          icon: FileSpreadsheet,
          to: "/tax-receipts",
          cta: "Export statements",
        },
      ],
    },
  ];

  return (
    <div className="page-wrap space-y-6">
      <PageHeader
        eyebrow="Integrations"
        title="Connected providers & developer ecosystem"
        description="Real-time server status for payment rails, global banking partners, FX feeds, virtual card issuers, API keys, and accounting exports."
        actions={
          <Link
            to="/developers"
            className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-slate-900 px-3 text-xs font-semibold text-white hover:bg-slate-800 dark:bg-emerald-600"
          >
            <Code2 className="h-3.5 w-3.5" />
            Developer portal
          </Link>
        }
      />

      <div className="space-y-6">
        {connectors.map((group) => (
          <section key={group.category} className="space-y-3">
            <h2 className="font-['Plus_Jakarta_Sans',sans-serif] text-sm font-bold text-slate-900 dark:text-slate-50">
              {group.category}
            </h2>
            <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
              {group.items.map((item) => {
                const Icon = item.icon;
                return (
                  <article
                    key={item.name}
                    className="flex flex-col justify-between rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900"
                  >
                    <div>
                      <div className="flex items-start justify-between gap-2">
                        <span className="flex h-9 w-9 items-center justify-center rounded-lg bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-200">
                          <Icon className="h-4 w-4" />
                        </span>
                        <span
                          className={`inline-flex items-center gap-1 text-[11px] font-semibold ${
                            item.connected
                              ? "text-emerald-700 dark:text-emerald-400"
                              : "text-slate-500 dark:text-slate-400"
                          }`}
                        >
                          {item.connected && <CheckCircle2 className="h-3.5 w-3.5" />}
                          {item.statusLabel}
                        </span>
                      </div>
                      <h3 className="mt-3 text-sm font-semibold text-slate-900 dark:text-slate-100">
                        {item.name}
                      </h3>
                      <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                        {item.description}
                      </p>
                    </div>
                    <div className="mt-4 border-t border-slate-100 pt-3 dark:border-slate-800">
                      <Link
                        to={item.to}
                        className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-700 hover:underline dark:text-emerald-400"
                      >
                        {item.cta}
                        <ArrowRight className="h-3 w-3" />
                      </Link>
                    </div>
                  </article>
                );
              })}
            </div>
          </section>
        ))}
      </div>
    </div>
  );
}
