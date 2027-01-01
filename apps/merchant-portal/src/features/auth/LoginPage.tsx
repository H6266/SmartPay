import { useEffect, useState } from "react";
import { ArrowRight, Fingerprint, Lock, Mail, ShieldCheck } from "lucide-react";
import { Link, useNavigate } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";
import { startAuthentication } from "@simplewebauthn/browser";
import { portalApi } from "../../api";
import {
  clearPendingLink,
  getPendingLinkState,
  signInWithEmailPassword,
  signInWithSocialProvider,
  SmartPayAuthError,
  SOCIAL_PROVIDER_LABELS,
  type ClassifiedAuthError,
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

interface LoginPageProps {
  onSignup: () => void;
}

const REDIRECT_ERROR_STORAGE_KEY = "smartpay_redirect_auth_error";

const SIGN_IN_MESSAGES: Record<string, string> = {
  sign_in_failed: "Sign-in could not be completed. Please try again.",
  sign_in_expired: "Your sign-in request expired. Please start again.",
  verified_email_required: "Your identity provider must return a verified email address.",
  access_not_provisioned:
    "This verified email does not have approved merchant access yet. Wait for a SmartPay administrator to review your request.",
  provider_unavailable:
    "SmartPay could not reach the configured sign-in provider. Check your connection or try again shortly.",
  authentication_not_configured:
    "Secure sign-in is not configured for this environment. Contact a SmartPay administrator.",
  membership_required: "No merchant membership found for this email.",
  invalid_credentials: "Invalid email or password.",
  email_not_verified:
    "Please verify your email address before signing in. Check your inbox for a verification message.",
  account_locked:
    "Your account is temporarily locked due to multiple failed login attempts. Please try again later.",
  account_suspended: "This account is not active.",
};

function formatAlternativeHint(enabledLabels: string[]): string {
  if (enabledLabels.length === 0) return "Email & Password";
  return `${enabledLabels.join(", ")} or Email & Password`;
}

export default function LoginPage({ onSignup }: LoginPageProps) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState("");
  const [info, setInfo] = useState("");
  const [activeAction, setActiveAction] = useState<string | null>(null);
  const [setupGuideOpen, setSetupGuideOpen] = useState(false);
  const [pendingLink, setPendingLink] = useState<PendingAccountLink | null>(() =>
    getPendingLinkState()
  );

  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const publicLinks = getPublicAuthLinks();
  const authProviders = useAuthProviders();
  const isBusy = activeAction !== null;

  const params = new URLSearchParams(typeof window !== "undefined" ? window.location.search : "");
  const signInError = params.get("error");
  const signInStatus = params.get("status");

  useEffect(() => {
    try {
      const raw = sessionStorage.getItem(REDIRECT_ERROR_STORAGE_KEY);
      if (!raw) return;
      sessionStorage.removeItem(REDIRECT_ERROR_STORAGE_KEY);
      const parsed = JSON.parse(raw) as Partial<ClassifiedAuthError>;
      if (parsed.kind === "account_conflict") {
        setPendingLink(getPendingLinkState());
        setInfo(parsed.message || "Sign in with your existing method to link your account.");
        return;
      }
      if (parsed.kind === "operation_not_allowed" && parsed.providerId) {
        authProviders.markUnavailable(parsed.providerId);
        setSetupGuideOpen(true);
      } else if (parsed.kind === "unauthorized_domain") {
        setSetupGuideOpen(true);
      }
      if (parsed.message) {
        setError(parsed.message);
      }
    } catch {
      // Ignore malformed sessionStorage values.
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const completeSession = async () => {
    await queryClient.invalidateQueries({ queryKey: ["portal-session"] });
    await queryClient.refetchQueries({ queryKey: ["portal-session"] });
    navigate("/", { replace: true });
  };

  const handleSocialSignIn = async (providerId: SmartPaySocialProviderId) => {
    setError("");
    setInfo("");
    setActiveAction(providerId);
    try {
      const outcome = await signInWithSocialProvider(providerId, {
        enabledAlternatives: authProviders.enabledLabels,
      });
      if (outcome.status === "redirecting") {
        setInfo(`Redirecting to ${SOCIAL_PROVIDER_LABELS[providerId]} sign-in…`);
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
          err instanceof Error ? err.message : "Provider sign-in could not be completed."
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
      `${provider.label} sign-in requires setup in Firebase Authentication first. Use ${alternatives} for now, or open the setup guide below.`
    );
    setSetupGuideOpen(true);
  };

  const handlePasskeySignIn = async () => {
    setError("");
    setInfo("");
    const alternatives = formatAlternativeHint(authProviders.enabledLabels);
    if (typeof window === "undefined" || !("PublicKeyCredential" in window)) {
      setInfo(
        `Passkeys are not supported by this browser or device. Sign in with ${alternatives}.`
      );
      return;
    }
    setActiveAction("passkey");
    try {
      const optionsJSON = await portalApi.getWebAuthnLoginOptions();
      const response = await startAuthentication({ optionsJSON });
      const result = await portalApi.verifyWebAuthnLogin(response);
      await queryClient.invalidateQueries({ queryKey: ["portal-session"] });
      navigate(result.onboardingRequired ? "/onboarding" : "/", { replace: true });
    } catch {
      setInfo(
        `No passkey session is active yet. Sign in with ${alternatives} first, then register a passkey inside Security settings.`
      );
    } finally {
      setActiveAction(null);
    }
  };

  const handleEmailSignIn = async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");
    setInfo("");
    if (!email.trim() || !password) {
      setError("Enter both your email address and password.");
      return;
    }
    setActiveAction("email");
    try {
      await signInWithEmailPassword(email, password);
      setPendingLink(null);
      await completeSession();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Sign-in failed. Please try again.");
    } finally {
      setActiveAction(null);
    }
  };

  return (
    <AuthSplitShell
      ariaLabel="Sign in to SmartPay"
      kicker="Global Banking & Payments"
      headline={
        <>
          Welcome back to <span>global control.</span>
        </>
      }
      description="Access your multi-currency balances, live payment links, invoices, and identity verification dashboard."
      footer={
        <>
          <nav className="sp-auth-meta-links" aria-label="Workspace links">
            <Link to="/admin">Platform Admin</Link>
            <span aria-hidden="true">·</span>
            <Link to="/demo">Merchant Demo</Link>
            <span aria-hidden="true">·</span>
            <Link to="/admin-demo">Admin Demo</Link>
          </nav>
          {(publicLinks.termsUrl || publicLinks.privacyUrl || publicLinks.supportUrl) && (
            <nav className="auth-utility-links" aria-label="Legal and support">
              {publicLinks.termsUrl && (
                <a href={publicLinks.termsUrl} target="_blank" rel="noreferrer">
                  Terms
                </a>
              )}
              {publicLinks.privacyUrl && (
                <a href={publicLinks.privacyUrl} target="_blank" rel="noreferrer">
                  Privacy
                </a>
              )}
              {publicLinks.supportUrl && (
                <a href={publicLinks.supportUrl} target="_blank" rel="noreferrer">
                  Support
                </a>
              )}
            </nav>
          )}
        </>
      }
    >
      <div className="sp-auth-tabs" role="tablist" aria-label="Authentication mode">
        <button
          type="button"
          role="tab"
          aria-selected="true"
          className="sp-auth-tab sp-auth-tab-active"
        >
          Sign in
        </button>
        <button type="button" role="tab" aria-selected="false" className="sp-auth-tab" onClick={onSignup}>
          Create account
        </button>
      </div>

      <p className="sp-auth-eyebrow">Welcome back</p>
      <h1>Log in to your account</h1>
      <p className="sp-auth-subtitle">
        Continue with your verified identity provider, passkey, or email address.
      </p>

      {signInError && (
        <div className="auth-notice auth-notice-error" role="alert">
          {SIGN_IN_MESSAGES[signInError] ?? "Sign-in could not be completed."}
        </div>
      )}
      {signInStatus === "access_request_submitted" && (
        <div className="auth-notice auth-notice-success" role="status">
          Your access request was recorded. A SmartPay administrator will review your workspace membership.
        </div>
      )}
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
        mode="login"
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
        onSelectEnabled={(providerId) => void handleSocialSignIn(providerId)}
        onSelectMuted={handleMutedProvider}
        onRecheck={() => void authProviders.recheck()}
        pendingLink={pendingLink}
        onDismissPendingLink={() => {
          clearPendingLink();
          setPendingLink(null);
        }}
      />

      <button
        type="button"
        className="sp-passkey-btn"
        disabled={isBusy}
        onClick={() => void handlePasskeySignIn()}
      >
        <Fingerprint size={17} strokeWidth={2} className="text-emerald-600 dark:text-emerald-400" />
        <span>{activeAction === "passkey" ? "Checking passkey…" : "Sign in with Passkey"}</span>
      </button>

      <div className="auth-divider">
        <span>Or continue with email</span>
      </div>

      <form onSubmit={handleEmailSignIn} noValidate>
        <div className="auth-field has-icon">
          <label htmlFor="login-email">Email address</label>
          <Mail className="auth-field-icon" aria-hidden="true" />
          <input
            id="login-email"
            type="email"
            autoComplete="email"
            autoCapitalize="none"
            spellCheck={false}
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="you@company.com"
          />
        </div>

        <div className="auth-field has-icon has-toggle">
          <label htmlFor="login-password">
            <span>Password</span>
            <Link to="/forgot-password" className="auth-link">
              Forgot password?
            </Link>
          </label>
          <Lock className="auth-field-icon" aria-hidden="true" />
          <input
            id="login-password"
            type={showPassword ? "text" : "password"}
            autoComplete="current-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder="Enter your password"
          />
          <button
            className="auth-password-toggle"
            type="button"
            onClick={() => setShowPassword((visible) => !visible)}
            aria-label={showPassword ? "Hide password" : "Show password"}
          >
            {showPassword ? "Hide" : "Show"}
          </button>
        </div>

        <button
          type="submit"
          className="auth-button"
          disabled={isBusy || !email.trim() || !password}
        >
          {activeAction === "email" ? (
            <>
              <span className="auth-spinner" aria-hidden="true" />
              Signing in…
            </>
          ) : (
            <>
              Log in <ArrowRight size={16} />
            </>
          )}
        </button>
      </form>

      <p className="auth-footer">
        <ShieldCheck size={13} className="inline mr-1 text-emerald-600 dark:text-emerald-400 -mt-0.5" aria-hidden="true" />
        Protected by encrypted sessions, MFA, and role-based access control.
      </p>
    </AuthSplitShell>
  );
}
