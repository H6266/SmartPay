import { useState } from "react";
import { Mail } from "lucide-react";
import { Link } from "react-router-dom";
import { sendPasswordReset } from "../../lib/firebase";
import { AuthSplitShell } from "../../components/auth/AuthSplitShell";
import "./auth.css";

export default function ForgotPasswordPage() {
  const [email, setEmail] = useState("");
  const [error, setError] = useState("");
  const [submitted, setSubmitted] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const handleSubmit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setError("");
    setIsSubmitting(true);
    try {
      await sendPasswordReset(email);
      setSubmitted(true);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "We could not submit your request. Please try again."
      );
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <AuthSplitShell ariaLabel="Reset your SmartPay password">
      <p className="sp-auth-eyebrow">Account Recovery</p>
      <h1>Reset your password</h1>
      <p className="sp-auth-subtitle">
        Enter the email address connected to your SmartPay account and we&apos;ll send reset instructions.
      </p>

      {error && <div className="auth-notice auth-notice-error" role="alert">{error}</div>}
      {submitted ? (
        <div className="auth-notice auth-notice-success" role="status">
          If an account exists for <strong>{email}</strong>, password reset instructions have been sent.
        </div>
      ) : (
        <form onSubmit={handleSubmit} className="mt-5">
          <div className="auth-field has-icon">
            <label htmlFor="recovery-email">Work email</label>
            <Mail className="auth-field-icon" aria-hidden="true" />
            <input
              id="recovery-email"
              type="email"
              autoComplete="email"
              maxLength={320}
              required
              placeholder="you@company.com"
              value={email}
              onChange={(event) => setEmail(event.target.value)}
            />
          </div>
          <button type="submit" className="auth-button" disabled={isSubmitting || !email.trim()}>
            {isSubmitting ? "Sending…" : "Send reset instructions"}
          </button>
        </form>
      )}
      <p className="auth-footer">
        <Link className="auth-link" to="/login">
          ← Back to sign in
        </Link>
      </p>
    </AuthSplitShell>
  );
}
