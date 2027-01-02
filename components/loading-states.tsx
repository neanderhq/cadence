import { AppLoader, PageLoader } from "../app/house/motion";
import { CadenceLogo } from "./cadence-logo";

/** The app opens: the logo in the middle of the screen. */
export function AppLoading() {
  return <AppLoader mark={<CadenceLogo />} label="Loading Neander Content Calendar…" />;
}

/** A page or a whole card loads: the logo in the middle of the content. */
export function ContentLoading({ label }: { label: string }) {
  return <PageLoader mark={<CadenceLogo />} label={label} />;
}
