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
import unicodedata
from difflib import get_close_matches
import threading
import time
from collections import OrderedDict
from datetime import datetime, timedelta
from zoneinfo import ZoneInfo

import requests
from pymongo import UpdateOne
from pymongo.database import Database

QUOTA_TZ = ZoneInfo("America/Los_Angeles")
NOT_FOUND_RETRY = timedelta(days=7)


def clean(s):
    return " ".join(re.sub(r"[^\w\s]", " ", (s or "").casefold()).split())


def tokens(text):
    # Keep vowel signs and other combining marks in South Asian scripts.
    text = unicodedata.normalize("NFC", text.casefold())
    words = "".join(c if c.isalnum() or unicodedata.category(c).startswith("M")
                    else " " for c in text).split()
    return list(dict.fromkeys(words))


def song_key(track, artist):
    return f"{clean(track)}|{clean(artist)}"


class QuotaExhausted(Exception):
    pass


class PlaybackCatalog:
    def __init__(self, db, api_key_fn, daily_limit=90, user_reserve=35,
                 prefill_batch=3, prefill_interval=90, max_pending=3000):
        self.db = db
        self.discovery = db["discovery"] if isinstance(db, Database) else None
        if self.discovery is not None:
            self.discovery.create_index("key", unique=True)
            self.db["video_cache"].create_index("key")
            self.discovery.create_index([("matched", 1), ("key", 1)])
            self.discovery.create_index([("languages", 1), ("matched", 1), ("key", 1)])
            self.db["youtube_usage"].create_index("day", unique=True)
        self.api_key_fn = api_key_fn
        self.daily_limit = daily_limit          # searches per quota day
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

    def reserve_search(self, background):
        cap = self.daily_limit - (self.user_reserve if background else 0)
        return self._reserve("count", cap)

    def reserve_list(self, background):
        # These one-unit reads use a separate allowance from search.list.
        return self._reserve("list_units", 5500 if background else 9000)

    def _reserve(self, field, cap):
        day = self._quota_day()
        usage = self.db["youtube_usage"]
        if self.discovery is not None:
            usage.update_one({"day": day}, {"$setOnInsert": {"count": 0}}, upsert=True)
            usage.update_one({"day": day, field: {"$exists": False}}, {"$set": {field: 0}})
            result = usage.update_one({"day": day, field: {"$lt": cap}}, {"$inc": {field: 1}})
            return bool(result.modified_count)
        with self._lock:
            doc = usage.find_one({"day": day}) or {"day": day}
            if doc.get(field, 0) >= cap:
                return False
            doc[field] = doc.get(field, 0) + 1
            usage.replace_one({"day": day}, doc, upsert=True)
            return True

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

        if video_id and self.discovery is not None:
            self.discovery.update_one({"key": key}, {"$set": {"video_id": video_id, "matched": True}})

    def remember_home(self, library):
        """Only provider-supplied home shelves enter the shared browser."""
        if self.discovery is None:
            return
        songs = {}
        for shelf, tracks in library.items():
            if shelf == "Popular Artists":
                continue
            for track in tracks:
                if not track.get("track_name") or not track.get("preview_url"):
                    continue
                key = song_key(track["track_name"], track.get("artist_name"))
                songs[key] = {field: track.get(field, "") for field in
                              ("track_name", "artist_name", "cover_url", "file_url")}
        if not songs:
            return
        matches = self._cached(songs)
        writes = []
        for key, song in songs.items():
            song["terms"] = tokens(song["track_name"] + " " + song["artist_name"])
            video_id = matches.get(key, {}).get("video_id")
            if video_id:
                song.update(video_id=video_id, matched=True)
            writes.append(UpdateOne({"key": key}, {"$set": song}, upsert=True))
        self.discovery.bulk_write(writes, ordered=False)

    def browse(self, query, after, size=20, language="", suggest=False):
        if self.discovery is None:
            return [], None, 0
        criteria = {"matched": True}
        if language:
            criteria["languages"] = language
        words = tokens(query)[:6]
        if words:
            def prefix(word):
                return {"terms": {"$regex": "^" + re.escape(word)}}

            criteria["$and"] = [prefix(word) for word in words]
            # A bounded prefix probe keeps typo correction off the full collection.
            if not self.discovery.find_one(criteria, {"_id": 1}):
                for i, word in enumerate(words):
                    if len(word) < 4:
                        continue
                    probe = dict(criteria)
                    probe["$and"] = list(criteria["$and"])
                    probe["$and"][i] = prefix(word[:2])
                    candidates = {term for row in self.discovery.find(probe, {"terms": 1}).limit(250)
                                  for term in row["terms"] if term.startswith(word[:2])}
                    correction = get_close_matches(word, candidates, n=1, cutoff=0.75)
                    if correction:
                        criteria["$and"][i] = prefix(correction[0])
                        break
        total = None if suggest else self.discovery.count_documents(criteria)
        criteria["key"] = {"$gt": after}
        rows = list(self.discovery.find(criteria).sort("key", 1).limit(size + 1))
        tracks = []
        for row in rows[:size]:
            tracks.append({
                "track_name": row["track_name"], "artist_name": row["artist_name"],
                "cover_url": row["cover_url"], "file_url": row["file_url"],
                "playable": True, "video_id": row["video_id"],
            })
        return tracks, rows[size - 1]["key"] if len(rows) > size else None, total

    @staticmethod
    def _miss_is_fresh(doc):
        checked = doc.get("checked_at")
        return bool(checked) and datetime.utcnow() - checked < NOT_FOUND_RETRY

    def _search(self, track, artist, background=False):
        api_key = self.api_key_fn()
        if not api_key:
            raise QuotaExhausted("not_configured")
        if not self.reserve_search(background):
            raise QuotaExhausted("quota")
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
    def resolve(self, track, artist, background=False):
        """Return {"video_id": ...} or {"reason": "not_found" | "quota" | "not_configured" | "error"}."""
        key = song_key(track, artist)
        doc = self._cached([key]).get(key)
        if doc:
            if doc.get("video_id"):
                return {"video_id": doc["video_id"], "cached": True}
            if self._miss_is_fresh(doc):
                return {"reason": "not_found"}
        if not self._can_search(background=background):
            return {"reason": "quota"}
        try:
            video_id, title = self._search(track, artist, background=background)
        except QuotaExhausted as e:
            return {"reason": str(e)}
        except Exception as e:  # network etc.: don't cache, try again later
            print("YouTube search failed:", type(e).__name__)
            return {"reason": "error"}
        self._store(key, video_id, title)
        return {"video_id": video_id, "cached": False} if video_id else {"reason": "not_found"}

    def prepare_library(self, library):
        keys = {song_key(t.get("track_name"), t.get("artist_name"))
                for tracks in library.values() for t in tracks
                if not (t.get("file_url") or "").startswith("https://www.youtube.com/watch?v=")}
        matches = self._cached(keys)
        return {name: self.prepare(tracks, matches) for name, tracks in library.items()}

    def prepare(self, tracks, matches=None):
        """Order a song list for playback: ready songs first, unknown next, known misses dropped.
        Unknown songs are queued for background lookup."""
        if not isinstance(tracks, list) or not tracks:
            return tracks
        keyed = [(t, song_key(t.get("track_name"), t.get("artist_name"))) for t in tracks if isinstance(t, dict)]
        cached = matches if matches is not None else self._cached({k for _, k in keyed})
        ready, unknown = [], []
        for t, k in keyed:
            if "/api/vault/" in (t.get("file_url") or "") or (t.get("file_url") or "").startswith("https://www.youtube.com/watch?v="):
                ready.append(t)  # the user's own upload: plays directly, never searched
                continue
            doc = cached.get(k)
            if doc and doc.get("video_id"):
                ready.append({**t, "playable": True, "video_id": doc["video_id"]})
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
                video_id, title = self._search(track, artist, background=True)
            except QuotaExhausted:
                break
            except Exception as e:
                print("Pre-fill search failed:", type(e).__name__)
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
