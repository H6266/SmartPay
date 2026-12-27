export const SMARTPAY_TAGLINE = "Seamless Payments, Smarter Control";

interface SmartPayLogoProps {
  size?: "sm" | "md" | "lg" | "xl";
  variant?: "light" | "dark";
  layout?: "horizontal" | "stacked";
  markOnly?: boolean;
  showTagline?: boolean;
  accent?: "emerald" | "cyan";
  className?: string;
}

const MARK_SIZES = {
  sm: "h-7 w-7 rounded-[5px]",
  md: "h-9 w-9 rounded-[6px]",
  lg: "h-12 w-12 rounded-[7px]",
  xl: "h-16 w-16 rounded-[8px]",
} as const;

const TEXT_SIZES = {
  sm: "text-[16px]",
  md: "text-[19px]",
  lg: "text-[26px]",
  xl: "text-[34px]",
} as const;

const TAGLINE_SIZES = {
  sm: "text-[10px] tracking-[0.12em]",
  md: "text-[10.5px] tracking-[0.14em]",
  lg: "text-[11px] tracking-[0.15em]",
  xl: "text-[11.5px] tracking-[0.16em]",
} as const;

export function SmartPayMonogram({
  size = "md",
  variant = "light",
  accent = "emerald",
  className = "",
}: {
  size?: "sm" | "md" | "lg" | "xl";
  variant?: "light" | "dark";
  accent?: "emerald" | "cyan";
  className?: string;
}) {
  const frameClass =
    variant === "light"
      ? "bg-[#0B1220] border border-[#0B1220] dark:bg-white dark:border-white"
      : "bg-white border border-white/20";

  const sStrokeClass =
    variant === "light"
      ? "stroke-white dark:stroke-[#0B1220]"
      : "stroke-[#0B1220]";

  const pStroke = accent === "cyan" ? "#0891B2" : "#059669";
  const pStrokeDark = accent === "cyan" ? "#22D3EE" : "#10B981";

  return (
    <span
      className={`inline-grid shrink-0 place-items-center overflow-hidden ${MARK_SIZES[size]} ${frameClass} ${className}`}
      aria-hidden="true"
    >
      <svg
        viewBox="0 0 44 44"
        className="h-full w-full"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
      >
        <path
          d="M19.5 12.5H9.5V21.5H19.5V31.5H9.5"
          className={sStrokeClass}
          strokeWidth="3.3"
          strokeLinecap="square"
          strokeLinejoin="miter"
        />
        <path
          d="M25.5 31.5V12.5H34.5V21.5H25.5"
          stroke={variant === "light" ? pStrokeDark : pStroke}
          strokeWidth="3.3"
          strokeLinecap="square"
          strokeLinejoin="miter"
        />
      </svg>
    </span>
  );
}

export function SmartPayLogo({
  size = "md",
  variant = "light",
  layout = "horizontal",
  markOnly = false,
  showTagline = false,
  accent = "emerald",
  className = "",
}: SmartPayLogoProps) {
  const wordmarkClass =
    variant === "light"
      ? "text-[#0B1220] dark:text-slate-50"
      : "text-white";

  const accentTextClass =
    accent === "cyan"
      ? variant === "light"
        ? "text-[#0891B2] dark:text-cyan-400"
        : "text-cyan-400"
      : variant === "light"
        ? "text-[#059669] dark:text-emerald-400"
        : "text-emerald-400";

  const taglineClass =
    variant === "light"
      ? "text-slate-500 dark:text-slate-400"
      : "text-slate-300/80";

  const ruleClass =
    variant === "light"
      ? "bg-slate-200 dark:bg-slate-700"
      : "bg-white/20";

  if (markOnly) {
    return (
      <span className={`inline-flex shrink-0 items-center select-none ${className}`} aria-label="SmartPay">
        <SmartPayMonogram size={size} variant={variant} accent={accent} />
      </span>
    );
  }

  if (layout === "stacked") {
    return (
      <span className={`inline-flex flex-col items-start gap-3 select-none ${className}`}>
        <span className="inline-flex items-center gap-3.5">
          <SmartPayMonogram size={size} variant={variant} accent={accent} />
          <span
            className={`font-['Plus_Jakarta_Sans',sans-serif] font-extrabold tracking-[-0.035em] leading-none whitespace-nowrap ${TEXT_SIZES[size]} ${wordmarkClass}`}
          >
            Smart<span className={accentTextClass}>Pay</span>
          </span>
        </span>
        {showTagline ? (
          <span className="flex items-center gap-2.5">
            <span className={`h-px w-6 shrink-0 ${ruleClass}`} aria-hidden="true" />
            <span className={`font-medium uppercase leading-none ${TAGLINE_SIZES[size]} ${taglineClass}`}>
              {SMARTPAY_TAGLINE}
            </span>
          </span>
        ) : null}
      </span>
    );
  }

  return (
    <span className={`inline-flex shrink-0 items-center gap-2.5 select-none ${className}`}>
      <SmartPayMonogram size={size} variant={variant} accent={accent} />
      <span className="inline-flex flex-col justify-center">
        <span
          className={`font-['Plus_Jakarta_Sans',sans-serif] font-extrabold tracking-[-0.03em] leading-none whitespace-nowrap ${TEXT_SIZES[size]} ${wordmarkClass}`}
        >
          Smart<span className={accentTextClass}>Pay</span>
        </span>
        {showTagline ? (
          <span className={`mt-1 font-medium uppercase leading-none whitespace-nowrap ${TAGLINE_SIZES[size]} ${taglineClass}`}>
            {SMARTPAY_TAGLINE}
          </span>
        ) : null}
      </span>
    </span>
  );
}
