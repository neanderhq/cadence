import type { ReactNode } from "react";

export const dynamic = "force-dynamic";

// Each private page requires a session before loading data, with its own return URL.
export default function PrivateLayout({ children }: { children: ReactNode }) {
  return children;
}
