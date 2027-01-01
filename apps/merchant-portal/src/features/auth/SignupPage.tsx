import { useState } from "react";
import { ArrowRight, Check, Circle, Globe, Lock, Mail, UserRound } from "lucide-react";
import { Link, useNavigate } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";
import {
  clearPendingLink,
  getPendingLinkState,
  signInWithSocialProvider,
  signUpWithEmailPassword,
  SmartPayAuthError,
  SOCIAL_PROVIDER_LABELS,
  type PendingAccountLink,
  type SmartPaySocialProviderId,
} from "../../lib/firebase";
import { AuthSplitShell } from "../../components/auth/AuthSplitShell";
import { SocialAuthSection } from "../../components/auth/SocialAuthSection";
import {
  useAuthProviders,
  type ResolvedSocialProvider,
} from "../../components/auth/useAuthProviders";
import { getPublicAuthLinks } from "./auth-links";
import "./auth.css";

interface SignupPageProps {
  onLogin: () => void;
}

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const ONBOARDING_COUNTRY_KEY = "smartpay_signup_country";

export const SUPPORTED_COUNTRIES = [
  { code: "GH", name: "Ghana", currency: "GHS" },
  { code: "NG", name: "Nigeria", currency: "NGN" },
  { code: "KE", name: "Kenya", currency: "KES" },
  { code: "ZA", name: "South Africa", currency: "ZAR" },
  { code: "UG", name: "Uganda", currency: "UGX" },
  { code: "GB", name: "United Kingdom", currency: "GBP" },
  { code: "US", name: "United States", currency: "USD" },
  { code: "DE", name: "Germany (EU)", currency: "EUR" },
  { code: "FR", name: "France (EU)", currency: "EUR" },
  { code: "NL", name: "Netherlands (EU)", currency: "EUR" },
] as const;

function getPasswordMeta(password: string): {
  score: number;
  label: string;
  color: string;
  checks: Array<{ id: string; label: string; met: boolean }>;
} {
  const checks = [
    { id: "len", label: "At least 8 characters", met: password.length >= 8 },
    { id: "upper", label: "One uppercase letter", met: /[A-Z]/.test(password) },
    { id: "num", label: "One number", met: /\d/.test(password) },
    { id: "sym", label: "One special character", met: /[^A-Za-z0-9]/.test(password) },
  ];
  const score = checks.filter((c) => c.met).length;

  if (!password) return { score: 0, label: "Create a strong password", color: "", checks };
  if (score === 4 && password.length >= 10) {
    return { score: 4, label: "Strong password", color: "#059669", checks };
  }
  if (score >= 3) return { score: 3, label: "Good password", color: "#0284c7", checks };
  if (score >= 2) return { score: 2, label: "Fair — meet all requirements below", color: "#d97706", checks };
  return { score: 1, label: "Weak password", color: "#dc2626", checks };
}

function formatAlternativeHint(enabledLabels: string[]): string {
  if (enabledLabels.length === 0) return "Email & Password";
  return `${enabledLabels.join(", ")} or Email & Password`;
}

export default function SignupPage({ onLogin }: SignupPageProps) {
  const [country, setCountry] = useState("GH");
  const [fullName, setFullName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [acceptedPolicies, setAcceptedPolicies] = useState(false);
  const [error, setError] = useState("");
  const [info, setInfo] = useState("");
  const [activeAction, setActiveAction] = useState<string | null>(null);
  const [setupGuideOpen, setSetupGuideOpen] = useState(false);
  const [pendingLink, setPendingLink] = useState<PendingAccountLink | null>(() =>
    getPendingLinkState()
  );

  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { termsUrl, privacyUrl, supportUrl } = getPublicAuthLinks();
  const authProviders = useAuthProviders();
  const isBusy = activeAction !== null;
  const strength = getPasswordMeta(password);

  const canSubmit =
    fullName.trim().length > 1 &&
    EMAIL_REGEX.test(email.trim()) &&
    password.length >= 8 &&
    password === confirmPassword &&
    acceptedPolicies &&
    !isBusy;

  const persistSelectedCountry = () => {
    try {
      sessionStorage.setItem(ONBOARDING_COUNTRY_KEY, country);
    } catch {
      // Ignore storage errors in restricted frames.
    }
  };

  const completeSession = async () => {
    persistSelectedCountry();
    await queryClient.invalidateQueries({ queryKey: ["portal-session"] });
    await queryClient.refetchQueries({ queryKey: ["portal-session"] });
    navigate("/", { replace: true });
  };

  const handleSocialSignUp = async (providerId: SmartPaySocialProviderId) => {
    setError("");
    setInfo("");
    setActiveAction(providerId);
    try {
      const outcome = await signInWithSocialProvider(providerId, {
        enabledAlternatives: authProviders.enabledLabels,
      });
      if (outcome.status === "redirecting") {
        persistSelectedCountry();
        setInfo(`Redirecting to ${SOCIAL_PROVIDER_LABELS[providerId]} sign-up…`);
        return;
      }
      setPendingLink(null);
      await completeSession();
    } catch (err) {
      if (err instanceof SmartPayAuthError) {
        if (err.detail.kind === "operation_not_allowed") {
          authProviders.markUnavailable(providerId);
          setSetupGuideOpen(true);
          setError(err.detail.message);
        } else if (err.detail.kind === "unauthorized_domain") {
          setSetupGuideOpen(true);
          setError(err.detail.message);
        } else if (err.detail.kind === "account_conflict") {
          setPendingLink(getPendingLinkState());
          setInfo(err.detail.message);
          if (err.detail.conflictEmail && !email) {
            setEmail(err.detail.conflictEmail);
          }
        } else if (err.detail.kind === "popup_cancelled") {
          setInfo(err.detail.message);
        } else {
          setError(err.detail.message);
        }
      } else {
        setError(
          err instanceof Error ? err.message : "Provider sign-up could not be completed."
        );
      }
    } finally {
      setActiveAction(null);
    }
  };

  const handleMutedProvider = (provider: ResolvedSocialProvider) => {
    setError("");
    const alternatives = formatAlternativeHint(
      authProviders.enabledLabels.filter(
        (label) => label.toLowerCase() !== provider.label.toLowerCase()
      )
    );
    setInfo(
      `${provider.label} sign-up requires setup in Firebase Authentication first. Use ${alternatives} for now, or open the setup guide below.`
    );
    setSetupGuideOpen(true);
  };

  const handleEmailSignUp = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setError("");
    setInfo("");

    if (!EMAIL_REGEX.test(email.trim())) {
      setError("Enter a valid email address.");
      return;
    }
    if (password.length < 8) {
      setError("Password must be at least 8 characters long.");
      return;
    }
    if (password !== confirmPassword) {
      setError("The passwords do not match.");
      return;
    }
    if (!acceptedPolicies) {
      setError("Accept the Terms of Service and Privacy Policy to continue.");
      return;
    }

    setActiveAction("email");
    try {
      await signUpWithEmailPassword(email, password, fullName);
      setInfo("Account created! Taking you to business setup & verification…");
      await completeSession();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Account creation failed. Please try again.");
    } finally {
      setActiveAction(null);
    }
  };

  return (
    <AuthSplitShell
      ariaLabel="Create a SmartPay account"
      activeStep={1}
      kicker="Open Your Global Account"
      headline={
        <>
          Set up your account in <span>minutes.</span>
        </>
      }
      description="Create your profile, add business details, and finish live identity verification to unlock multi-currency balances and payouts."
      footer={
        <nav className="sp-auth-meta-links" aria-label="Workspace links">
          <Link to="/demo">Explore Merchant Demo</Link>
          {supportUrl ? (
            <>
              <span aria-hidden="true">·</span>
              <a href={supportUrl} target="_blank" rel="noreferrer">
                Support
              </a>
            </>
          ) : null}
        </nav>
      }
    >
      <div className="sp-auth-tabs" role="tablist" aria-label="Authentication mode">
        <button type="button" role="tab" aria-selected="false" className="sp-auth-tab" onClick={onLogin}>
          Sign in
        </button>
        <button
          type="button"
          role="tab"
          aria-selected="true"
          className="sp-auth-tab sp-auth-tab-active"
        >
          Create account
        </button>
      </div>

      <div className="sp-step-strip" aria-label="Onboarding progress">
        <span>
          <strong>Step 1 of 3</strong> · Create account
        </span>
        <div className="sp-step-bar-track" aria-hidden="true">
          <div className="sp-step-bar-fill" style={{ transform: "scaleX(0.33)" }} />
        </div>
      </div>

      <h1>Let&apos;s get you started</h1>
      <p className="sp-auth-subtitle">
        Continue with an enabled identity provider or register with your work email.
      </p>

      {error && (
        <div className="auth-notice auth-notice-error" role="alert">
          {error}
        </div>
      )}
      {info && (
        <div className="auth-notice auth-notice-info" role="status" aria-live="polite">
          {info}
        </div>
      )}

      <SocialAuthSection
        mode="signup"
        providers={authProviders.providers}
        activeAction={activeAction}
        isBusy={isBusy}
        projectId={authProviders.projectId}
        redirectHandlerUrl={authProviders.redirectHandlerUrl}
        recommendedDomains={authProviders.recommendedDomains}
        hasSetupNeeded={authProviders.hasSetupNeeded}
        isRefreshing={authProviders.isRefreshing}
        setupGuideOpen={setupGuideOpen}
        onToggleSetupGuide={setSetupGuideOpen}
        onSelectEnabled={(providerId) => void handleSocialSignUp(providerId)}
        onSelectMuted={handleMutedProvider}
        onRecheck={() => void authProviders.recheck()}
        pendingLink={pendingLink}
        onDismissPendingLink={() => {
          clearPendingLink();
          setPendingLink(null);
        }}
      />

      <div className="auth-divider">
        <span>Or sign up with email</span>
      </div>

      <form onSubmit={handleEmailSignUp} noValidate>
        <div className="auth-field has-icon">
          <label htmlFor="signup-country">Country of residence</label>
          <Globe className="auth-field-icon" aria-hidden="true" />
          <select
            id="signup-country"
            value={country}
            onChange={(e) => setCountry(e.target.value)}
            autoComplete="country"
          >
            {SUPPORTED_COUNTRIES.map((c) => (
              <option key={c.code} value={c.code}>
                {c.name} ({c.currency})
              </option>
            ))}
          </select>
        </div>

        <div className="auth-field has-icon">
          <label htmlFor="signup-name">Full legal name</label>
          <UserRound className="auth-field-icon" aria-hidden="true" />
          <input
            id="signup-name"
            type="text"
            autoComplete="name"
            maxLength={160}
            value={fullName}
            onChange={(e) => setFullName(e.target.value)}
            placeholder="Exactly as shown on your ID"
          />
        </div>

        <div className="auth-field has-icon">
          <label htmlFor="signup-email">Email address</label>
          <Mail className="auth-field-icon" aria-hidden="true" />
          <input
            id="signup-email"
            type="email"
            autoComplete="email"
            autoCapitalize="none"
            spellCheck={false}
            maxLength={320}
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="you@company.com"
          />
        </div>

        <div className="auth-field has-icon has-toggle">
          <label htmlFor="signup-password">Password</label>
          <Lock className="auth-field-icon" aria-hidden="true" />
          <input
            id="signup-password"
            type={showPassword ? "text" : "password"}
            autoComplete="new-password"
            minLength={8}
            maxLength={128}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder="Create a strong password"
          />
          <button
            className="auth-password-toggle"
            type="button"
            onClick={() => setShowPassword((visible) => !visible)}
            aria-label={showPassword ? "Hide password" : "Show password"}
          >
            {showPassword ? "Hide" : "Show"}
          </button>

          <div className="sp-strength-wrap" aria-live="polite">
            <div className="sp-strength-bars">
              {[1, 2, 3, 4].map((segment) => (
                <div
                  key={segment}
                  className="sp-strength-bar"
                  style={
                    strength.score >= segment
                      ? { backgroundColor: strength.color }
                      : undefined
                  }
                />
              ))}
            </div>
            <p className="sp-strength-label">{strength.label}</p>
            <ul className="sp-pw-checklist">
              {strength.checks.map((check) => (
                <li
                  key={check.id}
                  className={`sp-pw-check${check.met ? " is-met" : ""}`}
                >
                  {check.met ? (
                    <Check size={12} strokeWidth={2.7} aria-hidden="true" />
                  ) : (
                    <Circle size={10} aria-hidden="true" />
                  )}
                  <span>{check.label}</span>
                </li>
              ))}
            </ul>
          </div>
        </div>

        <div className="auth-field has-icon">
          <label htmlFor="signup-confirm-password">Confirm password</label>
          <Lock className="auth-field-icon" aria-hidden="true" />
          <input
            id="signup-confirm-password"
            type={showPassword ? "text" : "password"}
            autoComplete="new-password"
            value={confirmPassword}
            onChange={(e) => setConfirmPassword(e.target.value)}
            placeholder="Re-enter your password"
          />
          {confirmPassword && password !== confirmPassword && (
            <p className="auth-field-error" role="alert">
              The passwords do not match.
            </p>
          )}
        </div>

        <label className="auth-consent">
          <input
            type="checkbox"
            checked={acceptedPolicies}
            onChange={(e) => setAcceptedPolicies(e.target.checked)}
          />
          <span>
            I agree to SmartPay&apos;s{" "}
            {termsUrl ? (
              <a href={termsUrl} target="_blank" rel="noreferrer">
                Terms of Service
              </a>
            ) : (
              "Terms of Service"
            )}{" "}
            and{" "}
            {privacyUrl ? (
              <a href={privacyUrl} target="_blank" rel="noreferrer">
                Privacy Policy
              </a>
            ) : (
              "Privacy Policy"
            )}
            .
          </span>
        </label>

        <button type="submit" className="auth-button" disabled={!canSubmit}>
          {activeAction === "email" ? (
            <>
              <span className="auth-spinner" aria-hidden="true" />
              Creating account…
            </>
          ) : (
            <>
              Create account &amp; continue <ArrowRight size={16} />
            </>
          )}
        </button>
      </form>

      <p className="auth-footer">
        Already have an account?{" "}
        <button className="auth-link" type="button" onClick={onLogin}>
          Log in
        </button>
      </p>
    </AuthSplitShell>
  );
}
