"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState, type FormEvent } from "react";
import { boardReturn } from "@/lib/board-return";
import { AccountField, AccountPage, EmailField } from "./house/account";
import { PasswordField, SignInPage } from "./house/auth";
import { authClient } from "./auth-client";

type Props = { mode: "login" | "signup"; expired?: boolean };

export function AuthForm({ mode, expired = false }: Props) {
  const router = useRouter();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [ready, setReady] = useState(false);
  const isSignup = mode === "signup";
  const [reset, setReset] = useState(false);
  const [address, setAddress] = useState("");
  const [sent, setSent] = useState(false);
  const [seconds, setSeconds] = useState(0);
  const [destination, setDestination] = useState("/");
  const [verification, setVerification] = useState<Awaited<ReturnType<typeof authClient.signIn.email>>["verification"]>();
  const suffix = destination === "/" ? "" : "?returnTo=" + encodeURIComponent(destination);
  useEffect(() => () => { void verification?.dispose(); }, [verification]);
  useEffect(() => {
    if (!seconds) return;
    const timer = setTimeout(() => setSeconds(seconds - 1), 1000);
    return () => clearTimeout(timer);
  }, [seconds]);

  async function resend() {
    if (!verification || busy || seconds) return;
    setBusy(true);
    setError("");
    try {
      await verification.resend();
      setSeconds(60);
    } catch {
      setError("Couldn’t resend. Please wait a minute and try again.");
    } finally {
      setBusy(false);
    }
  }

  function backToForm() {
    setVerification(undefined);
    setSent(false);
    setReset(false);
    setError("");
  }

  useEffect(() => {
    setDestination(boardReturn(new URLSearchParams(window.location.search).get("returnTo")));
    setReady(true);
  }, []);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    setBusy(true);
    const form = new FormData(event.currentTarget);
    const email = String(form.get("email") ?? "").trim();
    const password = String(form.get("password") ?? "");
    const name = String(form.get("name") ?? "").trim();

    try {
      const result = reset ? await authClient.reset(email) : isSignup
        ? await authClient.signUp.email({ name, email, password })
        : await authClient.signIn.email({ email, password });
      if (result.error) {
        setError(result.error.message || "We couldn’t complete that request. Check your details and try again.");
        return;
      }
      if (reset || result.verification) {
        setAddress(email);
        setVerification(result.verification);
        setSeconds(result.verification ? 60 : 0);
        setSent(true);
        return;
      }
      router.replace(destination);
      router.refresh();
    } catch {
      setError("We couldn’t reach the server. Check your connection and try again.");
    } finally {
      setBusy(false);
    }
  }

  const back = <button type="button" data-action="secondary" disabled={busy} onClick={backToForm}>Back to sign in</button>;
  const signIn = <Link data-action="secondary" href={"/login" + suffix}>Back to sign in</Link>;
  const email = <EmailField value={address} onChange={event => setAddress(event.target.value)} />;

  if (sent) return <AccountPage title="Check your email" error={error}
    description={verification ? "Open the link in it, then sign in." : "The link in it lets you choose a new password."}
    notice={verification ? `We sent a verification email to ${address}.` : `If ${address} has an account, a reset link is on its way.`}
    options={<>
      {isSignup ? signIn : back}
      {verification && <button type="button" data-action="secondary" disabled={busy || seconds > 0} onClick={resend}>{seconds ? `Resend in ${seconds}s` : "Resend verification email"}</button>}
      {isSignup && <button type="button" data-action="secondary" disabled={busy} onClick={backToForm}>Edit email address</button>}
    </>} />;
  if (reset) return <AccountPage title="Reset your password" description="Enter your account email to get a reset link." submit="Send reset link"
    busy={busy} error={error} onSubmit={submit} options={back}>{email}</AccountPage>;
  if (isSignup) return <AccountPage title="Create an account" description="You’ll get your own private workspace." submit="Create account"
    busy={busy || !ready} error={error} onSubmit={submit} options={signIn}>
    <AccountField id="name" label="Name" autoComplete="name" maxLength={120} />
    {email}
    <PasswordField autoComplete="new-password" minLength={12} maxLength={128} aria-describedby="password-help">
      <p data-auth-hint="" id="password-help">Use at least 12 characters.</p>
    </PasswordField>
  </AccountPage>;
  return <SignInPage ready={ready} busy={busy} error={error}
    notice={expired ? "Your session expired. Please sign in again." : undefined} email={address} onEmail={setAddress}
    onSubmit={submit} recover={() => { setReset(true); setError(""); }}
    options={<Link data-action="secondary" href={"/signup" + suffix}>Create an account</Link>} />;
}
