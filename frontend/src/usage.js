import axios from "axios";
import { apiBaseUrl, readSession } from "./api";

let owner;
let first = true;
const sent = new Set();

export function sharing() {
  return localStorage.getItem("echo_usage") !== "off" && navigator.globalPrivacyControl !== true;
}

export function report(kind, fields = {}) {
  try {
    const user = readSession()?.username;
    if (!user || !sharing()) return;
    if (user !== owner) {
      owner = user;
      first = true;
      sent.clear();
    }
    if (["visit", "home", "songs", "browser", "promise", "render"].includes(kind)) {
      if (sent.has(kind)) return;
      sent.add(kind);
    }
    if (kind === "start" && first) {
      first = false;
      fields.firstMs = Math.round(performance.now());
    }
    axios.post(apiBaseUrl + "/api/usage", {kind, ...fields}, {timeout:8000}).catch(() => {});
  } catch { /* Reporting must never interrupt playback. */ }
}

// Signed-out visitors: only adds one to today's total, with nothing about who it was
export function countVisit(kind) {
  try {
    if (!sharing() || sessionStorage.getItem("echo_counted_" + kind)) return;
    sessionStorage.setItem("echo_counted_" + kind, "1");
    axios.post(apiBaseUrl + "/api/usage/visit", {kind}, {timeout:8000}).catch(() => {});
  } catch { /* storage blocked */ }
}

const djVoiceKey = (username) => "echomood_dj_voice_" + username;
export const djVoiceOn = (username) => localStorage.getItem(djVoiceKey(username)) !== "off";
export function setDjVoice(username, on) {
  localStorage.setItem(djVoiceKey(username), on ? "on" : "off");
  if (!on) window.speechSynthesis?.cancel();
}

export function monitor() {
  window.addEventListener("error", () => report("browser"));
  window.addEventListener("unhandledrejection", () => report("promise"));
  // Start waking the backend while the login screen is rendering.
  if (!readSession()) axios.get(apiBaseUrl + "/api/health", {timeout:90000}).catch(() => {});
}
