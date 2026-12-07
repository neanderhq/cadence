"use client";

import { deleteApp, initializeApp, type FirebaseOptions } from "@firebase/app";
import { connectAuthEmulator, createUserWithEmailAndPassword, initializeAuth, inMemoryPersistence, sendEmailVerification, signInWithEmailAndPassword, updateProfile } from "@firebase/auth";

type Exchange = { error?: { message: string } };
type Credentials = { email: string; password: string; name?: string };
type Configuration = FirebaseOptions & { tenantId: string; emulatorUrl?: string };
const path = "/api/auth/managed";
const failure = (message: string): Exchange => ({ error: { message } });

async function authenticate({ email, password, name }: Credentials, create: boolean): Promise<Exchange> {
  const signupName = create ? name?.trim() : undefined;
  if (signupName && signupName.length > 120) return failure("Name must be 120 characters or fewer.");
  const response = await fetch(path, { cache: "no-store" });
  if (!response.ok) return failure((await response.json()).error);
  const configuration: Configuration = await response.json();
  const app = initializeApp(configuration, "cadence-auth-" + crypto.randomUUID());
  try {
    const auth = initializeAuth(app, { persistence: inMemoryPersistence });
    auth.tenantId = configuration.tenantId;
    if (configuration.emulatorUrl) connectAuthEmulator(auth, configuration.emulatorUrl, { disableWarnings: true });
    const credential = await (create ? createUserWithEmailAndPassword : signInWithEmailAndPassword)(auth, email, password);
    if (signupName) await updateProfile(credential.user, { displayName: signupName });
    const exchanged = await fetch(path, {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ idToken: await credential.user.getIdToken(), name }),
    });
    if (exchanged.status === 428) {
      await sendEmailVerification(credential.user);
      return failure("We sent a verification email. Verify the address, then sign in to continue.");
    }
    return exchanged.ok ? {} : failure((await exchanged.json()).error);
  } catch (error) {
    const code = (error as { code?: string }).code;
    if (code === "auth/email-already-in-use") return failure("This email already has an account. Sign in to continue.");
    if (code === "auth/weak-password") return failure("Choose a stronger password and try again.");
    return failure("We couldn’t complete sign-in. Check your details and try again.");
  } finally {
    await deleteApp(app);
  }
}

export const authClient = {
  signIn: { email: (credentials: Credentials) => authenticate(credentials, false) },
  signUp: { email: (credentials: Credentials) => authenticate(credentials, true) },
  async signOut(): Promise<Exchange> {
    const response = await fetch(path, { method: "DELETE" });
    return response.ok ? {} : failure("We couldn’t sign you out. Please try again.");
  },
};
