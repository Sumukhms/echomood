import { useCallback, useEffect, useState } from "react";
import axios from "axios";
import { toast } from "../toast";

const trackKey = (t) => t?.file_url || t?.preview_url || "";

/**
 * Shared liked-songs state for a screen: one fetch per screen instead of one per row.
 * Stays in sync with the player and Library through the global `libraryUpdate` event.
 */
export default function useFavorites(username) {
  const [likedKeys, setLikedKeys] = useState(() => new Set());

  const refresh = useCallback(async () => {
    if (!username) return;
    try {
      const res = await axios.get(`http://localhost:5000/api/favorites/all?username=${username}&_t=${Date.now()}`);
      if (res.data?.success) {
        setLikedKeys(new Set((res.data.favorites || []).map(trackKey)));
      }
    } catch (err) {
      console.error("Failed to load favorites", err);
    }
  }, [username]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- fetch on mount / user change
    refresh();
    window.addEventListener("libraryUpdate", refresh);
    return () => window.removeEventListener("libraryUpdate", refresh);
  }, [refresh]);

  const isLiked = useCallback((track) => likedKeys.has(trackKey(track)), [likedKeys]);

  const toggleLike = useCallback(async (track) => {
    if (!username || !track) return;
    const key = trackKey(track);
    const wasLiked = likedKeys.has(key);
    // Optimistic update
    setLikedKeys((prev) => {
      const next = new Set(prev);
      if (wasLiked) next.delete(key); else next.add(key);
      return next;
    });
    try {
      if (wasLiked) {
        await axios.post("http://localhost:5000/api/favorites/remove", { username, file_url: key });
      } else {
        await axios.post("http://localhost:5000/api/favorites/add", { username, track: { ...track, file_url: key } });
      }
      window.dispatchEvent(new Event("libraryUpdate"));
    } catch (err) {
      console.error("Failed to toggle like", err);
      toast.error("Couldn't update Liked Songs.");
      refresh();
    }
  }, [username, likedKeys, refresh]);

  return { isLiked, toggleLike };
}
