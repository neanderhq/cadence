import { redirect } from "next/navigation";
import { settingsHref } from "./sections";

export default function SettingsPage() {
  redirect(settingsHref("profile"));
}
