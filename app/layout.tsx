import "@fontsource/inter/400.css";
import "@fontsource/inter/500.css";
import "@fontsource/inter/600.css";
import "./style.css";
import "./house/auth.css";
import type { ReactNode } from "react";
import "./house/motion.css";
import "./house/standard.css";
import "./house/bridge.css";
import { themeScript } from "./house/theme";
import { PageIdentity } from "./house/page-identity";
export const metadata = { title: "Neander Content Calendar", description: "A private marketing content workspace." };
export default function Layout({ children }: { children: ReactNode }) {
  return <html lang="en" suppressHydrationWarning><head><script dangerouslySetInnerHTML={{ __html: themeScript.replace('getItem("theme")', 'getItem("theme") || localStorage.getItem("cadence-theme")') }} /></head><body><PageIdentity product="Neander Content Calendar" />{children}</body></html>;
}
