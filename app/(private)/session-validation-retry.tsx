import { buttonVariants } from "../../components/ui/button";

export function SessionValidationRetry() {
  return (
    <main className="mx-auto max-w-md space-y-4 px-6 py-16">
      <h1 className="text-xl font-semibold">Session validation is busy</h1>
      <p className="text-muted-foreground">Wait a few seconds, then try again.</p>
      {/* Reload the current page with its query string and session cookie. */}
      <a href="" className={buttonVariants()}>Try again</a>
    </main>
  );
}
