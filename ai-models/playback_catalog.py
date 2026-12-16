"""Which songs can play in full, and keeping YouTube API use inside the free quota.

Every song is matched to a YouTube video at most once; the match (or "no match")
lives in MongoDB, so later plays by anyone cost nothing. The free YouTube Data API
quota allows ~100 searches a day, so this module:

* counts searches per quota day and stops before the limit,
* keeps part of each day's budget for songs people actually press play on,
* spends the rest in the background on songs people are being shown,
* orders song lists so ready-to-play songs come first and known misses are dropped.
"""
import re
import threading
import time
from collections import OrderedDict
from datetime import datetime, timedelta, timezone

import requests

# YouTube quota days reset at midnight Pacific; a fixed UTC-8 offset is close enough.
QUOTA_TZ = timezone(timedelta(hours=-8))
NOT_FOUND_RETRY = timedelta(days=7)


def clean(s):
    return " ".join(re.sub(r"[^\w\s]", " ", (s or "").casefold()).split())


def song_key(track, artist):
    return f"{clean(track)}|{clean(artist)}"


class QuotaExhausted(Exception):
    pass


class PlaybackCatalog:
    def __init__(self, db, api_key_fn, daily_limit=95, user_reserve=35,
                 prefill_batch=3, prefill_interval=90, max_pending=3000):
        self.db = db
        self.api_key_fn = api_key_fn
        self.daily_limit = daily_limit          # searches per quota day (100 = 10,000 units)
        self.user_reserve = user_reserve        # never spent by background pre-fill
        self.prefill_batch = prefill_batch
        self.prefill_interval = prefill_interval
        self.max_pending = max_pending
        self._pending = OrderedDict()           # key -> (track, artist), newest last
        self._lock = threading.Lock()
        self._thread = None

    # ── quota accounting ──────────────────────────────────────────────────────
    def _quota_day(self):
        return datetime.now(QUOTA_TZ).strftime("%Y-%m-%d")

    def searches_today(self):
        doc = self.db["youtube_usage"].find_one({"day": self._quota_day()})
        return doc.get("count", 0) if doc else 0

    def _can_search(self, background):
        cap = self.daily_limit - (self.user_reserve if background else 0)
        return self.searches_today() < cap

    def _record_search(self):
        day = self._quota_day()
        with self._lock:
            count = self.searches_today() + 1
            self.db["youtube_usage"].replace_one({"day": day}, {"day": day, "count": count}, upsert=True)

    # ── cache ─────────────────────────────────────────────────────────────────
    def _cached(self, keys):
        if not keys:
            return {}
        docs = self.db["video_cache"].find({"key": {"$in": list(keys)}})
        return {d["key"]: d for d in docs}

    def _store(self, key, video_id, title=""):
        self.db["video_cache"].replace_one(
            {"key": key},
            {"key": key, "video_id": video_id, "title": title, "checked_at": datetime.utcnow()},
            upsert=True,
        )

    @staticmethod
    def _miss_is_fresh(doc):
        checked = doc.get("checked_at")
        return bool(checked) and datetime.utcnow() - checked < NOT_FOUND_RETRY

    def _search(self, track, artist):
        api_key = self.api_key_fn()
        if not api_key:
            raise QuotaExhausted("not_configured")
        self._record_search()  # count attempts too: failed calls still cost quota
        res = requests.get(
            "https://www.googleapis.com/youtube/v3/search",
            params={
                "part": "snippet", "q": f"{track} {artist} audio".strip(), "type": "video",
                "videoEmbeddable": "true", "videoSyndicated": "true", "maxResults": 1, "key": api_key,
            },
            timeout=8,
        )
        if res.status_code == 403:
            raise QuotaExhausted("quota")
        res.raise_for_status()
        items = res.json().get("items", [])
        if not items:
            return None, ""
        return items[0]["id"]["videoId"], items[0]["snippet"].get("title", "")

    # ── public API ────────────────────────────────────────────────────────────
    def resolve(self, track, artist):
        """Return {"video_id": ...} or {"reason": "not_found" | "quota" | "not_configured" | "error"}."""
        key = song_key(track, artist)
        doc = self._cached([key]).get(key)
        if doc:
            if doc.get("video_id"):
                return {"video_id": doc["video_id"], "cached": True}
            if self._miss_is_fresh(doc):
                return {"reason": "not_found"}
        if not self._can_search(background=False):
            return {"reason": "quota"}
        try:
            video_id, title = self._search(track, artist)
        except QuotaExhausted as e:
            return {"reason": str(e)}
        except Exception as e:  # network etc.: don't cache, try again later
            print(f"YouTube search failed for '{track}' / '{artist}': {e}")
            return {"reason": "error"}
        self._store(key, video_id, title)
        return {"video_id": video_id, "cached": False} if video_id else {"reason": "not_found"}

    def prepare(self, tracks):
        """Order a song list for playback: ready songs first, unknown next, known misses dropped.
        Unknown songs are queued for background lookup."""
        if not isinstance(tracks, list) or not tracks:
            return tracks
        keyed = [(t, song_key(t.get("track_name"), t.get("artist_name"))) for t in tracks if isinstance(t, dict)]
        cached = self._cached({k for _, k in keyed})
        ready, unknown = [], []
        for t, k in keyed:
            if "/api/vault/" in (t.get("file_url") or ""):
                ready.append(t)  # the user's own upload: plays directly, never searched
                continue
            doc = cached.get(k)
            if doc and doc.get("video_id"):
                ready.append({**t, "playable": True})
            elif doc and self._miss_is_fresh(doc):
                continue  # no full version: leave it out
            else:
                unknown.append(t)
                self._enqueue(k, t.get("track_name"), t.get("artist_name"))
        return ready + unknown

    def _enqueue(self, key, track, artist):
        if not track:
            return
        with self._lock:
            self._pending.pop(key, None)
            self._pending[key] = (track, artist or "")
            while len(self._pending) > self.max_pending:
                self._pending.popitem(last=False)

    def prefill_once(self):
        """Look up a few of the most recently shown unknown songs, within the background budget."""
        done = 0
        while done < self.prefill_batch and self._can_search(background=True):
            with self._lock:
                if not self._pending:
                    break
                key, (track, artist) = self._pending.popitem(last=True)
            doc = self._cached([key]).get(key)
            if doc and (doc.get("video_id") or self._miss_is_fresh(doc)):
                continue  # resolved meanwhile
            try:
                video_id, title = self._search(track, artist)
            except QuotaExhausted:
                break
            except Exception as e:
                print(f"Pre-fill search failed for '{track}': {e}")
                break
            self._store(key, video_id, title)
            done += 1
        return done

    def start_prefill(self):
        if self._thread:
            return

        def loop():
            while True:
                time.sleep(self.prefill_interval)
                try:
                    self.prefill_once()
                except Exception as e:
                    print(f"Pre-fill loop error: {e}")

        self._thread = threading.Thread(target=loop, name="youtube-prefill", daemon=True)
        self._thread.start()
