import {
  ArrowLeftRight,
  ChevronDown,
  Eye,
  EyeOff,
  PlusCircle,
  Wallet,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { formatMinorUnits } from "../../format";
import { useWalletBalance } from "./WalletBalanceContext";

export function maskAmount(formatted: string, hidden: boolean): string {
  return hidden ? "••••••" : formatted;
}

export function HeaderBalanceWidget() {
  const {
    merchantWallets,
    selectedWallet,
    setSelectedWalletId,
    balancesHidden,
    toggleBalancesHidden,
    isLoading,
  } = useWalletBalance();

  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    function handleClickOutside(event: MouseEvent) {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setOpen(false);
      }
    }
    if (open) {
      document.addEventListener("mousedown", handleClickOutside);
      return () => document.removeEventListener("mousedown", handleClickOutside);
    }
  }, [open]);

  if (!selectedWallet && !isLoading) return null;

  const displayCurrency = selectedWallet?.currency ?? "USD";
  const displayAmount = selectedWallet
    ? maskAmount(formatMinorUnits(selectedWallet.availableMinor), balancesHidden)
    : "—";

  return (
    <div ref={containerRef} className="relative flex shrink-0 items-center">
      <div className="flex h-8 items-center divide-x divide-slate-200 overflow-hidden rounded-[5px] border border-slate-200 bg-white dark:divide-slate-700/80 dark:border-slate-700 dark:bg-slate-900">
        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          aria-expanded={open}
          aria-haspopup="menu"
          title="Switch wallet currency"
          className="flex h-full items-center gap-1.5 px-2.5 text-[12px] font-medium text-[#0B1220] transition hover:bg-slate-50 dark:text-slate-100 dark:hover:bg-slate-800/80"
        >
          <Wallet size={13} className="text-[#059669] dark:text-emerald-400" strokeWidth={2} />
          <span className="font-mono text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
            {displayCurrency}
          </span>
          <span className="font-mono text-[12px] font-semibold tabular-nums text-[#0B1220] dark:text-slate-50">
            {displayAmount}
          </span>
          <ChevronDown size={13} className="text-slate-400" />
        </button>

        <button
          type="button"
          onClick={toggleBalancesHidden}
          aria-label={balancesHidden ? "Show wallet balance" : "Hide wallet balance"}
          title={balancesHidden ? "Show balances" : "Hide balances"}
          className="flex h-full w-8 items-center justify-center text-slate-500 transition hover:bg-slate-50 hover:text-[#0B1220] dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-slate-100"
        >
          {balancesHidden ? <Eye size={14} /> : <EyeOff size={14} />}
        </button>
      </div>

      {open && (
        <div
          role="menu"
          aria-label="Wallet balances"
          className="absolute right-0 top-10 z-50 w-72 overflow-hidden rounded-[6px] border border-slate-200 bg-white shadow-lg dark:border-slate-700 dark:bg-slate-900"
        >
          <div className="flex items-center justify-between border-b border-slate-200 px-3.5 py-2.5 dark:border-slate-800">
            <div>
              <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                SmartPay Wallets
              </p>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                {merchantWallets.length} active currency account{merchantWallets.length === 1 ? "" : "s"}
              </p>
            </div>
            <button
              type="button"
              onClick={toggleBalancesHidden}
              className="inline-flex items-center gap-1 rounded-[4px] border border-slate-200 px-2 py-1 text-[11px] font-medium text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
            >
              {balancesHidden ? <Eye size={12} /> : <EyeOff size={12} />}
              {balancesHidden ? "Show" : "Hide"}
            </button>
          </div>

          <div className="max-h-60 divide-y divide-slate-100 overflow-y-auto dark:divide-slate-800/80">
            {merchantWallets.map((w) => {
              const active = w.id === selectedWallet?.id;
              return (
                <button
                  key={w.id}
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setSelectedWalletId(w.id);
                    setOpen(false);
                  }}
                  className={`flex w-full items-start justify-between px-3.5 py-2.5 text-left transition hover:bg-slate-50 dark:hover:bg-slate-800/60 ${
                    active ? "bg-emerald-50/60 dark:bg-emerald-950/20" : ""
                  }`}
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <span className="font-mono text-[11px] font-semibold text-[#0B1220] dark:text-slate-100">
                        {w.currency}
                      </span>
                      <span className="truncate text-[11px] text-slate-500 dark:text-slate-400">
                        {w.label}
                      </span>
                    </div>
                    <p className="mt-0.5 font-mono text-[10px] text-slate-400 tabular-nums">
                      Pending {maskAmount(formatMinorUnits(w.pendingMinor), balancesHidden)} · Reserve{" "}
                      {maskAmount(formatMinorUnits(w.reservedMinor), balancesHidden)}
                    </p>
                  </div>
                  <span className="ml-2 shrink-0 font-mono text-[12px] font-semibold tabular-nums text-[#0B1220] dark:text-slate-50">
                    {maskAmount(formatMinorUnits(w.availableMinor), balancesHidden)}
                  </span>
                </button>
              );
            })}
          </div>

          <div className="grid grid-cols-2 divide-x divide-slate-200 border-t border-slate-200 bg-[#F7F8FA] dark:divide-slate-800 dark:border-slate-800 dark:bg-slate-950/60">
            <Link
              to="/wallets/recharge"
              onClick={() => setOpen(false)}
              className="flex items-center justify-center gap-1.5 py-2.5 text-[12px] font-semibold text-[#059669] transition hover:bg-white dark:text-emerald-400 dark:hover:bg-slate-900"
            >
              <PlusCircle size={13} />
              Recharge
            </Link>
            <Link
              to="/wallets/transfers"
              onClick={() => setOpen(false)}
              className="flex items-center justify-center gap-1.5 py-2.5 text-[12px] font-semibold text-[#0B1220] transition hover:bg-white dark:text-slate-100 dark:hover:bg-slate-900"
            >
              <ArrowLeftRight size={13} />
              Transfer
            </Link>
          </div>
        </div>
      )}
    </div>
  );
}
