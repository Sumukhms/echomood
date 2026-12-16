import axios from "axios";
import { useEffect, useState } from "react";
const api = "http://localhost:5000/api";

export function useResource(path, refresh = "") {
  const [result, setResult] = useState({});
  useEffect(() => {
    if (!path) return;
    const controller = new AbortController();
    axios.get(api + path, { signal: controller.signal })
      .then(({ data }) => setResult({ path, data }))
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

