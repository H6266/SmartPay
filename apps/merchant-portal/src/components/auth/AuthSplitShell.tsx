import { useEffect, useState, type ReactNode } from "react";
import { Check, ChevronLeft, ChevronRight, Pause, Play } from "lucide-react";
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
  activeStep?: 1 | 2 | 3;
}

interface ShowcaseSlide {
  src: string;
  tag: string;
  titleStart: string;
  titleAccent: string;
  caption: string;
  alt: string;
  objectPosition?: string;
}

const SLIDE_DURATION_MS = 5500;

const SHOWCASE_SLIDES: readonly ShowcaseSlide[] = [
  {
    src: "/images/money_falling.jpg",
    tag: "Money in motion",
    titleStart: "Value flows across ",
    titleAccent: "every border.",
    caption: "Instant multi-currency settlements built for fast-moving businesses.",
    alt: "Banknotes gently drifting through warm golden sunbeams",
    objectPosition: "center center",
  },
  {
    src: "/images/counting_under_tree.jpg",
    tag: "Calm control",
    titleStart: "Track every balance, ",
    titleAccent: "wherever you rest.",
    caption: "Real-time ledger clarity from your phone — no spreadsheets or guesswork.",
    alt: "Smiling entrepreneur counting banknotes beneath a sunlit shade tree",
    objectPosition: "center 22%",
  },
  {
    src: "/images/market_vendor.jpg",
    tag: "Market ready",
    titleStart: "Accept payments at ",
    titleAccent: "every stall.",
    caption: "Mobile Money, QR, tap, and cards settling straight into one wallet.",
    alt: "Market vendor accepting a contactless smartphone payment",
    objectPosition: "center 20%",
  },
  {
    src: "/images/coffee_freelancer.jpg",
    tag: "Remote & global",
    titleStart: "Get paid in USD, GBP ",
    titleAccent: "& EUR anywhere.",
    caption: "Freelance, SaaS, and agency invoices with instant FX conversion.",
    alt: "Freelancer checking global payment notifications at a rooftop cafe",
    objectPosition: "center 25%",
  },
  {
    src: "/images/global_skyline.jpg",
    tag: "Global corridors",
    titleStart: "One treasury for ",
    titleAccent: "local & global rails.",
    caption: "USD, EUR, GBP, GHS, NGN, KES, UGX & ZAR live across local and global rails.",
    alt: "Modern glass financial towers overlooking a twilight coastal skyline",
    objectPosition: "center 40%",
  },
  {
    src: "/images/family_celebration.jpg",
    tag: "Everyday trust",
    titleStart: "Built for real life, ",
    titleAccent: "protected always.",
    caption: "Live ID verification, AES-256-GCM encryption, and step-up MFA.",
    alt: "Smiling couple checking their phone outside a neighborhood boutique",
    objectPosition: "center 22%",
  },
];

interface CurrencyItem {
  code: string;
  symbol: string;
  name: string;
  live?: boolean;
}

const CURRENCY_ROW_ONE: readonly CurrencyItem[] = [
  { code: "USD", symbol: "$", name: "US Dollar", live: true },
  { code: "EUR", symbol: "€", name: "Euro", live: true },
  { code: "GBP", symbol: "£", name: "British Pound", live: true },
  { code: "GHS", symbol: "₵", name: "Ghanaian Cedi", live: true },
  { code: "NGN", symbol: "₦", name: "Nigerian Naira", live: true },
  { code: "KES", symbol: "KSh", name: "Kenyan Shilling", live: true },
  { code: "UGX", symbol: "USh", name: "Ugandan Shilling", live: true },
  { code: "ZAR", symbol: "R", name: "South African Rand", live: true },
  { code: "XOF", symbol: "CFA", name: "West African Franc" },
  { code: "XAF", symbol: "FCFA", name: "Central African Franc" },
  { code: "EGP", symbol: "E£", name: "Egyptian Pound" },
  { code: "MAD", symbol: "DH", name: "Moroccan Dirham" },
  { code: "TZS", symbol: "TSh", name: "Tanzanian Shilling" },
  { code: "RWF", symbol: "FRw", name: "Rwandan Franc" },
  { code: "ZMW", symbol: "ZK", name: "Zambian Kwacha" },
  { code: "BWP", symbol: "P", name: "Botswana Pula" },
  { code: "ETB", symbol: "Br", name: "Ethiopian Birr" },
  { code: "MUR", symbol: "₨", name: "Mauritian Rupee" },
];

const CURRENCY_ROW_TWO: readonly CurrencyItem[] = [
  { code: "CAD", symbol: "C$", name: "Canadian Dollar" },
  { code: "AUD", symbol: "A$", name: "Australian Dollar" },
  { code: "JPY", symbol: "¥", name: "Japanese Yen" },
  { code: "CHF", symbol: "Fr", name: "Swiss Franc" },
  { code: "CNY", symbol: "¥", name: "Chinese Yuan" },
  { code: "INR", symbol: "₹", name: "Indian Rupee" },
  { code: "AED", symbol: "د.إ", name: "UAE Dirham" },
  { code: "SAR", symbol: "﷼", name: "Saudi Riyal" },
  { code: "QAR", symbol: "QR", name: "Qatari Riyal" },
  { code: "BRL", symbol: "R$", name: "Brazilian Real" },
  { code: "MXN", symbol: "Mex$", name: "Mexican Peso" },
  { code: "SGD", symbol: "S$", name: "Singapore Dollar" },
  { code: "HKD", symbol: "HK$", name: "Hong Kong Dollar" },
  { code: "NZD", symbol: "NZ$", name: "New Zealand Dollar" },
  { code: "KRW", symbol: "₩", name: "South Korean Won" },
  { code: "SEK", symbol: "kr", name: "Swedish Krona" },
  { code: "NOK", symbol: "kr", name: "Norwegian Krone" },
  { code: "PLN", symbol: "zł", name: "Polish Zloty" },
  { code: "TRY", symbol: "₺", name: "Turkish Lira" },
  { code: "PHP", symbol: "₱", name: "Philippine Peso" },
];

interface FloatingGlyph {
  symbol: string;
  left: string;
  top: string;
  size: string;
  delay: string;
  duration: string;
}

const FLOATING_GLYPHS: readonly FloatingGlyph[] = [
  { symbol: "$", left: "8%", top: "24%", size: "34px", delay: "0s", duration: "11s" },
  { symbol: "₵", left: "82%", top: "20%", size: "38px", delay: "-2s", duration: "13s" },
  { symbol: "€", left: "26%", top: "38%", size: "28px", delay: "-4s", duration: "12s" },
  { symbol: "£", left: "71%", top: "34%", size: "30px", delay: "-1.5s", duration: "14s" },
  { symbol: "₦", left: "14%", top: "52%", size: "36px", delay: "-6s", duration: "12.5s" },
  { symbol: "¥", left: "88%", top: "46%", size: "32px", delay: "-3s", duration: "10.5s" },
  { symbol: "₹", left: "48%", top: "28%", size: "26px", delay: "-5s", duration: "13.5s" },
  { symbol: "₩", left: "60%", top: "50%", size: "28px", delay: "-7s", duration: "11.5s" },
  { symbol: "R", left: "36%", top: "58%", size: "24px", delay: "-2.5s", duration: "15s" },
  { symbol: "₺", left: "78%", top: "58%", size: "25px", delay: "-8s", duration: "12s" },
];

const ONBOARDING_STEPS = [
  { step: 1, title: "Create account", detail: "Email or verified SSO" },
  { step: 2, title: "Business profile", detail: "Country & entity type" },
  { step: 3, title: "Live verification", detail: "ID scan & selfie check" },
] as const;

function prefersReducedMotion(): boolean {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
    return false;
  }
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

export function AuthSplitShell({
  ariaLabel,
  children,
  footer,
  activeStep,
}: AuthSplitShellProps) {
  const [activeIndex, setActiveIndex] = useState(0);
  const [isPaused, setIsPaused] = useState(() => prefersReducedMotion());
  const [isHovered, setIsHovered] = useState(false);

  const slideCount = SHOWCASE_SLIDES.length;
  const activeSlide = SHOWCASE_SLIDES[activeIndex];
  const autoplayActive = !isPaused && !isHovered;

  useEffect(() => {
    if (!autoplayActive) return;
    const timer = window.setInterval(() => {
      setActiveIndex((prev) => (prev + 1) % slideCount);
    }, SLIDE_DURATION_MS);
    return () => window.clearInterval(timer);
  }, [autoplayActive, slideCount]);

  function handleSelect(index: number) {
    setActiveIndex((index + slideCount) % slideCount);
  }

  function handlePrev() {
    setActiveIndex((prev) => (prev - 1 + slideCount) % slideCount);
  }

  function handleNext() {
    setActiveIndex((prev) => (prev + 1) % slideCount);
  }

  const counterLabel = `${String(activeIndex + 1).padStart(2, "0")} / ${String(slideCount).padStart(2, "0")}`;

  return (
    <main className="sp-auth-shell" aria-label={ariaLabel}>
      <aside
        className="sp-auth-visual"
        aria-label="SmartPay visual showcase"
        aria-roledescription="carousel"
        onMouseEnter={() => setIsHovered(true)}
        onMouseLeave={() => setIsHovered(false)}
      >
        <div className="sp-auth-bg-layer">
          {SHOWCASE_SLIDES.map((slide, idx) => {
            const isActive = idx === activeIndex;
            return (
              <img
                key={slide.src}
                src={slide.src}
                alt={isActive ? slide.alt : ""}
                aria-hidden={!isActive}
                loading={idx === 0 ? "eager" : "lazy"}
                decoding="async"
                style={{ objectPosition: slide.objectPosition ?? "center center" }}
                className={`sp-auth-bg-image ${isActive ? "is-active" : ""}`}
              />
            );
          })}
        </div>

        <div className="sp-auth-scrim" aria-hidden="true" />

        <div className={`sp-currency-atmosphere ${autoplayActive ? "" : "is-paused"}`} aria-hidden="true">
          {FLOATING_GLYPHS.map((glyph) => (
            <span
              key={`${glyph.symbol}-${glyph.left}`}
              className="sp-currency-glyph"
              style={{
                left: glyph.left,
                top: glyph.top,
                fontSize: glyph.size,
                animationDelay: glyph.delay,
                animationDuration: glyph.duration,
              }}
            >
              {glyph.symbol}
            </span>
          ))}
        </div>

        <div className="sp-auth-visual-top">
          <Link to="/" className="pointer-events-auto inline-flex">
            <SmartPayLogo size="md" layout="stacked" variant="dark" showTagline />
          </Link>

          <div className="sp-showcase-controls" role="group" aria-label="Showcase controls">
            <span className="sp-showcase-counter" aria-live="off">
              {counterLabel}
            </span>
            <button
              type="button"
              className="sp-showcase-ctrl-btn"
              onClick={handlePrev}
              aria-label="Previous showcase slide"
            >
              <ChevronLeft size={15} />
            </button>
            <button
              type="button"
              className="sp-showcase-ctrl-btn"
              onClick={() => setIsPaused((prev) => !prev)}
              aria-label={isPaused ? "Resume slideshow" : "Pause slideshow"}
              aria-pressed={isPaused}
            >
              {isPaused ? <Play size={13} /> : <Pause size={13} />}
            </button>
            <button
              type="button"
              className="sp-showcase-ctrl-btn"
              onClick={handleNext}
              aria-label="Next showcase slide"
            >
              <ChevronRight size={15} />
            </button>
          </div>
        </div>

        <div className="sp-auth-visual-spacer" aria-hidden="true" />

        <div className="sp-auth-visual-bottom">
          <div
            key={activeSlide.src}
            className="sp-showcase-caption"
            aria-live={autoplayActive ? "off" : "polite"}
          >
            <span className="sp-auth-visual-kicker">{activeSlide.tag}</span>
            <h2>
              {activeSlide.titleStart}
              <span>{activeSlide.titleAccent}</span>
            </h2>
            <p>{activeSlide.caption}</p>
          </div>

          {activeStep && (
            <ol className="sp-auth-journey">
              {ONBOARDING_STEPS.map((item) => {
                const done = item.step < activeStep;
                const current = item.step === activeStep;
                return (
                  <li
                    key={item.step}
                    className={[
                      "sp-auth-journey-item",
                      current ? "is-current" : "",
                      done ? "is-done" : "",
                    ]
                      .filter(Boolean)
                      .join(" ")}
                  >
                    <span className="sp-auth-journey-index">
                      {done ? <Check size={12} strokeWidth={3} /> : item.step}
                    </span>
                    <div>
                      <strong>{item.title}</strong>
                      <span>{item.detail}</span>
                    </div>
                  </li>
                );
              })}
            </ol>
          )}

          <div
            className={`sp-currency-ribbon ${autoplayActive ? "" : "is-paused"}`}
            aria-label="Featured global currencies"
          >
            <div className="sp-currency-ribbon-track is-left">
              {[...CURRENCY_ROW_ONE, ...CURRENCY_ROW_ONE].map((item, idx) => (
                <span
                  key={`r1-${item.code}-${idx}`}
                  className={`sp-currency-item ${item.live ? "is-live" : ""}`}
                  title={item.live ? `${item.name} — live wallet` : `${item.name} corridor`}
                >
                  {item.live && <i className="sp-currency-dot" aria-hidden="true" />}
                  <span className="sp-currency-sym">{item.symbol}</span>
                  <span className="sp-currency-code">{item.code}</span>
                </span>
              ))}
            </div>
            <div className="sp-currency-ribbon-track is-right">
              {[...CURRENCY_ROW_TWO, ...CURRENCY_ROW_TWO].map((item, idx) => (
                <span
                  key={`r2-${item.code}-${idx}`}
                  className="sp-currency-item"
                  title={`${item.name} corridor`}
                >
                  <span className="sp-currency-sym">{item.symbol}</span>
                  <span className="sp-currency-code">{item.code}</span>
                </span>
              ))}
            </div>
          </div>

          <div
            className={`sp-showcase-strip ${autoplayActive ? "is-playing" : "is-paused"}`}
            role="tablist"
            aria-label="Choose a SmartPay story scene"
          >
            {SHOWCASE_SLIDES.map((slide, idx) => {
              const isActive = idx === activeIndex;
              return (
                <button
                  key={slide.src}
                  type="button"
                  role="tab"
                  aria-selected={isActive}
                  aria-label={`Slide ${idx + 1}: ${slide.tag}`}
                  className={`sp-showcase-thumb ${isActive ? "is-active" : ""}`}
                  onClick={() => handleSelect(idx)}
                >
                  <img
                    src={slide.src}
                    alt=""
                    loading="lazy"
                    decoding="async"
                    style={{ objectPosition: slide.objectPosition ?? "center center" }}
                  />
                  {isActive && (
                    <span
                      key={`${activeIndex}-${autoplayActive ? "run" : "hold"}`}
                      className="sp-showcase-progress"
                      aria-hidden="true"
                    />
                  )}
                </button>
              );
            })}
          </div>

          <div className="sp-auth-visual-footer">
            <span>SmartPay Platform · 38 Global Corridors</span>
            <span>8 Live Wallets · TLS 1.3 · Double-Entry Ledger</span>
          </div>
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
              className="whitespace-nowrap text-[12.5px] font-medium text-slate-600 transition hover:text-slate-950 dark:text-slate-400 dark:hover:text-white"
            >
              Back to home
            </Link>
            <ThemeToggleButton className="h-9 w-9 rounded-lg" />
          </div>
        </div>

        <div className="sp-auth-content">
          <div className="sp-auth-card">{children}</div>
          {footer}
        </div>
      </section>
    </main>
  );
}
