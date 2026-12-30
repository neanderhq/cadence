"use client";

import { SignInPage } from "./house/auth";
import { boardReturn } from "@/lib/board-return";
import { Eye, EyeOff } from "lucide-react";
import { CadenceLogo } from "@/components/cadence-logo";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Label } from "@/components/ui/label";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState, type FormEvent } from "react";
import { authClient } from "./auth-client";

type Props = { mode: "login" | "signup"; expired?: boolean };

export function AuthForm({ mode, expired = false }: Props) {
  const router = useRouter();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [ready, setReady] = useState(false);
  const isSignup = mode === "signup";
  const [reset, setReset] = useState(false);
  const [visible, setVisible] = useState(false);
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
    setVisible(false);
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

  if (!isSignup && !sent && !reset) return <SignInPage ready={ready} busy={busy} error={error}
    notice={expired ? "Your session expired. Please sign in again." : undefined} email={address}
    onSubmit={submit} recover={() => { setReset(true); setError(""); }}
    options={<Link data-action="secondary" href={"/signup" + suffix}>Create an account</Link>} />;
  return (
    <main className="auth-page">
      <Link href="/" className="brand auth-brand"><CadenceLogo />Neander Content Calendar</Link>
      <Card className="auth-card">
        <CardHeader>
          <CardTitle><h1 className="text-2xl font-semibold tracking-tight">{sent ? "Check your email" : reset ? "Reset your password" : isSignup ? "Create your account" : "Welcome back"}</h1></CardTitle>
          {!sent && <CardDescription>{reset ? "Enter your account email to request a password reset link." : isSignup ? "Verify your email, then sign in to open your private workspace." : "Sign in to open your private workspace."}</CardDescription>}
        </CardHeader>
        <CardContent>
          {expired && !sent && !reset && <p className="error mb-5" role="status">Your session expired. Please sign in again.</p>}
          {error && <p className="error mb-5" role="alert">{error}</p>}
          {sent ? <div className="grid gap-4">
            <p role="status" className="text-sm break-words">{verification ? <>We sent a verification email to <strong>{address}</strong>. Follow the link, then sign in.</> :
              <>If an account exists for <strong>{address}</strong>, check your inbox for a password reset link.</>}</p>
            {isSignup ? <Button asChild><Link href={"/login" + suffix}>Sign in</Link></Button> : <Button onClick={backToForm}>Back to sign in</Button>}
            {verification && <Button variant="outline" disabled={busy || seconds > 0} onClick={resend}>{seconds ? `Resend in ${seconds}s` : "Resend verification email"}</Button>}
            {isSignup && <Button variant="ghost" disabled={busy} onClick={backToForm}>Edit email address</Button>}
          </div> : <><form className="grid gap-5" method="post" onSubmit={submit}>
            {isSignup && <div className="grid gap-2"><Label htmlFor="auth-name">Name</Label><Input id="auth-name" name="name" autoComplete="name" required maxLength={120} /></div>}
            <div className="grid gap-2"><Label htmlFor="auth-email">Email address</Label><Input id="auth-email" defaultValue={address} name="email" type="email" autoComplete="email" required maxLength={254} /></div>
            {!reset && <div className="grid gap-2">
              <Label htmlFor="auth-password">Password</Label>
              <div className="relative">
                <Input id="auth-password" className="pr-12" name="password" aria-describedby={isSignup ? "password-help" : undefined} type={visible ? "text" : "password"} autoComplete={isSignup ? "new-password" : "current-password"} required minLength={isSignup ? 12 : undefined} maxLength={128} />
                <button type="button" aria-label={visible ? "Hide password" : "Show password"} className="absolute right-0 top-0 grid size-11 place-items-center text-muted-foreground" onClick={() => setVisible(!visible)}>{visible ? <EyeOff size={17}/> : <Eye size={17}/>}</button>
              </div>
              {isSignup ? <p id="password-help" className="text-sm text-muted-foreground">Use 12–128 characters.</p> :
                <button type="button" className="justify-self-end text-sm hover:underline" disabled={busy} onClick={() => { setReset(true); setError(""); }}>Forgot password?</button>}
            </div>}
            <Button type="submit" size="lg" className="auth-submit" disabled={!ready || busy}>{busy ? "Please wait…" : reset ? "Send reset link" : isSignup ? "Create account" : "Sign in"}</Button>
          </form>
          <div className="auth-secondary">
            {reset ? <Button variant="secondary" disabled={busy} onClick={backToForm}>Back to sign in</Button> :
            <Button asChild variant="secondary" size="lg"><Link href={(isSignup ? "/login" : "/signup") + suffix}>{isSignup ? "Back to sign in" : "Create an account"}</Link></Button>}
            {isSignup && <p className="text-sm text-muted-foreground">If you used the previous sign-in system, contact a maintainer to recover your workspace.</p>}
          </div></>}
        </CardContent>
      </Card>
      <p className="auth-footer">Plan, review and publish content together.</p>
    </main>
  );
}
