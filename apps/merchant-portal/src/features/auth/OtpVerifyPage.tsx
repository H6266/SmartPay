import { useEffect, useRef, useState } from "react";
import { ArrowRight, Loader2 } from "lucide-react";
import { useLocation, useNavigate, useSearchParams } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";
import { portalApi, type AuthVerifyOtpRequest } from "../../api";
import { AuthSplitShell } from "../../components/auth/AuthSplitShell";
import { getPublicAuthLinks } from "./auth-links";
import "./auth.css";

const OTP_LENGTH = 6;

type OtpState = {
  email?: string;
  purpose?: "login" | "signup";
} | null;

export default function OtpVerifyPage() {
  const [digits, setDigits] = useState<string[]>(Array(OTP_LENGTH).fill(""));
  const [email, setEmail] = useState("");
  const [purpose, setPurpose] = useState<"login" | "signup">("login");
  const [error, setError] = useState("");
  const [status, setStatus] = useState("");
  const [signupHasMembership, setSignupHasMembership] = useState<boolean | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isResending, setIsResending] = useState(false);
  const [resendCountdown, setResendCountdown] = useState(0);

  const inputsRef = useRef<Array<HTMLInputElement | null>>([]);
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const location = useLocation();
  const [searchParams] = useSearchParams();
  const supportUrl = getPublicAuthLinks().supportUrl;

  const code = digits.join("");

  useEffect(() => {
    const state = location.state as OtpState;
    setEmail(state?.email ?? searchParams.get("email") ?? "");
    setPurpose(
      state?.purpose ?? (searchParams.get("purpose") as "login" | "signup") ?? "login"
    );
  }, [location.state, searchParams]);

  useEffect(() => {
    if (resendCountdown <= 0) return;
    const timer = window.setInterval(() => {
      setResendCountdown((c) => Math.max(0, c - 1));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [resendCountdown]);

  const setDigitAt = (index: number, raw: string) => {
    setError("");
    const cleaned = raw.replace(/\D/g, "");
    if (!cleaned) {
      setDigits((prev) => {
        const next = [...prev];
        next[index] = "";
        return next;
      });
      return;
    }
    setDigits((prev) => {
      const next = [...prev];
      const chars = cleaned.slice(0, OTP_LENGTH - index).split("");
      chars.forEach((char, offset) => {
        next[index + offset] = char;
      });
      const targetIndex = Math.min(index + chars.length, OTP_LENGTH - 1);
      window.requestAnimationFrame(() => inputsRef.current[targetIndex]?.focus());
      return next;
    });
  };

  const handleKeyDown = (index: number, event: React.KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "Backspace" && !digits[index] && index > 0) {
      inputsRef.current[index - 1]?.focus();
    } else if (event.key === "ArrowLeft" && index > 0) {
      inputsRef.current[index - 1]?.focus();
    } else if (event.key === "ArrowRight" && index < OTP_LENGTH - 1) {
      inputsRef.current[index + 1]?.focus();
    }
  };

  const handlePaste = (event: React.ClipboardEvent<HTMLInputElement>) => {
    event.preventDefault();
    const pasted = event.clipboardData.getData("text").replace(/\D/g, "").slice(0, OTP_LENGTH);
    if (!pasted) return;
    const next = Array(OTP_LENGTH).fill("");
    pasted.split("").forEach((char, idx) => {
      next[idx] = char;
    });
    setDigits(next);
    inputsRef.current[Math.min(pasted.length, OTP_LENGTH - 1)]?.focus();
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");
    setStatus("");
    if (code.length !== OTP_LENGTH) {
      setError("Enter the complete 6-digit verification code.");
      return;
    }
    setIsSubmitting(true);
    try {
      const body: AuthVerifyOtpRequest = { email, otp: code, purpose };
      const result = await portalApi.verifyOtp(body);

      if (purpose === "login" && result.requiresMfa) {
        navigate("/mfa-challenge");
        return;
      }

      if (result.sessionCreated) {
        if (purpose === "signup") {
          setSignupHasMembership(result.hasMembership ?? false);
        }
        await queryClient.invalidateQueries({ queryKey: ["portal-session"] });
        navigate(result.onboardingRequired ? "/onboarding" : "/");
        return;
      }

      setError(result.message || "Verification failed. Please try again.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Verification failed. Please try again.");
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleResend = async () => {
    if (!email || resendCountdown > 0) return;
    setError("");
    setStatus("");
    setResendCountdown(60);
    setIsResending(true);
    try {
      await portalApi.resendOtp({ email, purpose });
      setStatus("A new 6-digit verification code was requested. Check your inbox.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "The code could not be resent.");
    } finally {
      setIsResending(false);
    }
  };

  return (
    <AuthSplitShell ariaLabel="Verify your SmartPay code">
      <p className="sp-auth-eyebrow">One-Time Verification</p>
      <h1>{purpose === "login" ? "Enter verification code" : "Verify your email"}</h1>
      <p className="sp-auth-subtitle">
        We sent a 6-digit code to <strong>{email || "your email address"}</strong>. Paste or type it below.
      </p>

      {error && <div className="auth-notice auth-notice-error" role="alert">{error}</div>}
      {status && <div className="auth-notice auth-notice-success" role="status">{status}</div>}

      <form onSubmit={handleSubmit} noValidate>
        <div className="sp-otp-grid" role="group" aria-label="6-digit verification code">
          {digits.map((digit, index) => (
            <input
              key={index}
              ref={(el) => {
                inputsRef.current[index] = el;
              }}
              type="text"
              inputMode="numeric"
              autoComplete={index === 0 ? "one-time-code" : "off"}
              maxLength={OTP_LENGTH}
              value={digit}
              onChange={(e) => setDigitAt(index, e.target.value)}
              onKeyDown={(e) => handleKeyDown(index, e)}
              onPaste={handlePaste}
              disabled={isSubmitting}
              aria-label={`Digit ${index + 1}`}
              className="sp-otp-box"
            />
          ))}
        </div>

        <button type="submit" className="auth-button" disabled={isSubmitting || code.length !== OTP_LENGTH}>
          {isSubmitting ? (
            <>
              <Loader2 className="animate-spin" size={16} aria-hidden="true" />
              Verifying…
            </>
          ) : (
            <>
              Verify &amp; continue <ArrowRight size={16} />
            </>
          )}
        </button>
      </form>

      <div className="auth-divider">
        <span>Didn&apos;t receive a code?</span>
      </div>

      <p className="auth-footer">
        <button
          type="button"
          className="auth-link"
          onClick={() => void handleResend()}
          disabled={resendCountdown > 0 || isResending || !email}
        >
          {isResending
            ? "Resending…"
            : resendCountdown > 0
              ? `Resend code in ${resendCountdown}s`
              : "Resend 6-digit code"}
        </button>
      </p>

      <p className="auth-footer">
        {purpose === "signup" && status && signupHasMembership ? (
          <button className="auth-link" type="button" onClick={() => navigate("/login")}>
            Continue to sign in
          </button>
        ) : purpose === "signup" && status && supportUrl ? (
          <a className="auth-link" href={supportUrl} target="_blank" rel="noreferrer">
            Contact SmartPay support
          </a>
        ) : (
          <button className="auth-link" type="button" onClick={() => navigate(-1)}>
            ← Back
          </button>
        )}
      </p>
    </AuthSplitShell>
  );
}
