import { homeGet } from "../api";
import { useEffect, useState } from "react";

export function useResource(path, refresh = "") {
  const [result, setResult] = useState({});
  useEffect(() => {
    if (!path) return;
    const controller = new AbortController();
    homeGet(path, controller.signal)
      .then(({ data }) => { if (!controller.signal.aborted) setResult({ path, data }); })
      .catch(err => {
        if (!controller.signal.aborted) setResult({ path, error: err.response?.data?.message || "Couldn’t load this section." });
      });
    return () => controller.abort();
  }, [path, refresh]);
  return result.path === path ? result : {};
}

export function useDailyMix(username) {
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    const refresh = () => setRevision(value => value + 1);
    window.addEventListener("historyCleared", refresh);
    window.addEventListener("mixRated", refresh);
    return () => {
      window.removeEventListener("historyCleared", refresh);
      window.removeEventListener("mixRated", refresh);
    };
  }, []);
  return useResource("/listening/daily", username + revision).data;
}

