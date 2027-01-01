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
const publicAuthPaths = new Set(["/api/auth/login", "/api/auth/register", "/api/auth/reset_password",
  "/api/auth/refresh", "/api/auth/logout"]);
export const sessionExpiredEvent = "echomood:session-expired";

// "Keep me signed in" sessions live in localStorage and carry a `refresh` key the server can
// cancel; other sessions live in this tab only.
export function readSession() {
  try {
    const session = JSON.parse(sessionStorage.getItem(sessionKey) || localStorage.getItem(sessionKey));
    return session?.username && session?.token ? session : null;
  } catch {
    return null;
  }
}

let activeOwner = readSession()?.username;
let generation = 0;
export function saveSession(session) {
  if (!sameLogin(session, readSession())) generation++;
  activeOwner = session.username;
  const [keep, drop] = session.refresh ? [localStorage, sessionStorage] : [sessionStorage, localStorage];
  drop.removeItem(sessionKey);
  keep.setItem(sessionKey, JSON.stringify(session));
}

export function clearSession() {
  generation++;
  activeOwner = undefined;
  window.echoStartup?.stop();
  const refresh = readSession()?.refresh;
  sessionStorage.removeItem(sessionKey);
  localStorage.removeItem(sessionKey);
  localStorage.removeItem("echomood_user");
  if (refresh) axios.post(apiBaseUrl + "/api/auth/logout", { refresh }).catch(() => {});
}

// Signing out in one tab signs out the others that shared the session
window.addEventListener("storage", (event) => {
  if (event.key !== sessionKey && event.key !== null) return;
  const owner = readSession()?.username;
  if (owner && owner !== activeOwner) {
    generation++;
    window.echoStartup?.stop();
    window.location.reload();
  }
  else if (!owner && activeOwner) window.dispatchEvent(new Event(sessionExpiredEvent));
});

const expiresSoon = (token) => {
  try {
    return JSON.parse(atob(token.split(".")[1].replace(/-/g, "+").replace(/_/g, "/"))).exp * 1000 < Date.now() + 60000;
  } catch {
    return false;
  }
};

// One renewal at a time, shared by every request that is waiting for it
const renewals = new Map();
function sameLogin(a, b) {
  return !!a && a.username === b?.username &&
    (a.refresh ? a.refresh === b.refresh : a.token === b.token);
}
function renewSession() {
  const session = readSession();
  if (!session?.refresh) return Promise.resolve(null);
  if (renewals.has(session.refresh)) return renewals.get(session.refresh);
  const renewing = axios.post(apiBaseUrl + "/api/auth/refresh", { refresh: session.refresh })
    .then(({ data }) => {
      if (readSession()?.refresh !== session.refresh) return null; // signed out meanwhile
      const fresh = { ...session, token: data.token };
      saveSession(fresh);
      return fresh;
    })
    .finally(() => renewals.delete(session.refresh));
  renewals.set(session.refresh, renewing);
  return renewing;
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

axios.interceptors.request.use(async (config) => {
  const url = new URL(config.url, config.baseURL || apiBaseUrl);
  if (!url.pathname.startsWith("/api/")) return config;
  if (url.origin === localApi) config.url = `${apiBaseUrl}${url.pathname}${url.search}`;
  else if (url.origin !== apiBaseUrl) return config;
  else config.url = url.href;

  let session = readSession();
  if (config.login !== undefined && config.login !== generation) throw new axios.CanceledError();
  if (session && !publicAuthPaths.has(url.pathname)) {
    if (session.username !== activeOwner) {
      throw new axios.CanceledError();
    }
    // If renewing fails, the old token still goes out and the response handler below decides
    if (session.refresh && expiresSoon(session.token)) session = (await renewSession().catch(() => null)) || session;
    if (!sameLogin(session, readSession())) throw new axios.CanceledError();
    config.login = generation;
    config.headers.set("Authorization", `Bearer ${session.token}`);
  }
  return config;
});

axios.interceptors.response.use(response => {
  if (response.config.login !== undefined && (response.config.login !== generation || activeOwner !== readSession()?.username)) {
    throw new axios.CanceledError();
  }
  return response;
}, async (error) => {
  const session = readSession();
  const sent = error.config?.headers?.get("Authorization");
  const login = error.config?.login;
  if (login !== undefined && (login !== generation || activeOwner !== session?.username)) throw new axios.CanceledError();
  if (login !== undefined && session && sent && error.response?.status === 401) {
    try {
      const fresh = sent === `Bearer ${session.token}` ? await renewSession() : session;
      if (fresh && login === generation && sameLogin(session, readSession()) && !error.config.retried) return axios({ ...error.config, retried: true });
    } catch (renewal) {
      // No connection: keep the session and let the person try again
      if (renewal.response?.status !== 401) return Promise.reject(error);
    }
    if (login === generation && sameLogin(session, readSession())) {
      clearSession();
      window.dispatchEvent(new Event(sessionExpiredEvent));
    }
  }
  return Promise.reject(error);
});
