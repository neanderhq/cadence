"use client";

import { deleteApp, initializeApp, type FirebaseOptions } from "@firebase/app";
import { connectAuthEmulator, createUserWithEmailAndPassword, initializeAuth, inMemoryPersistence, sendEmailVerification, sendPasswordResetEmail, signInWithEmailAndPassword, updateProfile } from "@firebase/auth";

type Exchange = { verification?: { resend: () => Promise<void>; dispose: () => Promise<void> }; error?: { message: string } };
type Credentials = { email: string; password: string; name?: string };
type Configuration = FirebaseOptions & { tenantId: string; emulatorUrl?: string };
const path = "/api/auth/managed";
const failure = (message: string): Exchange => ({ error: { message } });

async function authenticate({ email, password, name }: Credentials, create: boolean, reset = false): Promise<Exchange> {
  const signupName = create ? name?.trim() : undefined;
  if (signupName && signupName.length > 120) return failure("Name must be 120 characters or fewer.");
  const response = await fetch(path, { cache: "no-store" });
  if (!response.ok) return failure((await response.json()).error);
  const configuration: Configuration = await response.json();
  const app = initializeApp(configuration, "cadence-auth-" + crypto.randomUUID());
  let awaitingVerification = false;
  try {
    const auth = initializeAuth(app, { persistence: inMemoryPersistence });
    auth.tenantId = configuration.tenantId;
    if (configuration.emulatorUrl) connectAuthEmulator(auth, configuration.emulatorUrl, { disableWarnings: true });
    if (reset) {
      await sendPasswordResetEmail(auth, email);
      return {};
    }
    const credential = await (create ? createUserWithEmailAndPassword : signInWithEmailAndPassword)(auth, email, password);
    if (signupName) await updateProfile(credential.user, { displayName: signupName });
    const exchanged = await fetch(path, {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ idToken: await credential.user.getIdToken(), name }),
    });
    if (exchanged.status === 428) {
      await sendEmailVerification(credential.user);
      awaitingVerification = true;
      return { verification: {
        resend: () => sendEmailVerification(credential.user),
        dispose: () => deleteApp(app),
      } };
    }
    return exchanged.ok ? {} : failure((await exchanged.json()).error);
  } catch (error) {
    const code = (error as { code?: string }).code;
    if (reset) return code === "auth/user-not-found" ? {} : failure("Couldn’t request a reset. Please try again later.");
    if (code === "auth/email-already-in-use") return failure("This email already has an account. Sign in to continue.");
    if (code === "auth/weak-password") return failure("Choose a stronger password and try again.");
    return failure("We couldn’t complete sign-in. Check your details and try again.");
  } finally {
    if (!awaitingVerification) await deleteApp(app);
  }
}

export const authClient = {
  reset: (email: string) => authenticate({ email, password: "" }, false, true),
  signIn: { email: (credentials: Credentials) => authenticate(credentials, false) },
  signUp: { email: (credentials: Credentials) => authenticate(credentials, true) },
  async signOut(): Promise<Exchange> {
    const response = await fetch(path, { method: "DELETE" });
    return response.ok ? {} : failure("We couldn’t sign you out. Please try again.");
  },
};
