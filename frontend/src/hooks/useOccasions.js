import { useEffect, useState } from "react";
import axios from "axios";

/** Festival and devotional music from the catalogue, or nothing when there isn't enough of it. */
export default function useOccasions(username) {
  const [occasions, setOccasions] = useState({ festivals: [], traditions: [] });
  useEffect(() => {
    if (!username) return;
    const controller = new AbortController();
    axios.get("http://localhost:5000/api/occasions", { signal: controller.signal })
      .then(({ data }) => setOccasions({ festivals: data.festivals || [], traditions: data.traditions || [] }))
      .catch(() => {}); // an extra: Home is complete without it
    return () => controller.abort();
  }, [username]);
  return occasions;
}
