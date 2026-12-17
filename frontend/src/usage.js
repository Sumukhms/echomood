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
    if (["visit", "browser", "promise", "render"].includes(kind)) {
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

export function monitor() {
  window.addEventListener("error", () => report("browser"));
  window.addEventListener("unhandledrejection", () => report("promise"));
  // Start waking the backend while the login screen is rendering.
  if (!readSession()) axios.get(apiBaseUrl + "/api/health", {timeout:90000}).catch(() => {});
}
