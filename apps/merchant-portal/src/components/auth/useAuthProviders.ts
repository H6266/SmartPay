import { useCallback, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { portalApi, type FirebaseAuthProviderStatus } from "../../api";
import {
  clearUnavailableProvidersForSession,
  FIREBASE_PROJECT_METADATA,
  getRuntimeUnavailableProviders,
  markProviderUnavailableForSession,
  SOCIAL_PROVIDER_LABELS,
  SOCIAL_PROVIDER_ORDER,
  type SmartPaySocialProviderId,
} from "../../lib/firebase";

export type ProviderAvailability = "enabled" | "setup_needed" | "runtime_unavailable";

export interface ResolvedSocialProvider {
  id: SmartPaySocialProviderId;
  label: string;
  availability: ProviderAvailability;
  isInteractive: boolean;
  consoleHint: string;
}

const DEFAULT_HINTS: Record<SmartPaySocialProviderId, string> = {
  "google.com":
    "Enable Google under Firebase Console → Authentication → Sign-in method and confirm a support email.",
  "apple.com":
    "Register an Apple Services ID with the Firebase handler URL, enable Apple in Firebase Console, then set ERA_AUTH_ENABLE_APPLE=true.",
  "microsoft.com":
    "Create a Microsoft Entra ID app with the Firebase callback URL, enable Microsoft in Firebase Console, then set ERA_AUTH_ENABLE_MICROSOFT=true.",
  "github.com":
    "Create a GitHub OAuth App with the Firebase callback URL, enable GitHub in Firebase Console, then set ERA_AUTH_ENABLE_GITHUB=true.",
};

const DEFAULT_PREVIEW_DOMAINS = [
  "ais-dev-gcx4nmf5iwtngfdlmzyqj2-91131702200.europe-west2.run.app",
  "ais-pre-gcx4nmf5iwtngfdlmzyqj2-91131702200.europe-west2.run.app",
];

function parseViteFlag(value: string | undefined): boolean | undefined {
  if (!value) return undefined;
  const normalized = value.trim().toLowerCase();
  if (["true", "1", "yes", "on"].includes(normalized)) return true;
  if (["false", "0", "no", "off"].includes(normalized)) return false;
  return undefined;
}

function getViteOverride(providerId: SmartPaySocialProviderId): boolean | undefined {
  const env = import.meta.env as Record<string, string | undefined>;
  switch (providerId) {
    case "google.com":
      return parseViteFlag(env.VITE_AUTH_ENABLE_GOOGLE);
    case "apple.com":
      return parseViteFlag(env.VITE_AUTH_ENABLE_APPLE);
    case "microsoft.com":
      return parseViteFlag(env.VITE_AUTH_ENABLE_MICROSOFT);
    case "github.com":
      return parseViteFlag(env.VITE_AUTH_ENABLE_GITHUB);
  }
}

export function useAuthProviders() {
  const [runtimeUnavailable, setRuntimeUnavailable] = useState<SmartPaySocialProviderId[]>(() =>
    getRuntimeUnavailableProviders()
  );

  const query = useQuery({
    queryKey: ["auth-providers"],
    queryFn: portalApi.getAuthProviders,
    staleTime: 60_000,
    retry: false,
  });

  const markUnavailable = useCallback((providerId: SmartPaySocialProviderId) => {
    markProviderUnavailableForSession(providerId);
    setRuntimeUnavailable((prev) => (prev.includes(providerId) ? prev : [...prev, providerId]));
  }, []);

  const recheck = useCallback(async () => {
    clearUnavailableProvidersForSession();
    setRuntimeUnavailable([]);
    await query.refetch();
  }, [query]);

  const providers: ResolvedSocialProvider[] = useMemo(() => {
    const serverById = new Map<SmartPaySocialProviderId, FirebaseAuthProviderStatus>(
      (query.data?.providers ?? []).map((p) => [p.id, p])
    );

    return SOCIAL_PROVIDER_ORDER.map((id) => {
      const serverEntry = serverById.get(id);
      const viteOverride = getViteOverride(id);
      const defaultEnabled =
        id === "google.com" ? FIREBASE_PROJECT_METADATA.hasLinkedGoogleClient : false;
      const configuredEnabled = viteOverride ?? serverEntry?.enabled ?? defaultEnabled;

      let availability: ProviderAvailability = configuredEnabled ? "enabled" : "setup_needed";
      if (configuredEnabled && runtimeUnavailable.includes(id)) {
        availability = "runtime_unavailable";
      }

      return {
        id,
        label: serverEntry?.label ?? SOCIAL_PROVIDER_LABELS[id],
        availability,
        isInteractive: availability === "enabled",
        consoleHint: serverEntry?.consoleHint ?? DEFAULT_HINTS[id],
      };
    });
  }, [query.data?.providers, runtimeUnavailable]);

  const enabledLabels = useMemo(
    () => providers.filter((p) => p.isInteractive).map((p) => p.label),
    [providers]
  );

  const projectId = query.data?.projectId || FIREBASE_PROJECT_METADATA.projectId;
  const authDomain =
    query.data?.authDomain ||
    FIREBASE_PROJECT_METADATA.authDomain ||
    (projectId ? `${projectId}.firebaseapp.com` : "");
  const redirectHandlerUrl =
    query.data?.redirectHandlerUrl ||
    (authDomain ? `https://${authDomain}/__/auth/handler` : "");

  const recommendedDomains = useMemo(() => {
    const currentHost = typeof window !== "undefined" ? window.location.hostname : "";
    const list = [
      currentHost && currentHost !== "localhost" && currentHost !== "127.0.0.1"
        ? currentHost
        : "",
      ...(query.data?.recommendedDomains ?? DEFAULT_PREVIEW_DOMAINS),
    ].filter(Boolean);
    return Array.from(new Set(list));
  }, [query.data?.recommendedDomains]);

  const hasSetupNeeded = providers.some((p) => !p.isInteractive);

  return {
    providers,
    enabledLabels,
    hasSetupNeeded,
    projectId,
    authDomain,
    redirectHandlerUrl,
    recommendedDomains,
    isRefreshing: query.isFetching,
    markUnavailable,
    recheck,
  };
}
