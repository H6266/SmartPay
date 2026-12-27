import { Lock, ShieldCheck, X } from "lucide-react";
import { useState, type FormEvent } from "react";
import { securityPortalApi } from "../../security-api";

interface StepUpModalProps {
  open: boolean;
  actionType: string;
  actionLabel: string;
  targetId?: string | null;
  mfaEnabled: boolean;
  onClose: () => void;
  onVerified: (proofToken: string) => void;
}

export function StepUpModal({
  open,
  actionType,
  actionLabel,
  targetId,
  mfaEnabled,
  onClose,
  onVerified,
}: StepUpModalProps) {
  const [code, setCode] = useState("");
  const [confirmPhrase, setConfirmPhrase] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!open) return null;

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      const result = await securityPortalApi.verifyStepUp({
        actionType,
        targetId: targetId ?? null,
        code: mfaEnabled ? code.trim() : undefined,
        confirmPhrase: mfaEnabled ? undefined : confirmPhrase.trim(),
      });
      setCode("");
      setConfirmPhrase("");
      onVerified(result.proofToken);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Verification failed.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-[2px]"
      role="dialog"
      aria-modal="true"
      aria-labelledby="step-up-title"
    >
      <div className="w-full max-w-md rounded-xl border border-slate-200 bg-white p-6 dark:border-slate-700 dark:bg-slate-900">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-900/70 dark:bg-emerald-950/40 dark:text-emerald-400">
              <Lock size={17} />
            </span>
            <div>
              <h2
                id="step-up-title"
                className="font-['Plus_Jakarta_Sans',sans-serif] text-base font-bold text-slate-900 dark:text-slate-50"
              >
                Step-up verification
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">{actionLabel}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close verification dialog"
            className="rounded-md p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800 dark:hover:text-slate-200"
          >
            <X size={16} />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="mt-5 space-y-4">
          {mfaEnabled ? (
            <div>
              <label
                htmlFor="stepup-code"
                className="block text-xs font-medium text-slate-700 dark:text-slate-300"
              >
                6-digit authenticator code or recovery code
              </label>
              <input
                id="stepup-code"
                type="text"
                autoComplete="one-time-code"
                autoFocus
                value={code}
                onChange={(e) => setCode(e.target.value)}
                placeholder="123456 or ABCD-EF01"
                className="mt-1.5 h-10 w-full rounded-lg border border-slate-300 bg-white px-3 font-mono text-sm tabular-nums text-slate-900 focus:border-emerald-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-50"
              />
            </div>
          ) : (
            <div className="space-y-3">
              <p className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs leading-relaxed text-amber-900 dark:border-amber-900/60 dark:bg-amber-950/30 dark:text-amber-200">
                No authenticator app is enrolled on your account yet. Type{" "}
                <strong className="font-mono">CONFIRM</strong> below to proceed with this audited
                action, and enroll MFA in Security Center for stronger protection.
              </p>
              <input
                type="text"
                autoFocus
                value={confirmPhrase}
                onChange={(e) => setConfirmPhrase(e.target.value)}
                placeholder="Type CONFIRM"
                className="h-10 w-full rounded-lg border border-slate-300 bg-white px-3 font-mono text-sm text-slate-900 focus:border-emerald-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-50"
              />
            </div>
          )}

          {error && (
            <p className="text-xs font-medium text-rose-600 dark:text-rose-400" role="alert">
              {error}
            </p>
          )}

          <div className="flex items-center justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={onClose}
              className="h-9 rounded-lg border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={busy || (mfaEnabled ? code.trim().length < 6 : confirmPhrase.trim().toUpperCase() !== "CONFIRM")}
              className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-emerald-600 px-3.5 text-xs font-semibold text-white transition hover:bg-emerald-500 disabled:opacity-50"
            >
              <ShieldCheck size={14} />
              {busy ? "Verifying…" : "Verify & continue"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
