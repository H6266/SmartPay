import { useEffect, useState } from "react";
import { ArrowRight, Mail, MailCheck } from "lucide-react";
import { useLocation, useNavigate, useSearchParams } from "react-router-dom";
import { portalApi, type AuthVerifyEmailRequest } from "../../api";
import { AuthSplitShell } from "../../components/auth/AuthSplitShell";
import "./auth.css";

export default function EmailVerifyPage() {
  const [email, setEmail] = useState("");
  const [token, setToken] = useState("");
  const [error, setError] = useState("");
  const [status, setStatus] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isResending, setIsResending] = useState(false);
  const navigate = useNavigate();
  const location = useLocation();
  const [searchParams] = useSearchParams();

  useEffect(() => {
    const state = location.state as { email?: string } | null;
    const emailFromLink = state?.email ?? searchParams.get("email") ?? "";
    const tokenFromLink = searchParams.get("t") ?? "";
    setEmail(emailFromLink);
    setToken(tokenFromLink);
    if (tokenFromLink) window.history.replaceState(window.history.state, "", "/verify-email");
  }, [location.state, searchParams]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");
    setStatus("");
    if (!email || !token) {
      setError("Email and verification token are required.");
      return;
    }
    setIsSubmitting(true);
    try {
      const body: AuthVerifyEmailRequest = { email, token };
      await portalApi.verifyEmail(body);
      navigate("/login", { state: { emailVerified: true } });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Verification failed. Please try again.");
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleResend = async () => {
    setError("");
    setStatus("");
    if (!email) return;
    setIsResending(true);
    try {
      await portalApi.resendOtp({ email, purpose: "signup" });
      navigate("/verify-otp", { state: { email, purpose: "signup" } });
    } catch (err) {
      setError(err instanceof Error ? err.message : "The verification message could not be resent.");
    } finally {
      setIsResending(false);
    }
  };

  return (
    <AuthSplitShell ariaLabel="Verify your SmartPay email address">
      <p className="sp-auth-eyebrow">Email Confirmation</p>
      <h1>Verify your email</h1>
      <p className="sp-auth-subtitle">
        Confirm your work email address to activate full SmartPay workspace access.
      </p>

      {error && <div className="auth-notice auth-notice-error" role="alert">{error}</div>}
      {status && <div className="auth-notice auth-notice-success" role="status">{status}</div>}

      <form onSubmit={handleSubmit} noValidate className="mt-5">
        <div className="auth-field has-icon">
          <label htmlFor="verify-email">Work email</label>
          <Mail className="auth-field-icon" aria-hidden="true" />
          <input
            id="verify-email"
            type="email"
            autoComplete="email"
            autoCapitalize="none"
            spellCheck={false}
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="you@company.com"
            disabled={isSubmitting}
          />
        </div>
        <button type="submit" className="auth-button" disabled={isSubmitting || !email || !token}>
          {isSubmitting ? (
            <>
              <MailCheck size={16} aria-hidden="true" />
              Verifying…
            </>
          ) : (
            <>
              Verify email <ArrowRight size={16} />
            </>
          )}
        </button>
      </form>

      <p className="auth-footer">
        Didn&apos;t receive the email?{" "}
        <button className="auth-link" type="button" onClick={() => void handleResend()} disabled={!email || isResending}>
          {isResending ? "Resending…" : "Resend code"}
        </button>
      </p>
      <p className="auth-footer">
        <button className="auth-link" type="button" onClick={() => navigate("/login")}>
          ← Back to sign in
        </button>
      </p>
    </AuthSplitShell>
  );
}
