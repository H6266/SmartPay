import type { ReactNode } from "react";
import { Link } from "react-router-dom";
import { SmartPayLogo } from "../ui/SmartPayLogo";
import { ThemeToggleButton } from "../../theme-context";

interface AuthSplitShellProps {
  ariaLabel: string;
  children: ReactNode;
  footer?: ReactNode;
  kicker?: string;
  headline?: ReactNode;
  description?: string;
}

export function AuthSplitShell({
  ariaLabel,
  children,
  footer,
  kicker = "Institutional Payment Infrastructure",
  headline = (
    <>
      Precision payments built for <span>trust &amp; control.</span>
    </>
  ),
  description = "Multi-rail checkout, deterministic risk controls, atomic double-entry ledger, and dual-control approvals inside one structured workspace.",
}: AuthSplitShellProps) {
  return (
    <main className="sp-auth-shell" aria-label={ariaLabel}>
      <aside className="sp-auth-visual" aria-hidden="true">
        <div className="sp-auth-scrim" />

        <div className="sp-auth-visual-top">
          <Link to="/" className="pointer-events-auto inline-flex">
            <SmartPayLogo size="md" layout="stacked" variant="dark" showTagline />
          </Link>
        </div>

        <div className="sp-auth-visual-body">
          <span className="sp-auth-visual-kicker">{kicker}</span>
          <h2>{headline}</h2>
          <p>{description}</p>
          <div className="sp-auth-rails">
            Cards &nbsp;·&nbsp; Mobile Money &nbsp;·&nbsp; Bank Transfer &nbsp;·&nbsp; USSD &nbsp;·&nbsp; QR &nbsp;·&nbsp; Tap
          </div>
        </div>

        <div className="sp-auth-visual-footer">
          <span>SmartPay Platform</span>
          <span>Encrypted TLS · Double-Entry Ledger · RBAC</span>
        </div>
      </aside>

      <section className="sp-auth-main">
        <div className="sp-auth-topbar">
          <Link to="/" className="sp-auth-mobile-brand" aria-label="SmartPay Home">
            <SmartPayLogo size="sm" variant="light" />
          </Link>
          <div className="sp-auth-topbar-right">
            <Link
              to="/"
              className="mr-1 text-[12.5px] font-medium text-slate-500 transition hover:text-[#0B1220] dark:text-slate-400 dark:hover:text-white"
            >
              Back to home
            </Link>
            <ThemeToggleButton className="h-8 w-8 rounded-[5px]" />
          </div>
        </div>

        <div className="sp-auth-card">{children}</div>
        {footer}
      </section>
    </main>
  );
}
