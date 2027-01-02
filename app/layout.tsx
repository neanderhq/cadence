import "@fontsource/inter/400.css";
import "@fontsource/inter/500.css";
import "@fontsource/inter/600.css";
import "./style.css";
import "./house/auth.css";
import type { ReactNode } from "react";
import "./house/motion.css";
import "./house/actions-and-data.css";
import "./house/standard.css";
import "./house/bridge.css";
import { themeScript } from "./house/theme";
import { PageIdentity } from "./house/page-identity";
export const metadata = { icons: { icon: [{ url: "/product-mark.svg?v=6baaeb879c41", sizes: "any", type: "image/svg+xml" }, { url: "/product-mark-16.png?v=6baaeb879c41", sizes: "16x16", type: "image/png" }, { url: "/product-mark-32.png?v=6baaeb879c41", sizes: "32x32", type: "image/png" }, { url: "/product-mark-48.png?v=6baaeb879c41", sizes: "48x48", type: "image/png" }], apple: [{ url: "/product-mark-180.png?v=6baaeb879c41", sizes: "180x180", type: "image/png" }] }, title: "Neander Content Calendar", description: "A private marketing content workspace." };
export default function Layout({ children }: { children: ReactNode }) {
  return <html lang="en" suppressHydrationWarning><head><script dangerouslySetInnerHTML={{ __html: themeScript.replace('getItem("theme")', 'getItem("theme") || localStorage.getItem("cadence-theme")') }} /></head><body><PageIdentity product="Neander Content Calendar" />{children}</body></html>;
}
