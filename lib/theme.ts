export const THEME_PREFERENCES = ["system", "light", "dark"] as const;

export type ThemePreference = (typeof THEME_PREFERENCES)[number];
export type ResolvedTheme = Exclude<ThemePreference, "system">;

export const THEME_STORAGE_KEY = "train-a-robot-theme";

export function isThemePreference(value: unknown): value is ThemePreference {
  return typeof value === "string" && THEME_PREFERENCES.includes(value as ThemePreference);
}

export function resolveTheme(preference: ThemePreference, systemPrefersDark: boolean): ResolvedTheme {
  return preference === "system" ? (systemPrefersDark ? "dark" : "light") : preference;
}

export function storedThemePreference(value: string | null): ThemePreference {
  return isThemePreference(value) ? value : "system";
}

export function themeBootstrapScript() {
  return `(function(){try{var stored=localStorage.getItem('${THEME_STORAGE_KEY}');var preference=['system','light','dark'].indexOf(stored)!==-1?stored:'system';var dark=window.matchMedia('(prefers-color-scheme: dark)').matches;var theme=preference==='system'?(dark?'dark':'light'):preference;var root=document.documentElement;root.dataset.theme=theme;root.dataset.themePreference=preference;root.style.colorScheme=theme}catch(e){}})();`;
}
