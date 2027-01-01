"use client";

import { useEffect, useState } from "react";
import {
  resolveTheme,
  storedThemePreference,
  THEME_PREFERENCES,
  THEME_STORAGE_KEY,
  type ThemePreference,
} from "../lib/theme";

function systemPrefersDark() {
  return window.matchMedia("(prefers-color-scheme: dark)").matches;
}

function applyTheme(preference: ThemePreference, systemDark: boolean) {
  const root = document.documentElement;
  const theme = resolveTheme(preference, systemDark);
  root.dataset.theme = theme;
  root.dataset.themePreference = preference;
  root.style.colorScheme = theme;
}

export function ThemeControl() {
  const [preference, setPreference] = useState<ThemePreference>("system");

  useEffect(() => {
    const media = window.matchMedia("(prefers-color-scheme: dark)");
    const initialPreference = storedThemePreference(window.localStorage.getItem(THEME_STORAGE_KEY));
    const changeSystemTheme = () => {
      if (document.documentElement.dataset.themePreference === "system") applyTheme("system", media.matches);
    };

    applyTheme(initialPreference, media.matches);
    const animationFrame = window.requestAnimationFrame(() => setPreference(initialPreference));
    media.addEventListener("change", changeSystemTheme);
    return () => {
      window.cancelAnimationFrame(animationFrame);
      media.removeEventListener("change", changeSystemTheme);
    };
  }, []);

  const selectTheme = (nextPreference: ThemePreference) => {
    applyTheme(nextPreference, systemPrefersDark());
    window.localStorage.setItem(THEME_STORAGE_KEY, nextPreference);
    setPreference(nextPreference);
  };

  return (
    <div className="theme-control" role="group" aria-label="Color theme">
      {THEME_PREFERENCES.map((option) => (
        <button className={preference === option ? "active" : ""} key={option} type="button" aria-pressed={preference === option} onClick={() => selectTheme(option)}>
          {option === "system" ? "AUTO" : option.toUpperCase()}
        </button>
      ))}
    </div>
  );
}
