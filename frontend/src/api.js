import axios from "axios";

const localApi = "http://localhost:5000";
export const apiBaseUrl = new URL(
  import.meta.env.VITE_API_BASE_URL ||
    (["localhost", "127.0.0.1"].includes(window.location.hostname)
      ? localApi
      : "https://sumukh25-echomood-api.hf.space"),
  window.location.origin,
).origin;

const sessionKey = "echomood_session";
const publicAuthPaths = new Set(["/api/auth/login", "/api/auth/register", "/api/auth/reset_password"]);
export const sessionExpiredEvent = "echomood:session-expired";

export function readSession() {
  try {
    const session = JSON.parse(sessionStorage.getItem(sessionKey));
    return session?.username && session?.token ? session : null;
  } catch {
    return null;
  }
}

export function saveSession(session) {
  sessionStorage.setItem(sessionKey, JSON.stringify(session));
}

export function clearSession() {
  window.echoStartup?.stop();
  sessionStorage.removeItem(sessionKey);
  localStorage.removeItem("echomood_user");
}

// Early responses are consumed once. Use the standard interceptor path for
// failures (including session expiry), subsequent refreshes and other origins.
export async function homeGet(path, signal) {
  const session = readSession();
  const early = window.echoStartup?.take(path);
  if (early) {
    const data = await early;
    if (signal.aborted || session?.token !== readSession()?.token) throw new axios.CanceledError();
    if (data) return { data };
  }
  return axios.get(apiBaseUrl + "/api" + path, { signal });
}

// On patchy mobile data a stalled request would otherwise spin forever. Uploads and
// mood analysis pass { timeout: 0 } because they can legitimately take longer.
axios.defaults.timeout = 60000;

axios.interceptors.request.use((config) => {
  const url = new URL(config.url, config.baseURL || apiBaseUrl);
  if (!url.pathname.startsWith("/api/")) return config;
  if (url.origin === localApi) config.url = `${apiBaseUrl}${url.pathname}${url.search}`;
  else if (url.origin !== apiBaseUrl) return config;
  else config.url = url.href;

  const session = readSession();
  if (session && !publicAuthPaths.has(url.pathname)) {
    config.headers.set("Authorization", `Bearer ${session.token}`);
  }
  return config;
});

axios.interceptors.response.use(undefined, (error) => {
  const session = readSession();
  if (session && error.response?.status === 401 &&
      error.config?.headers?.get("Authorization") === `Bearer ${session.token}`) {
    clearSession();
    window.dispatchEvent(new Event(sessionExpiredEvent));
  }
  return Promise.reject(error);
});
