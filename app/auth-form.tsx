"use client";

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

  useEffect(() => {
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
      const result = isSignup
        ? await authClient.signUp.email({ name, email, password })
        : await authClient.signIn.email({ email, password });
      if (result.error) {
        setError(result.error.message || "We couldn’t complete that request. Check your details and try again.");
        return;
      }
      router.replace("/");
      router.refresh();
    } catch {
      setError("We couldn’t reach the server. Check your connection and try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="auth-page">
      <Link href="/" className="brand auth-brand"><CadenceLogo />Cadence</Link>
      <Card className="auth-card">
        <CardHeader>
          <CardTitle><h1 className="text-2xl font-semibold tracking-tight">{isSignup ? "Create your account" : "Welcome back"}</h1></CardTitle>
          <CardDescription>{isSignup ? "Verify your email, then sign in to open your private workspace." : "Sign in to open your private workspace."}</CardDescription>
        </CardHeader>
        <CardContent>
          {expired && <p className="error mb-5" role="status">Your session expired. Please sign in again.</p>}
          {error && <p className="error mb-5" role="alert">{error}</p>}
          <form className="grid gap-5" method="post" onSubmit={submit}>
            {isSignup && <div className="grid gap-2"><Label htmlFor="auth-name">Name</Label><Input id="auth-name" name="name" autoComplete="name" required maxLength={120} /></div>}
            <div className="grid gap-2"><Label htmlFor="auth-email">Email address</Label><Input id="auth-email" name="email" type="email" autoComplete="email" required maxLength={254} /></div>
            <div className="grid gap-2"><Label htmlFor="auth-password">Password</Label><Input id="auth-password" name="password" type="password" autoComplete={isSignup ? "new-password" : "current-password"} required minLength={isSignup ? 12 : undefined} maxLength={128} /></div>
            <Button type="submit" size="lg" className="auth-submit" disabled={!ready || busy}>{busy ? "Please wait…" : isSignup ? "Create account" : "Sign in"}</Button>
          </form>
          <div className="auth-secondary">
            <Button asChild variant="secondary" size="lg"><Link href={isSignup ? "/login" : "/signup"}>{isSignup ? "Back to sign in" : "Create an account"}</Link></Button>
            {isSignup && <p className="text-sm text-muted-foreground">Returning from the previous sign-in system? Use the same email to reconnect your boards after verification.</p>}
          </div>
        </CardContent>
      </Card>
      <p className="auth-footer">Plan, review and publish content together.</p>
    </main>
  );
}
