// Inlined by Vite before the application bundle. Only use the production API.
(() => {
  if (location.origin !== "https://echomood-app.vercel.app") return;
  try {
    const key = "echomood_session";
    const stored = () => sessionStorage.getItem(key) || localStorage.getItem(key);
    const original = stored();
    const session = JSON.parse(original);
    if (!session?.username || !session.token) return;
    // An expired token is renewed by the app itself, so asking early would only fail
    const claims = JSON.parse(atob(session.token.split(".")[1].replace(/-/g, "+").replace(/_/g, "/")));
    if (claims.exp * 1000 < Date.now() + 60000) return;
    const api = "https://sumukh25-echomood-api.hf.space/api";
    const pending = new Map();
    const controller = new AbortController();
    const start = path => {
      const promise = fetch(api + path, {
        headers: { Authorization: "Bearer " + session.token },
        signal: controller.signal, credentials: "omit", redirect: "error",
        cache: "no-store", priority: "high",
      }).then(r => r.ok ? r.json() : null).catch(() => null);
      pending.set(path, promise);
      return promise;
    };
    const current = () => {
      try { return !controller.signal.aborted && stored() === original; }
      catch { return false; }
    };
    window.echoStartup = {
      take(path) {
        if (!current()) return null;
        const result = pending.get(path);
        pending.delete(path);
        return result;
      },
      stop() { controller.abort(); pending.clear(); },
    };
    start("/profile?home=1&compact=1").then(profile => {
      if (!profile?.preferences?.languages?.length || !current()) return;
      if (profile.feed?.partial) start("/library/home?compact=1&preview=0");
      start("/listening/daily");
      start("/music/releases");
    });
    setTimeout(() => {
      window.echoStartup?.stop();
      delete window.echoStartup;
    }, 30000);
  } catch { /* Storage unavailable. Use the normal application login flow. */ }
})();
