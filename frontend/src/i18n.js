import { useSyncExternalStore } from "react";

// Menu language, separate from the languages of the songs. English is built in; the others load
// only when chosen. Text without a translation yet simply stays in English.
export const UI_LANGUAGES = [
  { code: "en", name: "English" }, { code: "hi", name: "हिन्दी" }, { code: "kn", name: "ಕನ್ನಡ" },
  { code: "ta", name: "தமிழ்" }, { code: "te", name: "తెలుగు" },
];
const LOADERS = {
  hi: () => import("./locales/hi.js"), kn: () => import("./locales/kn.js"),
  ta: () => import("./locales/ta.js"), te: () => import("./locales/te.js"),
};
const KEY = "echomood_ui_language";
const listeners = new Set();
let current = "en";
let words = {};

export const t = (text) => words[text] || text;

export async function setUiLanguage(code, { remember = true } = {}) {
  try {
    words = LOADERS[code] ? (await LOADERS[code]()).default : {};
  } catch {
    return false; // offline: keep the language that is showing
  }
  current = LOADERS[code] ? code : "en";
  document.documentElement.lang = current;
  if (remember) localStorage.setItem(KEY, current);
  listeners.forEach((listener) => listener());
  return true;
}

const subscribe = (listener) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};
export const useUiLanguage = () => useSyncExternalStore(subscribe, () => current);

/** The saved choice, else a ?lang= link from a landing page, else the phone's own language. */
export function startUiLanguage() {
  const asked = new URLSearchParams(window.location.search).get("lang");
  if (LOADERS[asked] || asked === "en") return setUiLanguage(asked);
  const saved = localStorage.getItem(KEY);
  const code = saved || (navigator.language || "en").slice(0, 2);
  return LOADERS[code] ? setUiLanguage(code, { remember: false }) : Promise.resolve(true);
}
