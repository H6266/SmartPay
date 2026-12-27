import { useState } from "react";
import { ArrowRight, Lock, Mail, UserRound } from "lucide-react";
import { Link, useNavigate } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";
import {
  formatFirebaseAuthError,
  signInWithGoogle,
  signInWithOAuthProvider,
  signUpWithEmailPassword,
  type SmartPayOAuthProvider,
} from "../../lib/firebase";
import { AuthSplitShell } from "../../components/auth/AuthSplitShell";
import {
  AppleIcon,
  GitHubIcon,
  GoogleIcon,
  MicrosoftIcon,
} from "../../components/ui/AuthProviderIcons";
import { getPublicAuthLinks } from "./auth-links";
import "./auth.css";

interface SignupPageProps {
  onLogin: () => void;
}

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function getPasswordMeta(password: string): { score: number; label: string; color: string } {
  if (!password) return { score: 0, label: "Use at least 8 characters", color: "" };
  const classes = [
    /[a-z]/.test(password),
    /[A-Z]/.test(password),
    /\d/.test(password),
    /[^A-Za-z0-9]/.test(password),
  ].filter(Boolean).length;

  if (password.length >= 12 && classes >= 3) {
    return { score: 4, label: "Strong password", color: "#10b981" };
  }
  if (password.length >= 10 && classes >= 2) {
    return { score: 3, label: "Good password", color: "#06b6d4" };
  }
  if (password.length >= 8) {
    return { score: 2, label: "Fair — add numbers or symbols", color: "#f59e0b" };
  }
  return { score: 1, label: "Too short — minimum 8 characters", color: "#ef4444" };
}

export default function SignupPage({ onLogin }: SignupPageProps) {
  const [fullName, setFullName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [acceptedPolicies, setAcceptedPolicies] = useState(false);
  const [error, setError] = useState("");
  const [info, setInfo] = useState("");
  const [activeAction, setActiveAction] = useState<string | null>(null);

  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { termsUrl, privacyUrl, supportUrl } = getPublicAuthLinks();
  const isBusy = activeAction !== null;
  const strength = getPasswordMeta(password);

  const canSubmit =
    fullName.trim().length > 0 &&
    EMAIL_REGEX.test(email.trim()) &&
    password.length >= 8 &&
    password === confirmPassword &&
    acceptedPolicies &&
    !isBusy;

  const completeSession = async () => {
    await queryClient.invalidateQueries({ queryKey: ["portal-session"] });
    await queryClient.refetchQueries({ queryKey: ["portal-session"] });
    navigate("/", { replace: true });
  };

  const handleGoogleSignUp = async () => {
    setError("");
    setInfo("");
    setActiveAction("google");
    try {
      await signInWithGoogle();
      await completeSession();
    } catch (err) {
      setError(formatFirebaseAuthError(err, "Google"));
    } finally {
      setActiveAction(null);
    }
  };

  const handleOAuthSignUp = async (providerId: SmartPayOAuthProvider) => {
    setError("");
    setInfo("");
    setActiveAction(providerId);
    try {
      await signInWithOAuthProvider(providerId);
      await completeSession();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Provider sign-up could not be completed.");
    } finally {
      setActiveAction(null);
    }
  };

  const handleEmailSignUp = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setError("");
    setInfo("");

    if (!EMAIL_REGEX.test(email.trim())) {
      setError("Enter a valid work email address.");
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
      setInfo("Account created and verification email dispatched. Redirecting to your workspace…");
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
      kicker="Launch In Minutes"
      headline={
        <>
          Accept payments with <span>zero friction.</span>
        </>
      }
      description="Create your SmartPay workspace to spin up payment links, hosted checkout pages, fraud rules, customer billing, and live ledger tracking."
      footer={
        <nav className="sp-auth-meta-links" aria-label="Workspace links">
          <Link to="/demo">Explore Merchant Demo</Link>
          {supportUrl ? (
            <>
              <span aria-hidden="true">·</span>
              <a href={supportUrl} target="_blank" rel="noreferrer">Support</a>
            </>
          ) : null}
        </nav>
      }
    >
      <div className="sp-auth-tabs" role="tablist" aria-label="Authentication mode">
        <button type="button" role="tab" aria-selected="false" className="sp-auth-tab" onClick={onLogin}>
          Sign in
        </button>
        <button type="button" role="tab" aria-selected="true" className="sp-auth-tab sp-auth-tab-active">
          Create account
        </button>
      </div>

      <p className="sp-auth-eyebrow">Get Started</p>
      <h1>Create your SmartPay account</h1>
      <p className="sp-auth-subtitle">
        Continue instantly with your preferred identity provider or create an account with email.
      </p>

      {error && (
        <div className="auth-notice auth-notice-error" role="alert">
          {error}
        </div>
      )}
      {info && (
        <div className="auth-notice auth-notice-success" role="status">
          {info}
        </div>
      )}

      <div className="sp-oauth-grid" role="group" aria-label="Sign up with identity provider">
        <button
          type="button"
          className="sp-oauth-btn sp-oauth-btn-featured"
          disabled={isBusy}
          onClick={() => void handleGoogleSignUp()}
        >
          <GoogleIcon />
          <span>{activeAction === "google" ? "Connecting…" : "Google"}</span>
        </button>

        <button
          type="button"
          className="sp-oauth-btn"
          disabled={isBusy}
          onClick={() => void handleOAuthSignUp("apple.com")}
        >
          <AppleIcon />
          <span>{activeAction === "apple.com" ? "Connecting…" : "Apple"}</span>
        </button>

        <button
          type="button"
          className="sp-oauth-btn"
          disabled={isBusy}
          onClick={() => void handleOAuthSignUp("microsoft.com")}
        >
          <MicrosoftIcon />
          <span>{activeAction === "microsoft.com" ? "Connecting…" : "Microsoft"}</span>
        </button>

        <button
          type="button"
          className="sp-oauth-btn"
          disabled={isBusy}
          onClick={() => void handleOAuthSignUp("github.com")}
        >
          <GitHubIcon />
          <span>{activeAction === "github.com" ? "Connecting…" : "GitHub"}</span>
        </button>
      </div>

      <div className="auth-divider">
        <span>Or sign up with email</span>
      </div>

      <form onSubmit={handleEmailSignUp} noValidate>
        <div className="auth-field has-icon">
          <label htmlFor="signup-name">Full name</label>
          <UserRound className="auth-field-icon" aria-hidden="true" />
          <input
            id="signup-name"
            type="text"
            autoComplete="name"
            maxLength={160}
            value={fullName}
            onChange={(e) => setFullName(e.target.value)}
            placeholder="Alex Morgan"
          />
        </div>

        <div className="auth-field has-icon">
          <label htmlFor="signup-email">Work email</label>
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
            placeholder="alex@company.com"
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
            placeholder="At least 8 characters"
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
              <a href={termsUrl} target="_blank" rel="noreferrer">Terms of Service</a>
            ) : (
              "Terms of Service"
            )}{" "}
            and{" "}
            {privacyUrl ? (
              <a href={privacyUrl} target="_blank" rel="noreferrer">Privacy Policy</a>
            ) : (
              "Privacy Policy"
            )}.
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
              Create SmartPay account <ArrowRight size={16} />
            </>
          )}
        </button>
      </form>

      <p className="auth-footer">
        Already have an account?{" "}
        <button className="auth-link" type="button" onClick={onLogin}>
          Sign in
        </button>
      </p>
    </AuthSplitShell>
  );
}
