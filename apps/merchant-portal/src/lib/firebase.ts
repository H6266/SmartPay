import { initializeApp, getApps, getApp } from "firebase/app";
import {
  getAuth,
  getRedirectResult,
  GoogleAuthProvider,
  linkWithCredential,
  OAuthProvider,
  onAuthStateChanged,
  signInWithEmailAndPassword,
  signInWithPopup,
  signInWithRedirect,
  createUserWithEmailAndPassword,
  sendEmailVerification,
  sendPasswordResetEmail,
  updateProfile,
  signOut,
  type AuthCredential,
  type AuthProvider,
  type User,
} from "firebase/auth";
import firebaseConfig from "../../../../firebase-applet-config.json";

const app = getApps().length ? getApp() : initializeApp(firebaseConfig);

export const auth = getAuth(app);
export const googleAuthProvider = new GoogleAuthProvider();
googleAuthProvider.setCustomParameters({ prompt: "select_account" });

export type SmartPayOAuthProvider = "apple.com" | "microsoft.com" | "github.com";
export type SmartPaySocialProviderId = "google.com" | SmartPayOAuthProvider;

export const SOCIAL_PROVIDER_ORDER: SmartPaySocialProviderId[] = [
  "google.com",
  "apple.com",
  "microsoft.com",
  "github.com",
];

export const SOCIAL_PROVIDER_LABELS: Record<SmartPaySocialProviderId, string> = {
  "google.com": "Google",
  "apple.com": "Apple",
  "microsoft.com": "Microsoft",
  "github.com": "GitHub",
};

const PENDING_REDIRECT_KEY = "smartpay_pending_oauth_provider";
const UNAVAILABLE_PROVIDERS_KEY = "smartpay_unavailable_oauth_providers";

export const FIREBASE_PROJECT_METADATA = {
  projectId: firebaseConfig.projectId || "",
  authDomain:
    firebaseConfig.authDomain ||
    (firebaseConfig.projectId ? `${firebaseConfig.projectId}.firebaseapp.com` : ""),
  hasLinkedGoogleClient: Boolean(firebaseConfig.oAuthClientId?.trim()),
};

export interface PendingAccountLink {
  providerId: SmartPaySocialProviderId;
  providerLabel: string;
  email: string | null;
}

export type AuthFailureKind =
  | "unauthorized_domain"
  | "operation_not_allowed"
  | "popup_blocked"
  | "popup_cancelled"
  | "account_conflict"
  | "invalid_credential"
  | "email_in_use"
  | "weak_password"
  | "invalid_email"
  | "rate_limited"
  | "network"
  | "unknown";

export interface ClassifiedAuthError {
  kind: AuthFailureKind;
  code: string;
  message: string;
  providerId?: SmartPaySocialProviderId;
  hostname?: string;
  conflictEmail?: string | null;
}

export type SocialSignInOutcome =
  | { status: "signed_in"; user: User; linkedProvider: SmartPaySocialProviderId | null }
  | { status: "redirecting"; providerId: SmartPaySocialProviderId };

export type RedirectResolutionResult =
  | { status: "none" }
  | { status: "signed_in"; user: User; providerId: SmartPaySocialProviderId | null }
  | { status: "error"; detail: ClassifiedAuthError };

// Keep pending OAuth credentials strictly in memory (never localStorage or URL params).
let pendingLinkState: (PendingAccountLink & { credential: AuthCredential }) | null = null;
let authReadyPromise: Promise<User | null> | null = null;
let redirectResultPromise: Promise<RedirectResolutionResult> | null = null;

function isSocialProviderId(value: string | null | undefined): value is SmartPaySocialProviderId {
  return (
    value === "google.com" ||
    value === "apple.com" ||
    value === "microsoft.com" ||
    value === "github.com"
  );
}

function safeCurrentHostname(): string | undefined {
  if (typeof window === "undefined") return undefined;
  return window.location.hostname || undefined;
}

function buildFallbackHint(
  failedLabel: string,
  enabledAlternatives: string[] = []
): string {
  const usable = enabledAlternatives.filter(
    (name) => name.toLowerCase() !== failedLabel.toLowerCase()
  );
  if (usable.length === 0) {
    return "Use Email & Password for now.";
  }
  return `Use ${usable.join(", ")} or Email & Password for now.`;
}

function createProviderInstance(providerId: SmartPaySocialProviderId): AuthProvider {
  if (providerId === "google.com") {
    const provider = new GoogleAuthProvider();
    provider.addScope("email");
    provider.addScope("profile");
    provider.setCustomParameters({ prompt: "select_account" });
    return provider;
  }

  const provider = new OAuthProvider(providerId);
  if (providerId === "apple.com") {
    provider.addScope("email");
    provider.addScope("name");
  } else if (providerId === "microsoft.com") {
    provider.addScope("openid");
    provider.addScope("profile");
    provider.addScope("email");
    provider.setCustomParameters({ prompt: "select_account" });
  } else if (providerId === "github.com") {
    provider.addScope("read:user");
    provider.addScope("user:email");
  }
  return provider;
}

function shouldFallbackToRedirect(code: string): boolean {
  return (
    code === "auth/popup-blocked" ||
    code === "auth/operation-not-supported-in-this-environment" ||
    code === "auth/web-storage-unsupported"
  );
}

function extractErrorCode(error: unknown): string {
  if (typeof error === "object" && error !== null && "code" in error) {
    return String((error as { code: unknown }).code);
  }
  return "";
}

function extractErrorEmail(error: unknown): string | null {
  if (typeof error !== "object" || error === null || !("customData" in error)) {
    return null;
  }
  const customData = (error as { customData?: unknown }).customData;
  if (typeof customData === "object" && customData !== null && "email" in customData) {
    const email = (customData as { email?: unknown }).email;
    return typeof email === "string" && email.trim() ? email.trim() : null;
  }
  return null;
}

function savePendingRedirectProvider(providerId: SmartPaySocialProviderId): void {
  try {
    sessionStorage.setItem(PENDING_REDIRECT_KEY, providerId);
  } catch {
    // Session storage may be restricted in sandboxed browsers; redirect still proceeds.
  }
}

function consumePendingRedirectProvider(): SmartPaySocialProviderId | null {
  try {
    const raw = sessionStorage.getItem(PENDING_REDIRECT_KEY);
    sessionStorage.removeItem(PENDING_REDIRECT_KEY);
    return isSocialProviderId(raw) ? raw : null;
  } catch {
    return null;
  }
}

export function getRuntimeUnavailableProviders(): SmartPaySocialProviderId[] {
  try {
    const raw = sessionStorage.getItem(UNAVAILABLE_PROVIDERS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((item): item is SmartPaySocialProviderId => isSocialProviderId(item));
  } catch {
    return [];
  }
}

export function markProviderUnavailableForSession(providerId: SmartPaySocialProviderId): void {
  try {
    const current = new Set(getRuntimeUnavailableProviders());
    current.add(providerId);
    sessionStorage.setItem(UNAVAILABLE_PROVIDERS_KEY, JSON.stringify(Array.from(current)));
  } catch {
    // Ignore storage restriction errors.
  }
}

export function clearUnavailableProvidersForSession(): void {
  try {
    sessionStorage.removeItem(UNAVAILABLE_PROVIDERS_KEY);
  } catch {
    // Ignore storage restriction errors.
  }
}

export function getPendingLinkState(): PendingAccountLink | null {
  if (!pendingLinkState) return null;
  return {
    providerId: pendingLinkState.providerId,
    providerLabel: pendingLinkState.providerLabel,
    email: pendingLinkState.email,
  };
}

export function clearPendingLink(): void {
  pendingLinkState = null;
}

export async function linkPendingCredentialIfAny(
  user: User
): Promise<SmartPaySocialProviderId | null> {
  if (!pendingLinkState) return null;
  const pending = pendingLinkState;
  pendingLinkState = null;
  try {
    await linkWithCredential(user, pending.credential);
    return pending.providerId;
  } catch (error) {
    const code = extractErrorCode(error);
    if (code === "auth/provider-already-linked") {
      return pending.providerId;
    }
    return null;
  }
}

/**
 * Waits once for Firebase Auth to restore an existing browser session on initial load.
 */
export function waitForAuthReady(): Promise<User | null> {
  if (!authReadyPromise) {
    authReadyPromise = new Promise((resolve) => {
      const unsubscribe = onAuthStateChanged(
        auth,
        (user) => {
          unsubscribe();
          resolve(user);
        },
        () => {
          unsubscribe();
          resolve(null);
        }
      );
    });
  }
  return authReadyPromise;
}

export async function getFirebaseIdToken(): Promise<string | null> {
  const user = auth.currentUser ?? (await waitForAuthReady());
  if (!user) return null;
  try {
    return await user.getIdToken();
  } catch {
    return null;
  }
}

export function classifyFirebaseAuthError(
  error: unknown,
  providerLabel = "Sign-in",
  options?: {
    providerId?: SmartPaySocialProviderId;
    enabledAlternatives?: string[];
  }
): ClassifiedAuthError {
  const code = extractErrorCode(error);
  const hostname = safeCurrentHostname();
  const providerId = options?.providerId;

  switch (code) {
    case "auth/unauthorized-domain":
      return {
        kind: "unauthorized_domain",
        code,
        providerId,
        hostname,
        message: hostname
          ? `This domain (${hostname}) is not yet authorized in Firebase Authentication. Add it under Authorized domains in the Setup guide below.`
          : `This domain is not yet authorized in Firebase Authentication. Add it under Authorized domains in the Setup guide below.`,
      };

    case "auth/operation-not-allowed": {
      if (providerId) {
        markProviderUnavailableForSession(providerId);
      }
      const fallback = buildFallbackHint(providerLabel, options?.enabledAlternatives);
      return {
        kind: "operation_not_allowed",
        code,
        providerId,
        message: `${providerLabel} sign-in is not yet enabled in Firebase Authentication for this workspace. ${fallback}`,
      };
    }

    case "auth/popup-closed-by-user":
    case "auth/cancelled-popup-request":
      return {
        kind: "popup_cancelled",
        code,
        providerId,
        message: `${providerLabel} sign-in was cancelled before finishing.`,
      };

    case "auth/popup-blocked":
    case "auth/operation-not-supported-in-this-environment":
    case "auth/web-storage-unsupported":
      return {
        kind: "popup_blocked",
        code,
        providerId,
        message: "Your browser blocked the sign-in popup. Redirecting or retry after allowing popups.",
      };

    case "auth/account-exists-with-different-credential": {
      const conflictEmail = extractErrorEmail(error);
      const credential =
        typeof error === "object" && error !== null
          ? OAuthProvider.credentialFromError(error as never) ??
            GoogleAuthProvider.credentialFromError(error as never)
          : null;
      if (providerId && credential) {
        pendingLinkState = {
          providerId,
          providerLabel,
          email: conflictEmail,
          credential,
        };
      }
      const emailPart = conflictEmail ? ` (${conflictEmail})` : "";
      return {
        kind: "account_conflict",
        code,
        providerId,
        conflictEmail,
        message: pendingLinkState
          ? `An account already exists for this email${emailPart}. Sign in once with your existing method and we will link ${providerLabel} automatically.`
          : `An account already exists for this email${emailPart} using a different sign-in method.`,
      };
    }

    case "auth/invalid-credential":
    case "auth/wrong-password":
    case "auth/user-not-found":
      return {
        kind: "invalid_credential",
        code,
        providerId,
        message: "Incorrect email or password. Double-check your details or reset your password.",
      };

    case "auth/email-already-in-use":
      return {
        kind: "email_in_use",
        code,
        providerId,
        message: "An account with this email already exists. Try signing in instead.",
      };

    case "auth/weak-password":
      return {
        kind: "weak_password",
        code,
        providerId,
        message: "Choose a stronger password with at least 8 characters.",
      };

    case "auth/invalid-email":
      return {
        kind: "invalid_email",
        code,
        providerId,
        message: "Enter a valid email address.",
      };

    case "auth/too-many-requests":
      return {
        kind: "rate_limited",
        code,
        providerId,
        message: "Too many attempts. Please wait a moment and try again.",
      };

    case "auth/network-request-failed":
      return {
        kind: "network",
        code,
        providerId,
        message: "Network error. Check your connection and try again.",
      };

    default:
      return {
        kind: "unknown",
        code,
        providerId,
        message:
          error instanceof Error && error.message
            ? error.message
            : `${providerLabel} sign-in could not be completed.`,
      };
  }
}

export function formatFirebaseAuthError(
  error: unknown,
  providerLabel = "Sign-in",
  options?: {
    providerId?: SmartPaySocialProviderId;
    enabledAlternatives?: string[];
  }
): string {
  return classifyFirebaseAuthError(error, providerLabel, options).message;
}

export class SmartPayAuthError extends Error {
  readonly detail: ClassifiedAuthError;

  constructor(detail: ClassifiedAuthError) {
    super(detail.message);
    this.name = "SmartPayAuthError";
    this.detail = detail;
  }
}

/**
 * Resolves a redirect sign-in result once per page load so fallback redirects complete seamlessly.
 */
export function consumePendingRedirectSignIn(): Promise<RedirectResolutionResult> {
  if (!redirectResultPromise) {
    redirectResultPromise = (async (): Promise<RedirectResolutionResult> => {
      try {
        const credential = await getRedirectResult(auth);
        const pendingProvider = consumePendingRedirectProvider();
        if (!credential?.user) {
          return { status: "none" };
        }
        const resolvedProvider = isSocialProviderId(credential.providerId)
          ? credential.providerId
          : pendingProvider;
        return {
          status: "signed_in",
          user: credential.user,
          providerId: resolvedProvider,
        };
      } catch (error) {
        const pendingProvider = consumePendingRedirectProvider();
        const label = pendingProvider ? SOCIAL_PROVIDER_LABELS[pendingProvider] : "Sign-in";
        const detail = classifyFirebaseAuthError(error, label, {
          providerId: pendingProvider ?? undefined,
        });
        return { status: "error", detail };
      }
    })();
  }
  return redirectResultPromise;
}

/**
 * Signs in with Google, Apple, Microsoft, or GitHub using Firebase Auth.
 * Attempts popup first, then automatically falls back to redirect when popups are blocked
 * or unsupported in the current browser frame.
 */
export async function signInWithSocialProvider(
  providerId: SmartPaySocialProviderId,
  options?: { enabledAlternatives?: string[] }
): Promise<SocialSignInOutcome> {
  const provider = createProviderInstance(providerId);
  const label = SOCIAL_PROVIDER_LABELS[providerId];

  try {
    const credential = await signInWithPopup(auth, provider);
    const linkedProvider = await linkPendingCredentialIfAny(credential.user);
    return { status: "signed_in", user: credential.user, linkedProvider };
  } catch (error) {
    const code = extractErrorCode(error);
    if (shouldFallbackToRedirect(code)) {
      savePendingRedirectProvider(providerId);
      try {
        await signInWithRedirect(auth, provider);
        return { status: "redirecting", providerId };
      } catch (redirectError) {
        consumePendingRedirectProvider();
        const detail = classifyFirebaseAuthError(redirectError, label, {
          providerId,
          enabledAlternatives: options?.enabledAlternatives,
        });
        throw new SmartPayAuthError(detail);
      }
    }

    const detail = classifyFirebaseAuthError(error, label, {
      providerId,
      enabledAlternatives: options?.enabledAlternatives,
    });
    throw new SmartPayAuthError(detail);
  }
}

export async function signInWithGoogle(): Promise<User> {
  const outcome = await signInWithSocialProvider("google.com");
  if (outcome.status === "redirecting") {
    throw new Error("Redirecting to Google sign-in…");
  }
  return outcome.user;
}

export async function signInWithOAuthProvider(providerId: SmartPayOAuthProvider): Promise<User> {
  const outcome = await signInWithSocialProvider(providerId);
  if (outcome.status === "redirecting") {
    throw new Error(`Redirecting to ${SOCIAL_PROVIDER_LABELS[providerId]} sign-in…`);
  }
  return outcome.user;
}

export async function signInWithEmailPassword(
  email: string,
  password: string
): Promise<{ user: User; linkedProvider: SmartPaySocialProviderId | null }> {
  try {
    const credential = await signInWithEmailAndPassword(auth, email.trim(), password);
    const linkedProvider = await linkPendingCredentialIfAny(credential.user);
    return { user: credential.user, linkedProvider };
  } catch (error) {
    throw new SmartPayAuthError(classifyFirebaseAuthError(error, "Sign-in"));
  }
}

export async function signUpWithEmailPassword(
  email: string,
  password: string,
  displayName: string
): Promise<User> {
  try {
    const credential = await createUserWithEmailAndPassword(auth, email.trim(), password);
    if (displayName.trim()) {
      await updateProfile(credential.user, { displayName: displayName.trim() });
    }
    try {
      await sendEmailVerification(credential.user);
    } catch {
      // Verification email dispatch may be throttled; account creation still succeeded.
    }
    return credential.user;
  } catch (error) {
    throw new SmartPayAuthError(classifyFirebaseAuthError(error, "Account creation"));
  }
}

export async function sendPasswordReset(email: string): Promise<void> {
  try {
    await sendPasswordResetEmail(auth, email.trim());
  } catch (error) {
    throw new SmartPayAuthError(classifyFirebaseAuthError(error, "Password reset"));
  }
}

export async function signOutFromFirebase(): Promise<void> {
  clearPendingLink();
  await signOut(auth);
}
