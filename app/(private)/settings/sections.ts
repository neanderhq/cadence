import { CircleUserRound, Settings2, SunMoon } from "lucide-react";

/** What belongs to one person, then what belongs to the workspace. Everybody has a workspace of their own. */
export const settingsGroups = [
  { name: "You", sections: [{ id: "profile", label: "Profile", icon: CircleUserRound }, { id: "appearance", label: "Appearance", icon: SunMoon }] },
  { name: "Workspace", sections: [{ id: "general", label: "General", icon: Settings2 }] },
] as const;
const sections = settingsGroups.flatMap(group => [...group.sections]);
export type SettingsSection = (typeof sections)[number]["id"];

export const settingsHref = (id: SettingsSection) => `/settings/${id}`;
/** The section an address names, or the first one. */
export const settingsSection = (asked?: string) => sections.find(section => section.id === asked) ?? sections[0];
