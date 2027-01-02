"""Listening without an account, and links that open the exact mix someone shared."""
import re
import secrets
import time
from datetime import datetime, timedelta
from random import sample
from threading import Lock

from flask import Blueprint, g, jsonify, request
from markupsafe import escape
from pymongo.database import Database

from mood_journey import POINTS, fit, nearby, opposite
from operations import tally
from playback_catalog import song_key
from regional_catalog import LANGUAGES

SITE = "https://echomood-app.vercel.app"
FIELDS = {field: 1 for field in ("track_name", "artist_name", "file_url", "cover_url", "video_id", "mood_tags")}
VIDEO = re.compile(r"[\w-]{11}")
SHARE_DAYS = 180
POOL_SECONDS = 600


def text(value, limit):
    return re.sub(r"[\x00-\x1f]", " ", value).strip()[:limit] if isinstance(value, str) else ""


def guest_pages(db, catalog, limiter):
    api = Blueprint("guest", __name__)
    shares = db["shared_mixes"]
    if isinstance(db, Database):
        shares.create_index("expires", expireAfterSeconds=0)
        shares.create_index("owner")
    pools, lock = {}, Lock()

    def pool(mood, language):
        """Songs for one mood and language, shared by all visitors for ten minutes."""
        key = (mood, language)
        with lock:
            hit = pools.get(key)
        if hit and hit[0] > time.monotonic():
            return hit[1]
        wanted = {"matched": True, "languages": language, "not_moods": {"$ne": mood}}
        rows = list(catalog.discovery.aggregate([{"$match": {**wanted, "mood_tags": mood}}, {"$sample": {"size": 120}}]))
        if len(rows) < 15:
            # Too few songs for this mood: add nearby moods, then untagged songs, never opposite moods
            for tags in ({"$in": nearby(mood), "$nin": opposite(mood)}, {"$nin": opposite(mood)}):
                rows += list(catalog.discovery.aggregate([{"$match": {**wanted, "mood_tags": tags}}, {"$sample": {"size": 60}}]))
                if len(rows) >= 15:
                    break

        def why(tags):
            if fit(mood, tags) == 0.5:
                return f"{language} · {next(m for m in nearby(mood) if m in tags)}, close to {mood}"
            return f"{language} · {mood}" if mood in tags else f"Popular in {language}"
        songs = list({row["video_id"]: {**{k: row.get(k) for k in FIELDS}, "mood": mood, "playable": True,
                                        "why": why(row.get("mood_tags") or [])}
                      for row in rows}.values())
        with lock:
            pools[key] = (time.monotonic() + POOL_SECONDS, songs)
        return songs

    @api.post("/api/guest/mix")
    @limiter.limit("120 per minute", exempt_when=lambda: request.method == "OPTIONS")
    def mix():
        data = request.get_json(silent=True)
        if not isinstance(data, dict) or data.get("mood") not in POINTS:
            return jsonify(message="Pick a mood."), 400
        asked = data.get("languages") if isinstance(data.get("languages"), list) else []
        languages = [name for name in LANGUAGES if name in asked][:3] or ["Hindi", "English"]
        previous = data.get("previous") if isinstance(data.get("previous"), list) else []
        heard = {url for url in previous[-60:] if isinstance(url, str)}
        if catalog.discovery is None:
            return jsonify(success=True, tracks=[])
        songs = [song for language in languages for song in pool(data["mood"], language) if song["file_url"] not in heard]
        return jsonify(success=True, tracks=sample(songs, min(len(songs), 10)))

    # ── shared mixes ──────────────────────────────────────────────────────────

    @api.post("/api/share")
    @limiter.limit("30 per hour", key_func=lambda: g.username, exempt_when=lambda: request.method == "OPTIONS")
    def share():
        data = request.get_json(silent=True)
        if not isinstance(data, dict) or not isinstance(data.get("tracks"), list):
            return jsonify(message="Nothing to share."), 400
        songs = [t for t in data["tracks"][:50] if isinstance(t, dict) and text(t.get("track_name"), 200)]
        keys = {song_key(t["track_name"], text(t.get("artist_name"), 200)) for t in songs}
        known = catalog._cached(keys) if keys else {}
        tracks = []
        for t in songs:
            name, artist = text(t["track_name"], 200), text(t.get("artist_name"), 200)
            video = t.get("video_id")
            if not video and isinstance(t.get("file_url"), str) and t["file_url"].startswith("https://www.youtube.com/watch?v="):
                video = t["file_url"][32:43]
            video = video or (known.get(song_key(t["track_name"], artist)) or {}).get("video_id")
            if isinstance(video, str) and VIDEO.fullmatch(video):  # links are rebuilt here, never taken from the request
                tracks.append({"track_name": name, "artist_name": artist, "video_id": video,
                               "file_url": "https://www.youtube.com/watch?v=" + video,
                               "cover_url": f"https://i.ytimg.com/vi/{video}/mqdefault.jpg"})
        if not tracks:
            return jsonify(message="These songs can't be shared yet. Play one first."), 422
        identifier = secrets.token_hex(6)
        now = datetime.utcnow()
        shares.insert_one({"_id": identifier, "owner": g.username, "name": text(data.get("name"), 80) or "A mix for you",
                           "mood": data["mood"] if data.get("mood") in POINTS else None,
                           "tracks": tracks, "created": now, "expires": now + timedelta(days=SHARE_DAYS)})
        return jsonify(success=True, id=identifier, url=f"{SITE}/m/{identifier}")

    def find(identifier):
        row = shares.find_one({"_id": identifier})
        return row if row and row["expires"] > datetime.utcnow() else None

    @api.get("/api/share/<identifier>")
    def shared(identifier):
        row = find(identifier)
        if not row:
            return jsonify(message="This mix has expired or was removed."), 404
        tally(db, "mix_opened")
        return jsonify(success=True, name=row["name"], mood=row["mood"], tracks=row["tracks"])

    @api.get("/m/<identifier>")
    def preview(identifier):
        """What WhatsApp and similar apps read to draw a link preview. People get the app instead."""
        row = find(identifier)
        title = f"{row['name']} on EchoMood" if row else "EchoMood: music for how you feel"
        artists = list(dict.fromkeys(t["artist_name"] for t in row["tracks"] if t["artist_name"]))[:3] if row else []
        about = f"{len(row['tracks'])} songs" + (", with " + ", ".join(artists) if artists else "") if row \
            else "Say how you feel and get an endless mix to match."
        url = f"{SITE}/m/{identifier}" if row else SITE
        tags = {"og:title": title, "og:description": about, "og:url": url, "og:type": "website",
                "og:site_name": "EchoMood", "og:image": SITE + "/share.jpg"}
        meta = "".join(f'<meta property="{key}" content="{escape(value)}">' for key, value in tags.items())
        return (f'<!doctype html><meta charset="utf-8"><title>{escape(title)}</title>{meta}'
                f'<meta name="twitter:card" content="summary_large_image"><a href="{escape(url)}">{escape(title)}</a>')

    return api, pool
