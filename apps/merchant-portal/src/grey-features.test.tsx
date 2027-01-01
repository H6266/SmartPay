import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LiveCameraCapture } from "./components/kyc/LiveCameraCapture";
import { WalletBalanceProvider } from "./components/wallet/WalletBalanceContext";
import FinancialIntelligencePage from "./features/insights/FinancialIntelligencePage";
import InternationalFxPage from "./features/international/InternationalFxPage";
import PaymentRoutingPage from "./features/payments/PaymentRoutingPage";
import StatementsAndTaxPage from "./features/billing/StatementsAndTaxPage";
import SubscriptionsPage from "./features/billing/SubscriptionsPage";
import IntegrationsPage from "./features/settings/IntegrationsPage";
import SupportPage from "./features/settings/SupportPage";
import type { PortalSession } from "./api";
import { SessionContext } from "./session-context";
import { ThemeProvider } from "./theme-context";

const TEST_SESSION: PortalSession = {
  user: { email: "ops@smartpay.test", displayName: "Ama Mensah" },
  memberships: [
    { merchantId: "m-1", merchantName: "Accra Global Ltd", role: "owner" },
  ],
  selectedMerchantId: "m-1",
  scopes: [
    "payments:read",
    "payments:write",
    "transfers:read",
    "transfers:write",
    "api_keys:read",
    "webhooks:read",
    "identity:read",
    "identity:write",
  ],
  csrfToken: "csrf-test",
  environment: "sandbox",
};

const MOCK_WALLETS = [
  {
    id: "w-usd",
    walletNumber: "SPW-USD-1001",
    merchantId: "m-1",
    ownerType: "merchant",
    customerId: null,
    currency: "USD",
    label: "USD Operating",
    availableMinor: "250000",
    pendingMinor: "0",
    reservedMinor: "0",
    status: "active",
    isPrimary: true,
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
  },
  {
    id: "w-ghs",
    walletNumber: "SPW-GHS-1002",
    merchantId: "m-1",
    ownerType: "merchant",
    customerId: null,
    currency: "GHS",
    label: "GHS Treasury",
    availableMinor: "1500000",
    pendingMinor: "0",
    reservedMinor: "0",
    status: "active",
    isPrimary: false,
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
  },
];

const MOCK_LEDGER = [
  {
    id: "le-1",
    walletId: "w-usd",
    journalId: "j-1",
    entryType: "recharge",
    direction: "credit",
    amountMinor: "300000",
    balanceAfterMinor: "300000",
    currency: "USD",
    counterparty: "Client Deposit",
    rail: "bank_transfer",
    subProvider: "ach",
    description: "Initial funding",
    reference: "REF-1001",
    actorEmail: "ops@smartpay.test",
    createdAt: new Date().toISOString(),
  },
  {
    id: "le-2",
    walletId: "w-usd",
    journalId: "j-2",
    entryType: "transfer_out",
    direction: "debit",
    amountMinor: "50000",
    balanceAfterMinor: "250000",
    currency: "USD",
    counterparty: "Vendor Payout",
    rail: "smartpay_wallet",
    subProvider: "internal_ledger",
    description: "Monthly contractor payout",
    reference: "REF-1002",
    actorEmail: "ops@smartpay.test",
    createdAt: new Date().toISOString(),
  },
];

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function renderWithProviders(ui: React.ReactElement, initialEntry = "/") {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return render(
    <ThemeProvider>
      <QueryClientProvider client={queryClient}>
        <SessionContext.Provider value={TEST_SESSION}>
          <WalletBalanceProvider>
            <MemoryRouter initialEntries={[initialEntry]}>{ui}</MemoryRouter>
          </WalletBalanceProvider>
        </SessionContext.Provider>
      </QueryClientProvider>
    </ThemeProvider>
  );
}

describe("Grey-style SmartPay workspace features", () => {
  beforeEach(() => {
    window.localStorage.clear();
    window.sessionStorage.clear();
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url === "/api/wallets") return jsonResponse({ wallets: MOCK_WALLETS });
        if (url.startsWith("/api/wallets/ledger")) return jsonResponse({ entries: MOCK_LEDGER });
        if (url === "/api/wallets/fx/rates") {
          return jsonResponse({
            baseCurrency: "USD",
            spreadBps: 50,
            mode: "indicative",
            ratesPerUsd: { USD: 1, EUR: 0.92, GBP: 0.79, GHS: 15.2, NGN: 1580, KES: 129.5, UGX: 3720, ZAR: 18.4 },
            globalAccountPartnerConfigured: false,
            cardIssuingPartnerConfigured: false,
            updatedAt: new Date().toISOString(),
          });
        }
        if (url === "/api/wallets/fx/quote") {
          return jsonResponse({
            quote: {
              sourceCurrency: "USD",
              targetCurrency: "GHS",
              sourceAmountMinor: "10000",
              rateText: "15.200000",
              feeMinor: "50",
              targetAmountMinor: "151240",
            },
          });
        }
        if (url === "/api/wallets/fx/history") return jsonResponse({ conversions: [] });
        if (url === "/api/rails") {
          return jsonResponse({
            rails: [
              {
                id: "smartpay_wallet",
                label: "SmartPay Wallet",
                shortLabel: "SmartPay Wallet",
                description: "Instant internal ledger transfers",
                supportsRecharge: false,
                supportsPayout: true,
                supportsCheckout: true,
                mode: "live",
                subProviders: [
                  { id: "internal_ledger", label: "SmartPay Instant Balance", region: "Internal Ledger", feeBps: 0, settlementHint: "Real-time" },
                ],
              },
              {
                id: "mobile_money",
                label: "Mobile Money",
                shortLabel: "Mobile Money",
                description: "Regional mobile money rails",
                supportsRecharge: true,
                supportsPayout: true,
                supportsCheckout: true,
                mode: "sandbox",
                subProviders: [
                  { id: "mtn_momo", label: "MTN MoMo", region: "GH / UG / NG", feeBps: 120, settlementHint: "Under 1 minute" },
                ],
              },
            ],
          });
        }
        if (url === "/api/invoices/summary") {
          return jsonResponse({
            summary: {
              totalCount: 4,
              draftCount: 0,
              openCount: 1,
              overdueCount: 0,
              paidCount: 3,
              voidCount: 0,
              collectionRatePct: 75,
              byCurrency: [],
            },
          });
        }
        if (url === "/api/invoices") return jsonResponse({ invoices: [] });
        if (url === "/api/customers") return jsonResponse({ customers: [] });
        if (url === "/api/merchants/summary" || url === "/merchant/summary") {
          return jsonResponse({ currencies: [] });
        }
        if (url.startsWith("/transactions")) return jsonResponse({ transactions: [] });
        if (url === "/api-keys") return jsonResponse({ apiKeys: [] });
        if (url === "/webhooks") return jsonResponse({ endpoints: [] });
        return jsonResponse({});
      })
    );
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("renders InternationalFxPage FX converter, Global Accounts, and Virtual Cards honestly", async () => {
    renderWithProviders(<InternationalFxPage initialTab="fx" />, "/international");
    expect(await screen.findByRole("heading", { name: "Global accounts, FX & cards" })).toBeInTheDocument();
    expect(await screen.findByText("Reference FX rates")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /Global Accounts/i }));
    expect(await screen.findByText("US Dollar Account (ACH & Wire)")).toBeInTheDocument();
    expect(screen.getAllByText("Pending BaaS partner").length).toBeGreaterThan(0);

    fireEvent.click(screen.getByRole("button", { name: /Virtual Cards/i }));
    expect(await screen.findByText("Virtual card issuing & spending controls")).toBeInTheDocument();
  });

  it("shows camera unavailable fallback honestly in LiveCameraCapture", async () => {
    vi.stubGlobal("navigator", {
      ...navigator,
      mediaDevices: undefined,
    });
    render(
      <LiveCameraCapture
        mode="document"
        captured={null}
        onCapture={vi.fn()}
        onClear={vi.fn()}
        allowPdf={true}
      />
    );
    fireEvent.click(screen.getByRole("button", { name: "Scan with camera" }));
    expect(
      await screen.findByText(/Camera access is not available in this browser/i)
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Upload image or PDF" })).toBeInTheDocument();
  });

  it("computes real period totals on Statements & Tax page", async () => {
    renderWithProviders(<StatementsAndTaxPage />, "/tax-receipts");
    expect(await screen.findByRole("heading", { name: "Account statements & receipts" })).toBeInTheDocument();
    expect(await screen.findByText("+300,000")).toBeInTheDocument();
    expect(await screen.findByText("-50,000")).toBeInTheDocument();
  });

  it("computes live cash-flow and collection rate on Financial Intelligence page", async () => {
    renderWithProviders(<FinancialIntelligencePage />, "/financial-intelligence");
    expect(await screen.findByRole("heading", { name: "Cash-flow & revenue insights" })).toBeInTheDocument();
    expect(await screen.findByText("75.0%")).toBeInTheDocument();
  });

  it("filters live payment rails on Payment Methods & Routing page", async () => {
    renderWithProviders(<PaymentRoutingPage />, "/routing");
    expect(await screen.findByText("SmartPay Wallet")).toBeInTheDocument();
    expect(await screen.findByText("MTN MoMo")).toBeInTheDocument();

    fireEvent.change(screen.getByPlaceholderText(/Search MoMo/i), { target: { value: "MoMo" } });
    await waitFor(() => {
      expect(screen.queryByText("SmartPay Wallet")).not.toBeInTheDocument();
    });
    expect(screen.getByText("MTN MoMo")).toBeInTheDocument();
  });

  it("renders Subscriptions, Integrations, and Support pages cleanly", async () => {
    const { unmount } = renderWithProviders(<SubscriptionsPage />, "/subscriptions");
    expect(await screen.findByRole("heading", { name: "Subscriptions & recurring billing" })).toBeInTheDocument();
    unmount();

    const intRender = renderWithProviders(<IntegrationsPage />, "/integrations");
    expect(await screen.findByRole("heading", { name: "Connected providers & developer ecosystem" })).toBeInTheDocument();
    expect(await screen.findByText("SmartPay Atomic Ledger")).toBeInTheDocument();
    intRender.unmount();

    renderWithProviders(<SupportPage />, "/support");
    expect(await screen.findByRole("heading", { name: "Support center & diagnostics" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /How is FX conversion pricing calculated/i }));
    expect(await screen.findByText(/transparent 0.50% spread fee/i)).toBeInTheDocument();
  });
});
