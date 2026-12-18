import { useState, useEffect, useRef } from "react";
import axios from "axios";

/**
 * Search box with a 300ms debounce. Searches only when the text changes (or `retryKey`
 * bumps); parent callbacks are read through a ref so re-renders don't re-trigger searches.
 * onSearchResults(results, query, failed) — `failed` is true when the request errored.
 */
export default function SearchBar({ onSearchResults, onClear, retryKey = 0 }) {
  const [query, setQuery] = useState("");
  const [isSearching, setIsSearching] = useState(false);
  const callbacks = useRef({ onSearchResults, onClear });
  useEffect(() => {
    callbacks.current = { onSearchResults, onClear };
  });

  useEffect(() => {
    const text = query.trim();
    if (!text) {
      callbacks.current.onClear?.();
      return;
    }
    let cancelled = false;
    const timer = setTimeout(async () => {
      setIsSearching(true);
      try {
        const response = await axios.get("http://localhost:5000/api/library/search", { params: { q: text } });
        if (!cancelled) callbacks.current.onSearchResults(response.data?.results ?? [], query, false);
      } catch (err) {
        console.error("Search failed:", err);
        if (!cancelled) callbacks.current.onSearchResults([], query, true);
      } finally {
        if (!cancelled) setIsSearching(false);
      }
    }, 300);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [query, retryKey]);

  const handleClear = () => {
    setQuery("");
    onClear();
  };

  return (
    <div className="w-full">
      <div className="relative max-w-2xl">
        <div className="relative flex items-center">
          {/* Search Icon */}
          <svg
            className="absolute left-4 w-5 h-5 text-zinc-400 pointer-events-none"
            fill="none"
            stroke="currentColor"
            viewBox="0 0 24 24"
          >
            <path
              strokeLinecap="round"
              strokeLinejoin="round"
              strokeWidth={2}
              d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z"
            />
          </svg>

          {/* Input Field */}
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search by track name, artist, mood, or category..."
            className="input rounded-full pl-12 pr-12 py-3.5 text-base"
          />

          {/* Clear Button */}
          {query && (
            <button
              onClick={handleClear}
              className="absolute right-4 text-zinc-400 hover:text-white transition"
              title="Clear search" aria-label="Clear search"
            >
              ✕
            </button>
          )}
        </div>

        {/* Loading indicator */}
        {isSearching && (
          <div className="mt-2 meta">
            Searching...
          </div>
        )}
      </div>
    </div>
  );
}
