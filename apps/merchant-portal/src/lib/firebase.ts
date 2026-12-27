import { initializeApp, getApps, getApp } from "firebase/app";
import {
  getAuth,
  GoogleAuthProvider,
  OAuthProvider,
  signInWithPopup,
  signInWithEmailAndPassword,
  createUserWithEmailAndPassword,
  sendEmailVerification,
  sendPasswordResetEmail,
  updateProfile,
  signOut,
  onAuthStateChanged,
  type User,
} from "firebase/auth";
import firebaseConfig from "../../../../firebase-applet-config.json";

const app = getApps().length ? getApp() : initializeApp(firebaseConfig);

export const auth = getAuth(app);
export const googleAuthProvider = new GoogleAuthProvider();
googleAuthProvider.setCustomParameters({ prompt: "select_account" });

export type SmartPayOAuthProvider = "apple.com" | "microsoft.com" | "github.com";

const OAUTH_LABELS: Record<SmartPayOAuthProvider, string> = {
  "apple.com": "Apple",
  "microsoft.com": "Microsoft",
  "github.com": "GitHub",
};

let authReadyPromise: Promise<User | null> | null = null;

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

export function formatFirebaseAuthError(error: unknown, providerLabel = "Sign-in"): string {
  const code =
    typeof error === "object" && error !== null && "code" in error
      ? String((error as { code: unknown }).code)
      : "";

  switch (code) {
    case "auth/operation-not-allowed":
    case "auth/unauthorized-domain":
      return `${providerLabel} sign-in is not yet enabled in this workspace's authentication settings. Use Google or Email & Password for now.`;
    case "auth/popup-closed-by-user":
    case "auth/cancelled-popup-request":
      return `${providerLabel} sign-in was cancelled.`;
    case "auth/popup-blocked":
      return "Your browser blocked the sign-in popup. Allow popups for this site and try again.";
    case "auth/account-exists-with-different-credential":
      return "An account already exists with this email using a different sign-in method.";
    case "auth/invalid-credential":
    case "auth/wrong-password":
    case "auth/user-not-found":
      return "Incorrect email or password. Double-check your details or reset your password.";
    case "auth/email-already-in-use":
      return "An account with this email already exists. Try signing in instead.";
    case "auth/weak-password":
      return "Choose a stronger password with at least 8 characters.";
    case "auth/invalid-email":
      return "Enter a valid email address.";
    case "auth/too-many-requests":
      return "Too many attempts. Please wait a moment and try again.";
    case "auth/network-request-failed":
      return "Network error. Check your connection and try again.";
    default:
      return error instanceof Error ? error.message : `${providerLabel} could not be completed.`;
  }
}

export async function signInWithGoogle(): Promise<User> {
  const credential = await signInWithPopup(auth, googleAuthProvider);
  return credential.user;
}

export async function signInWithOAuthProvider(providerId: SmartPayOAuthProvider): Promise<User> {
  const provider = new OAuthProvider(providerId);
  if (providerId === "microsoft.com") {
    provider.setCustomParameters({ prompt: "select_account" });
  }
  try {
    const credential = await signInWithPopup(auth, provider);
    return credential.user;
  } catch (error) {
    throw new Error(formatFirebaseAuthError(error, OAUTH_LABELS[providerId]));
  }
}

export async function signInWithEmailPassword(email: string, password: string): Promise<User> {
  try {
    const credential = await signInWithEmailAndPassword(auth, email.trim(), password);
    return credential.user;
  } catch (error) {
    throw new Error(formatFirebaseAuthError(error, "Sign-in"));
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
    throw new Error(formatFirebaseAuthError(error, "Account creation"));
  }
}

export async function sendPasswordReset(email: string): Promise<void> {
  try {
    await sendPasswordResetEmail(auth, email.trim());
  } catch (error) {
    throw new Error(formatFirebaseAuthError(error, "Password reset"));
  }
}

export async function signOutFromFirebase(): Promise<void> {
  await signOut(auth);
}
