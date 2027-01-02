"""Private listening history, mood preferences and catalog-backed DJ mixes."""
import base64
import hashlib
import uuid
import re
from collections import Counter
from datetime import datetime, timedelta, timezone
from playback_catalog import tokens

from flask import Blueprint, g, jsonify, request
from pymongo import MongoClient
from pymongo.errors import DuplicateKeyError

from mood_journey import fit
from regional_catalog import LANGUAGES, tags_for
from mood_journey import POINTS
from mood_words import translate
from operations import tally
from support import MESSAGE, needs_support

CONTEXTS = {
    "focused": r"exam|concentrat\w*|studying|coding|work\b|focus\w*",
    "calm": r"unwind|relax\w*|anxious|stress\w*|late night|gentler|calmer|mellow",
    "happy": r"happier|cheer\w*|lift my mood|brighter",
    "energetic": r"gym|running|faster|pump|drive|energy",
    "nostalgic": r"throwback|nostalgic|retro",
    "sleepy": r"bedtime|sleep\w*",
}


def interpret(text, context, fallback):
    """Mood (None when the text gives no clue) and languages asked for."""
    phrase = translate(text).replace("-", " ")
    languages = [lang for lang in LANGUAGES if re.search(r"\b" + lang.lower() + r"\b", phrase)]
    mood = next((m for m, pattern in CONTEXTS.items() if re.search(pattern, phrase)), None)
    tags = tags_for(phrase)
    followup = bool(re.search(r"\b(more|same|again|instead|this|that|another|now|but|switch)\b", phrase))
    if not languages and (followup or mood or len(phrase.split()) < 4):
        languages = [lang for lang in LANGUAGES if lang in context.get("languages", [])]
    mood = mood or (tags[0] if tags else context.get("mood") if followup else fallback)
    return mood or None, languages


def dj_options(text, context):
    """Bounded, session-only instructions. No chat transcripts stored."""
    phrase = text.casefold().replace("-", " ")
    minutes = re.search(r"\b(\d{1,3})\s*(?:minutes?|mins?|m)\b", phrase)
    length = int(minutes[1]) if minutes else context.get("minutes", 0)
    if type(length) is not int or not 0 <= length <= 90:
        length = 0
    unique = context.get("unique") is True
    if re.search(r"(?:different|unique|no repeat(?:ing|ed)?|without repeating) (?:artists?|singers?)", phrase):
        unique = True
    if "allow repeats" in phrase:
        unique = False
    mode = context.get("mode") if context.get("mode") in ("discover", "favorites") else "balanced"
    if re.search(r"discover|new to me|something new|fresh picks|new artists", phrase):
        mode = "discover"
    elif re.search(r"favou?rites?|my likes|liked songs|more familiar", phrase):
        mode = "favorites"
    elif "balanced" in phrase:
        mode = "balanced"
    return {"minutes": length, "unique": unique, "mode": mode}


def weekly_summary(rows, today):
    days = [today - timedelta(days=n) for n in range(6, -1, -1)]
    plays, artists, moods = Counter(), Counter(), Counter()
    previous = 0
    for row in rows:
        day = row["at"].date()
        if day < days[0]:
            previous += 1
            continue
        track = row["track"]
        plays[day] += 1
        if track.get("artist_name"):
            artists[track["artist_name"]] += 1
        if track.get("mood") in POINTS:
            moods[track["mood"]] += 1
    return dict(total=sum(plays.values()), previous=previous,
                days=[{"date": day.isoformat(), "plays": plays[day]} for day in days],
                artists=artists.most_common(3), moods=moods.most_common(4))


def listening_pages(manager, catalog, analyzer):
    api = Blueprint("listening", __name__, url_prefix="/api/listening")
    plays = manager.db["listening"]
    if isinstance(manager.client, MongoClient):
        plays.create_index([("username", 1), ("at", -1)])
        plays.create_index("at", expireAfterSeconds=90 * 86400)

    # Plays expire after 90 days; these small totals stay so a recap can look further back.
    # Only counts: no songs or artists. Clearing the history clears them too.
    months = manager.db["monthly_listening"]
    if isinstance(manager.client, MongoClient):
        months.create_index("username")

    def add_to_month(**counts):
        month = datetime.now(timezone.utc).strftime("%Y-%m")
        months.update_one({"_id": hashlib.sha256(f"{g.username}\0{month}".encode()).hexdigest()}, {
            "$setOnInsert": {"username": g.username, "month": month},
            "$inc": {key.replace("__", "."): value for key, value in counts.items()}}, upsert=True)

    def recent():
        return list(plays.find({"username": g.username}).sort("at", -1).limit(100))

    @api.post("/play")
    def play():
        data = request.get_json(silent=True)
        if not isinstance(data, dict) or not isinstance(data.get("track"), dict):
            return jsonify(message="Missing track"), 400
        source = data["track"]
        track = {k: source[k][:2048] for k in ("track_name", "artist_name", "file_url", "cover_url", "video_id", "mood")
                 if isinstance(source.get(k), str)}
        event = data.get("event")
        if not track.get("track_name") or not track.get("file_url") or not isinstance(event, str) or not 8 <= len(event) <= 80:
            return jsonify(message="Missing playback details"), 400
        tags = source.get("mood_tags")
        mood = track.get("mood") or next((m for m in POINTS if isinstance(tags, list) and m in tags), "")
        if isinstance(source.get("mix_id"), str):
            track["mix_id"] = source["mix_id"][:40]
        path = source.get("journeyPath")
        if (isinstance(path, list) and len(path) == 3 and all(isinstance(x, str) and x in POINTS for x in path)
                and len(set(path)) == 3 and mood in path and track.get("mix_id")):
            track["journey_path"] = path
        track["mood"] = mood if mood in POINTS else ""
        identifier = hashlib.sha256(f"{g.username}\0{event}".encode()).hexdigest()
        try:
            plays.insert_one({"_id": identifier, "username": g.username, "track": track,
                              "at": datetime.now(timezone.utc)})
            add_to_month(plays=1, **({"moods__" + track["mood"]: 1} if track["mood"] else {}))
        except DuplicateKeyError:
            pass
        return jsonify(success=True)

    @api.get("/history")
    def history():
        return jsonify(tracks=[{**row["track"], "played_at": row["at"].strftime("%Y-%m-%dT%H:%M:%SZ")}
                               for row in recent()])

    @api.get("/weekly")
    def weekly():
        now = datetime.utcnow()
        start = now.replace(hour=0, minute=0, second=0, microsecond=0) - timedelta(days=13)
        rows = plays.find({"username": g.username, "at": {"$gte": start}})
        return jsonify(weekly_summary(rows, now.date()))

    @api.delete("/history")
    def clear():
        plays.delete_many({"username": g.username})
        months.delete_many({"username": g.username})
        return jsonify(success=True)

    @api.post("/outcome")
    def outcome():
        data = request.get_json(silent=True)
        if not isinstance(data, dict) or data.get("rating") not in ("better", "same", "worse"):
            return jsonify(message="Choose a rating."), 400
        identifier = data.get("mix_id")
        if not isinstance(identifier, str) or not re.fullmatch("[0-9a-f]{32}", identifier):
            return jsonify(message="Invalid mix."), 400
        rated = plays.find_one({"username": g.username, "track.mix_id": identifier, "rating": {"$exists": True}})
        result = plays.update_many({"username": g.username, "track.mix_id": identifier},
                                   {"$set": {"rating": data["rating"]}})
        if not result.matched_count:
            return jsonify(message="Listen to this mix for five seconds before rating it."), 409
        if not rated:
            add_to_month(**{"ratings__" + data["rating"]: 1})
        elif rated["rating"] != data["rating"]:
            add_to_month(**{"ratings__" + rated["rating"]: -1, "ratings__" + data["rating"]: 1})
        return jsonify(success=True)

    def mix(mood, languages, daily=False, avoid=(), records=None, options=None):
        options = options or {}
        if catalog.discovery is None:
            return [], ""
        records = recent() if records is None else records
        history = [row["track"] for row in records]
        likes = manager.get_user_favorites(g.username)
        affinity = Counter()
        liked = {song.get("artist_name") for song in likes}
        for weight, items in [(1, history), (4, likes)]:
            for song in items:
                artist = song.get("artist_name")
                if isinstance(artist, str) and artist:
                    in_mood = mood == song.get("mood") or mood in (song.get("mood_tags") or [])
                    affinity[artist] += weight * (3 if in_mood else 1)
        outcomes = Counter()
        rated = set()
        for row in records:
            track = row["track"]
            if track.get("mood") == mood and track.get("artist_name"):
                # One vote per artist per mix, even if several of its plays were rated.
                vote = (track.get("mix_id") or track.get("file_url"), track["artist_name"])
                if row.get("rating") and vote not in rated:
                    outcomes[track["artist_name"]] += {"better": 2, "worse": -3}.get(row["rating"], 0)
                    rated.add(vote)
        skipped = {str(t).casefold() for t in manager.get_user_skips(g.username, mood)}
        def recording(name):
            return tuple(tokens(re.split(r"\s+[|\u2013-]\s+|\s*\(", name)[0]))
        skip_titles = {recording(name) for name in skipped} - {()}
        liked_urls = {song.get("file_url") for song in likes if song.get("file_url")}
        criteria = {"matched": True, "not_moods": {"$ne": mood},
                    "languages": {"$in": languages} if languages else {"$exists": True}}
        seed = f"{g.username}:{mood}:{datetime.now(timezone.utc).date()}"
        if daily:
            # Rotate the indexed window through YouTube IDs, wrapping at the end.
            pivot = "yt:" + base64.urlsafe_b64encode(hashlib.sha256(seed.encode()).digest()).decode()[:11]
            fields = {field: 1 for field in ("track_name", "artist_name", "file_url",
                                             "cover_url", "video_id", "mood_tags", "languages")}
            window = 320
            pool = list(catalog.discovery.find({**criteria, "key": {"$gte": pivot}}, fields).sort("key", 1).limit(window).batch_size(window))
            if len(pool) < window:
                pool.extend(catalog.discovery.find({**criteria, "key": {"$lt": pivot}}, fields)
                            .sort("key", 1).limit(window - len(pool)).batch_size(window))
        else:
            pool = list(catalog.discovery.aggregate([{"$match": criteria}, {"$sample": {"size": 500}}]))
        if not pool:
            return [], ""
        # Include familiar tracks even when a large regional sample misses them.
        familiar = [t.get("file_url") for t in likes + history if isinstance(t.get("file_url"), str)]
        if familiar:
            ids = [url.rsplit("=", 1)[-1] for url in familiar[:100]
                   if url.startswith("https://www.youtube.com/watch?v=")]
            if ids:
                pool.extend(catalog.discovery.find({**criteria, "video_id": {"$in": ids}}))
        previous = {t["file_url"] for t in history[:30]}
        recent_artists = Counter(t.get("artist_name") for t in history[:8])
        target = options.get("minutes", 0) * 60
        elapsed = 0
        mode = options.get("mode")
        def score(t):
            jitter = int(hashlib.sha256((seed + t["video_id"]).encode()).hexdigest()[:4], 16) / 65536
            return (5 * fit(mood, t.get("mood_tags")) + min(3, affinity[t["artist_name"]] / 3)
                    + max(-5, min(3, outcomes[t["artist_name"]])) - 14 * (t["file_url"] in previous)
                    + (6 if mode == "favorites" and t["artist_name"] in liked else 0)
                    + (2 if t["file_url"] in liked_urls else 0)
                    - min(2, recent_artists[t["artist_name"]]) + jitter)
        def why(t):
            """The strongest true reason this song was picked."""
            artist = t["artist_name"]
            if t["file_url"] in liked_urls:
                return "From your liked songs"
            if outcomes[artist] > 0:
                return f"You felt better after {artist} before"
            if artist in liked:
                return f"You like {artist}"
            if affinity[artist]:
                return f"You often play {artist}"
            if mood in t.get("mood_tags", []):
                return f"A {mood} pick" + (f" in {t['languages'][0]}" if t.get("languages") else "")
            return f"Something new in {t['languages'][0]}" if t.get("languages") else "Something new for you"
        counts = Counter()
        selected = []
        used = set(avoid)
        titles = set()
        for item in sorted(pool, key=score, reverse=True):
            artist = item["artist_name"]
            if mode == "discover" and (artist in affinity or item["file_url"] in liked_urls):
                continue
            if fit(mood, item.get("mood_tags")) < 0:
                continue
            if item["track_name"].casefold() in skipped or item["file_url"] in used or counts[artist] >= (1 if options.get("unique") else 3):
                continue
            # Ignore common video/lyric suffixes when checking alternate uploads.
            title = recording(item["track_name"])
            if title and (title in titles or title in skip_titles):
                continue
            seconds = item.get("seconds") or 210
            if target and selected and abs(target - elapsed - seconds) >= abs(target - elapsed):
                continue
            elapsed += seconds
            titles.add(title)
            used.add(item["file_url"])
            counts[artist] += 1
            track = {k: item[k] for k in ("track_name", "artist_name", "file_url", "cover_url", "video_id", "mood_tags")}
            selected.append({**track, "mood": mood, "why": why(item)})
            if (target and elapsed >= target) or len(selected) >= (18 if daily else 40 if target else 10):
                break
        favorite = next((artist for artist in counts if affinity[artist]), None)
        reason = f"Featuring {favorite} from your listening and likes." if favorite else "Selected from the regional catalog."
        helpful = next((artist for artist in counts if outcomes[artist] > 0), None)
        if helpful:
            reason = f"You felt better after a {mood} mix featuring {helpful}."
        # Spread consecutive tracks by the same artist or publisher.
        for i in range(1, len(selected)):
            if selected[i]["artist_name"] == selected[i-1]["artist_name"]:
                j = next((j for j in range(i+1, len(selected))
                          if selected[j]["artist_name"] != selected[i-1]["artist_name"]), i)
                selected[i], selected[j] = selected[j], selected[i]
        if target:
            reason += f" About {max(1, round(elapsed/60))} minutes."
        if options.get("unique"):
            reason += " One track per artist."
        if mode == "discover":
            reason += " Artists outside your recent plays and likes."
        return selected, reason

    @api.get("/daily")
    def daily():
        prefs = (g.get("account") or manager.get_user_profile(g.username)).get("preferences", {})
        langs = [lang for lang in LANGUAGES if lang in prefs.get("languages", [])]
        records = recent()
        moods = Counter(row["track"]["mood"] for row in records if row["track"].get("mood"))
        mood = moods.most_common(1)[0][0] if moods else "happy"
        tracks, reason = mix(mood, langs, daily=True, records=records)
        if not tracks and langs:
            tracks, reason = mix(mood, [], daily=True, records=records)
        return jsonify(tracks=tracks, reason=reason, mood=mood)

    @api.post("/dj")
    def dj():
        data = request.get_json(silent=True)
        if not isinstance(data, dict) or not isinstance(data.get("text"), str) or not data["text"].strip():
            return jsonify(message="Describe the music you want."), 400
        text = data["text"].strip()[:400]
        if needs_support(text):
            return jsonify(message=MESSAGE, support=True), 422
        context = data.get("context") or {}
        if (not isinstance(context, dict) or not isinstance(context.get("languages", []), list)
                or not isinstance(context.get("mood", ""), str)):
            return jsonify(message="Invalid mix settings."), 400
        fallback = analyzer.analyze_text(text)
        if fallback == "blocked":
            return jsonify(message="Try describing the music another way."), 400
        mood, langs = interpret(text, context, fallback)
        options = dj_options(text, context)
        previous = context.get("mood")
        adjustment = re.fullmatch(r"(?:same mood|different artists|new artists|fresh picks|my likes|more familiar|without repeating artists|allow repeats|balanced)[.!]?", text.lower())
        if previous in POINTS and adjustment:
            mood = previous
        if previous in POINTS and re.search(r"\b(less energetic|slow it down|softer|gentler)\b", text.lower()):
            mood = "calm"
        if previous in POINTS and not mood:
            mood = previous
        if not langs and context.get("languages"):
            langs = [lang for lang in LANGUAGES if lang in context["languages"]]
        requested = mood
        felt = None if adjustment else mood
        if not langs or felt:
            tally(manager.db, "read.text." + ("ok" if felt else "unclear"))
        if not requested and not langs and not any((options["unique"], options["minutes"], options["mode"] != "balanced")):
            return jsonify(message="I couldn't tell the mood from that. Pick one below, or say it another way."), 422
        # Gentle songs for "angry" and for requests without a mood ("Play Kannada songs"),
        # but the Journal only records what the person actually said they feel.
        mood = requested if requested in POINTS else "calm"
        prefs = manager.get_user_profile(g.username).get("preferences", {})
        preferred = [lang for lang in LANGUAGES if lang in prefs.get("languages", [])]
        avoid = data.get("avoid", [])
        avoid = [url for url in avoid[:80] if isinstance(url, str)] if isinstance(avoid, list) else []
        tracks, reason = mix(mood, langs or preferred, avoid=avoid, options=options)
        if not tracks and not langs:
            tracks, reason = mix(mood, [], avoid=avoid, options=options)
        if not tracks:
            return jsonify(message="No more matches in this language yet. Try another language."), 422
        mix_id = uuid.uuid4().hex
        for track in tracks:
            track["mix_id"] = mix_id
        if felt:
            manager.log_mood_history(g.username, felt, "text")
        extra = {k: v for k, v in options.items() if v and v != "balanced"}
        return jsonify(tracks=tracks, explanation=reason, detected_mood=mood, felt=bool(felt),
                       context={"mood": mood, "languages": langs, **extra})
    return api, mix
