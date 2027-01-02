"use client";

import { Monitor, Moon, Sun } from "lucide-react";
import { useSyncExternalStore } from "react";
import { ChoiceCards } from "../../house/choice-cards";
import { SettingRow } from "../../house/setting-row";
import { chooseTheme, readTheme, watchTheme, type Theme } from "./theme-choice";

const themes = [
  { value: "light", label: "Light", icon: Sun },
  { value: "dark", label: "Dark", icon: Moon },
  { value: "system", label: "System", note: "Follows your computer", icon: Monitor },
];

export function ThemeSetting() {
  const theme = useSyncExternalStore(watchTheme, readTheme, () => "system" as const);
  return <SettingRow id="theme" control="wide" label="Theme" help="Only for you, in this browser.">
    <ChoiceCards legend="Theme" options={themes} value={theme} onChange={value => chooseTheme(value as Theme)} />
  </SettingRow>;
}
