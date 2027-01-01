import { useEffect, useState } from "react";
import {
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  ExternalLink,
  Link2,
  RefreshCw,
  Settings2,
  X,
} from "lucide-react";
import {
  AppleIcon,
  GitHubIcon,
  GoogleIcon,
  MicrosoftIcon,
} from "../ui/AuthProviderIcons";
import type { PendingAccountLink, SmartPaySocialProviderId } from "../../lib/firebase";
import type { ResolvedSocialProvider } from "./useAuthProviders";

interface SocialAuthSectionProps {
  mode: "login" | "signup";
  providers: ResolvedSocialProvider[];
  activeAction: string | null;
  isBusy: boolean;
  projectId: string;
  redirectHandlerUrl: string;
  recommendedDomains: string[];
  hasSetupNeeded: boolean;
  isRefreshing: boolean;
  setupGuideOpen: boolean;
  onToggleSetupGuide: (open: boolean) => void;
  onSelectEnabled: (providerId: SmartPaySocialProviderId) => void;
  onSelectMuted: (provider: ResolvedSocialProvider) => void;
  onRecheck: () => void;
  pendingLink: PendingAccountLink | null;
  onDismissPendingLink: () => void;
}

function renderProviderIcon(id: SmartPaySocialProviderId) {
  switch (id) {
    case "google.com":
      return <GoogleIcon />;
    case "apple.com":
      return <AppleIcon />;
    case "microsoft.com":
      return <MicrosoftIcon />;
    case "github.com":
      return <GitHubIcon />;
  }
}

export function SocialAuthSection({
  mode,
  providers,
  activeAction,
  isBusy,
  projectId,
  redirectHandlerUrl,
  recommendedDomains,
  hasSetupNeeded,
  isRefreshing,
  setupGuideOpen,
  onToggleSetupGuide,
  onSelectEnabled,
  onSelectMuted,
  onRecheck,
  pendingLink,
  onDismissPendingLink,
}: SocialAuthSectionProps) {
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  useEffect(() => {
    if (!copiedKey) return;
    const timer = window.setTimeout(() => setCopiedKey(null), 2000);
    return () => window.clearTimeout(timer);
  }, [copiedKey]);

  const copyValue = async (key: string, value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedKey(key);
    } catch {
      // Clipboard API may be unavailable in restricted frames.
    }
  };

  const consoleUrl = projectId
    ? `https://console.firebase.google.com/project/${encodeURIComponent(projectId)}/authentication/providers`
    : "https://console.firebase.google.com/";

  return (
    <>
      {pendingLink && (
        <div className="sp-link-banner" role="status" aria-live="polite">
          <Link2 size={15} className="shrink-0 mt-0.5 text-cyan-600 dark:text-cyan-400" aria-hidden="true" />
          <div className="min-w-0 flex-1">
            <strong>Link {pendingLink.providerLabel} to your existing account</strong>
            <p>
              Sign in below{pendingLink.email ? ` as ${pendingLink.email}` : ""} with your existing
              method and {pendingLink.providerLabel} will be linked automatically.
            </p>
          </div>
          <button
            type="button"
            className="sp-link-dismiss"
            onClick={onDismissPendingLink}
            aria-label="Cancel account linking"
          >
            <X size={14} />
          </button>
        </div>
      )}

      <div
        className="sp-oauth-grid"
        role="group"
        aria-label={mode === "login" ? "Social and SSO sign-in options" : "Sign up with identity provider"}
      >
        {providers.map((provider) => {
          const isConnecting = activeAction === provider.id;
          const isFeatured = provider.id === "google.com" && provider.isInteractive;
          const isMuted = !provider.isInteractive;

          return (
            <button
              key={provider.id}
              type="button"
              className={[
                "sp-oauth-btn",
                isFeatured ? "sp-oauth-btn-featured" : "",
                isMuted ? "sp-oauth-btn-muted" : "",
              ]
                .filter(Boolean)
                .join(" ")}
              disabled={isBusy}
              aria-label={
                isMuted
                  ? `${provider.label} — setup needed`
                  : `${mode === "login" ? "Sign in" : "Sign up"} with ${provider.label}`
              }
              title={
                isMuted
                  ? `${provider.label} requires Firebase Console setup before use.`
                  : `Continue with ${provider.label}`
              }
              onClick={() => {
                if (isMuted) {
                  onSelectMuted(provider);
                } else {
                  onSelectEnabled(provider.id);
                }
              }}
            >
              <span className={isMuted ? "sp-oauth-icon-muted" : undefined}>
                {renderProviderIcon(provider.id)}
              </span>
              <span className="sp-oauth-copy">
                <span className="sp-oauth-label">
                  {isConnecting ? "Connecting…" : provider.label}
                </span>
                {isMuted && !isConnecting && (
                  <span className="sp-oauth-status">Setup needed</span>
                )}
              </span>
            </button>
          );
        })}
      </div>

      {(hasSetupNeeded || setupGuideOpen) && (
        <div className="sp-setup-disclosure">
          <button
            type="button"
            className="sp-setup-toggle"
            aria-expanded={setupGuideOpen}
            onClick={() => onToggleSetupGuide(!setupGuideOpen)}
          >
            <span className="inline-flex items-center gap-1.5">
              <Settings2 size={13} aria-hidden="true" />
              <span>Workspace admin setup guide</span>
            </span>
            {setupGuideOpen ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
          </button>

          {setupGuideOpen && (
            <div className="sp-setup-panel" aria-live="polite">
              <p className="sp-setup-intro">
                Enable providers and authorize preview domains in Firebase project{" "}
                <code>{projectId || "your-project"}</code>. Never paste OAuth client secrets into
                this app.
              </p>

              {redirectHandlerUrl && (
                <div className="sp-setup-block">
                  <span className="sp-setup-heading">OAuth callback / redirect URL</span>
                  <div className="sp-copy-row">
                    <code>{redirectHandlerUrl}</code>
                    <button
                      type="button"
                      className="sp-copy-btn"
                      onClick={() => void copyValue("handler", redirectHandlerUrl)}
                      aria-label="Copy OAuth callback URL"
                    >
                      {copiedKey === "handler" ? (
                        <>
                          <Check size={12} /> Copied
                        </>
                      ) : (
                        <>
                          <Copy size={12} /> Copy
                        </>
                      )}
                    </button>
                  </div>
                </div>
              )}

              {recommendedDomains.length > 0 && (
                <div className="sp-setup-block">
                  <span className="sp-setup-heading">
                    Firebase Authentication → Settings → Authorized domains
                  </span>
                  <div className="sp-copy-list">
                    {recommendedDomains.map((domain) => (
                      <div className="sp-copy-row" key={domain}>
                        <code>{domain}</code>
                        <button
                          type="button"
                          className="sp-copy-btn"
                          onClick={() => void copyValue(`domain:${domain}`, domain)}
                          aria-label={`Copy domain ${domain}`}
                        >
                          {copiedKey === `domain:${domain}` ? (
                            <>
                              <Check size={12} /> Copied
                            </>
                          ) : (
                            <>
                              <Copy size={12} /> Copy
                            </>
                          )}
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              <div className="sp-setup-block">
                <span className="sp-setup-heading">Provider checklist</span>
                <ul className="sp-setup-list">
                  {providers.map((provider) => (
                    <li key={provider.id}>
                      <div className="sp-setup-list-head">
                        <strong>{provider.label}</strong>
                        <span
                          className={
                            provider.isInteractive
                              ? "sp-setup-state sp-setup-state-ready"
                              : "sp-setup-state"
                          }
                        >
                          {provider.isInteractive ? "Active" : "Setup needed"}
                        </span>
                      </div>
                      {!provider.isInteractive && <p>{provider.consoleHint}</p>}
                    </li>
                  ))}
                </ul>
              </div>

              <div className="sp-setup-actions">
                <a href={consoleUrl} target="_blank" rel="noreferrer" className="sp-setup-link">
                  Open Firebase Auth <ExternalLink size={12} />
                </a>
                <a
                  href="https://firebase.google.com/docs/auth/web/redirect-best-practices"
                  target="_blank"
                  rel="noreferrer"
                  className="sp-setup-link"
                >
                  Redirect guide <ExternalLink size={12} />
                </a>
                <button
                  type="button"
                  className="sp-setup-recheck"
                  disabled={isRefreshing}
                  onClick={onRecheck}
                >
                  <RefreshCw size={12} className={isRefreshing ? "animate-spin" : undefined} />
                  {isRefreshing ? "Checking…" : "Recheck"}
                </button>
              </div>
            </div>
          )}
        </div>
      )}
    </>
  );
}
