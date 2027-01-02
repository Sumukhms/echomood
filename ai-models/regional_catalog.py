"""Grow the public song index from regional YouTube music playlists."""
from concurrent.futures import ThreadPoolExecutor
import logging
import os
import re
import threading
import unicodedata
from datetime import datetime, timedelta, timezone

import requests
from pymongo import DeleteOne, ReturnDocument, UpdateOne

from catalog_moods import infer, VERSION
from mood_journey import fit
from playback_catalog import PlaybackCatalog, clean, tokens
from youtube_import import youtube_page

LANGUAGES = ("Kannada", "Tamil", "Telugu", "Malayalam", "Hindi", "Punjabi", "Bengali",
             "Marathi", "Gujarati", "Odia", "Assamese", "Bhojpuri", "Urdu", "Haryanvi",
             "Rajasthani", "Konkani", "Tulu", "Maithili", "Kashmiri", "Manipuri",
             "Bodo", "Dogri", "Nepali", "Santali", "Sindhi", "Sanskrit", "English",
             "Korean", "Japanese", "Spanish", "French", "German", "Italian")
REGIONAL = LANGUAGES[:LANGUAGES.index("English")]
TARGET = 100_000


def recent_filter():
    return {"matched": True, "indexed_at": {"$gte": datetime.utcnow() - timedelta(days=30)},
            "video_id": {"$type": "string"}}


def regional_size(collection):
    return collection.count_documents({**recent_filter(), "languages": {"$in": list(REGIONAL)}})


AUDIO_LANGUAGES = dict(zip(
    "kn ta te ml hi pa bn mr gu or as bho ur bgc raj gom tcy mai ks mni brx doi ne sat sd sa en ko ja es fr de it".split(),
    LANGUAGES))
AUDIO_LANGUAGES["kok"] = "Konkani"
MOODS = {
    "sad": r"sad|heartbreak|breakup|emotional|pain",
    "sleepy": r"sleep|lullaby|sleepy",
    "focused": r"study|focus|instrumental|lofi|lo fi",
    "calm": r"calm|relaxing|soothing|soft|chill|melodies|melody",
    "romantic": r"love|romantic|romance",
    "nostalgic": r"retro|classic|old|evergreen|90s|80s",
    "happy": r"happy|feel good|joy|upbeat",
    "energetic": r"workout|energy|energetic|mass|motivation",
    "party": r"party|dance|dj|remix",
}
LOG = logging.getLogger(__name__)


def title_words(pattern):
    return re.compile(unicodedata.normalize("NFC", pattern))


# YouTube files trailers, film scenes and birthday wishes under "Music" too.
NEVER_SONGS = title_words(
    r"\b(?:trailers?(?! (?:song|music|theme))|teasers?|making (?:video|of)|song making|motion poster|song promo"
    r"|promo video|behind the scenes|movie clip|film clip|full movie|press meet)\b"
    r"|\bwishing\b.*\bhappy\b|happy birthday[\s,!]*(?:@|to the\b)"
    r"|ट्रेलर|टीज़र|टीजर|ಟ್ರೈಲರ್|ಟ್ರೇಲರ್|ಟೀಸರ್|டிரெய்லர்|ட்ரெய்லர்|டீசர்|ట్రైలర్|ట్రెయిలర్|టీజర్|ട്രെയിലർ|ട്രെയ്‌ലർ|ടീസർ")
# These also turn up in real song titles, so they only count when nothing else says it is music
SELDOM_SONGS = title_words(
    r"\b(?:dialogues?|dialogs?|scenes?|comedy|interview|speech|making|promo|glimpse|first look|audio launch"
    r"|pre[- ]release event|success meet|podcast|vlog|reaction|review|episode|pravachan|shayari)\b"
    r"|डायलॉग|ಡೈಲಾಗ್|டயலாக்|డైలాగ్|ഡയലോഗ്")
MUSIC_WORDS = title_words(
    r"\b(?:songs?|lyrics?|lyrical|audio|music video|lo-?fi|remix|mix|mashup|cover|bgm|theme|jukebox|karaoke|instrumental"
    r"|unplugged|reprise|live|perform(?:s|ance|ing)?|sings|singing|bhajans?|aarti|kirtan|ghazal|qawwali|geet|gana)\b"
    r"|गाना|गीत|ಹಾಡು|பாடல்|పాట|ഗാനം")
TITLE_RULES = 2  # raise when is_song or song_moods changes, so stored songs are checked again


def is_song(title):
    title = unicodedata.normalize("NFC", title).casefold()
    if NEVER_SONGS.search(title):
        return False
    rest = SELDOM_SONGS.sub(" ", title)
    return rest == title or bool(MUSIC_WORDS.search(rest))


def tags_for(title):
    text = clean(title)
    return [mood for mood, pattern in MOODS.items() if re.search(r"\b(" + pattern + r")\b", text)]


# "Happy" is also a common name and a greeting
NOT_A_MOOD = re.compile(
    r"\bhappy (?:new year|birth ?day|anniversary|returns|wedding|days|raj|raikoti|singh|lucky|holi|diwali|deepavali"
    r"|dussehra|navratri|rakhi|raksha bandhan|onam|pongal|ugadi|sankranti|lohri|eid|christmas"
    r"|(?:mothers?|fathers?|mother s|father s|womens?|women s|friendship|valentines?|valentine s|independence|republic) day"
    r"|\w)\b|\b\w+ joy\b(?! songs?\b)")
# Rarely names, so these count anywhere in a title
PLAIN = r"sad|heartbreak|lofi|lo fi|instrumental|lullaby|relaxing|soothing|romantic|remix|80s|90s"
# Often names, so these count only next to a word for music
DOUBTFUL = r"dj|joy|retro|old|classic|soft"
KIND = (r"(?:songs?|hits?|version|melody|melodies|lofi|lo fi|mix|remix|mashup|duet|vibes|flip|trap|beats?|tunes?|music"
        r"|numbers?|theme|playlist|jukebox|cover|सॉन्ग)")
BETWEEN = (r"(?:(?:new|latest|best|top|super|superhit|hit|evergreen|video|audio|lyrical|full|movie|film|folk|wedding|bollywood"
           r"|bhakti|devotional|and|goan|sad|love|romantic|happy|old|retro|classic|90s|80s|party|dance|dj|chill|"
           + "|".join(LANGUAGES).lower() + r") ){0,4}")


def song_moods(title):
    """Moods a video title really describes. Its other parts name films, singers and actors."""
    raw = re.sub(r"\b([89]0)[\u2019']s\b", r"\1s", title)
    brackets = [clean(part) for part in re.findall(r"[(\[]([^()\[\]]*)[)\]]", raw)]
    parts = [NOT_A_MOOD.sub(" ", clean(part)) for part in re.split(r"[|\u2502\u0964#]|\s(?:ll|II|l)\s", re.sub(r"[(\[][^()\[\]]*[)\]]", " | ", raw))]
    name = next((part for part in parts if part.strip()), "")
    everything = " | ".join(parts + brackets)
    moods = []
    for mood, pattern in MOODS.items():
        word = r"\b(?:" + pattern + r")\b"
        if (any(re.fullmatch(PLAIN, hit) for hit in re.findall(word, everything))
                or any(not re.fullmatch(DOUBTFUL, hit) for hit in re.findall(word, name))
                or re.search(word + r" " + BETWEEN + KIND + r"\b", everything)
                or mood == "calm" and re.search(r"\b(?!" + KIND + r"\b)" + BETWEEN.replace("{0,4}", "{1,4}") + r"melod(?:y|ies)\b", everything)
                or any(re.fullmatch(word + r"(?: " + KIND + r")?", part) for part in brackets)):
            moods.append(mood)
    return moods


def regional_track(video):
    info = video.get("snippet", {})
    status = video.get("status", {})
    details = video.get("contentDetails", {})
    if not info.get("title") or not info.get("channelTitle") or not details.get("duration"):
        return None
    region = details.get("regionRestriction", {})
    if (details.get("contentRating", {}).get("ytRating") == "ytAgeRestricted"
            or status.get("uploadStatus", "processed") != "processed"
            or not status.get("embeddable") or status.get("privacyStatus") != "public"
            or info.get("categoryId") != "10" or "IN" in region.get("blocked", [])
            or "IN" not in region.get("allowed", ["IN"])):
        return None
    duration = re.fullmatch(r"PT(?:(\d+)M)?(?:(\d+)S)?", details["duration"])
    if not duration or not 75 <= int(duration[1] or 0)*60 + int(duration[2] or 0) <= 720:
        return None
    title = info["title"]
    if not is_song(title):
        return None
    artist = info["channelTitle"].removesuffix(" - Topic")
    video_id = video["id"]
    images = info.get("thumbnails", {})
    track = {
        "track_name": title, "artist_name": artist, "video_id": video_id,
        "file_url": "https://www.youtube.com/watch?v=" + video_id,
        "cover_url": (images.get("medium") or images.get("default") or {}).get("url", ""),
        "matched": True, "search_text": clean(title + " " + artist),
        "indexed_at": datetime.now(timezone.utc),
        "published": info.get("publishedAt", ""),
        "channel_id": info.get("channelId", ""),
        "seconds": int(duration[1] or 0) * 60 + int(duration[2] or 0),
    }
    audio = AUDIO_LANGUAGES.get((info.get("defaultAudioLanguage") or "").lower().split("-")[0])
    if audio:
        track["languages"] = [audio]
    track["terms"] = tokens(title + " " + artist)
    return track


def recheck_titles(catalog):
    """Apply the current title rules once to songs stored earlier: hide non-songs, drop mood tags that came from names."""
    state = catalog.db["regional_progress"]
    if state.find_one({"_id": "song_filter", "version": TITLE_RULES}):
        return
    songs = catalog.discovery
    hidden, wrong = [], {}
    for row in songs.find({"key": {"$regex": "^yt:"}, "matched": True}, {"track_name": 1, "mood_tags": 1}):
        title = row.get("track_name") or ""
        if not is_song(title):
            hidden.append(row["_id"])
            continue
        # Only tags the old rule read from this title; tags from a mood playlist stay
        found = set(tags_for(title)) & set(row.get("mood_tags") or [])
        extra = found and found - set(song_moods(title))
        if extra:
            wrong.setdefault(tuple(sorted(extra)), []).append(row["_id"])

    def update(ids, change):
        for i in range(0, len(ids), 500):
            songs.update_many({"_id": {"$in": ids[i:i+500]}}, change)

    update(hidden, {"$set": {"matched": False, "not_song": True}})
    for moods, ids in wrong.items():
        update(ids, {"$pull": {"mood_tags": {"$in": list(moods)}}})
    retagged = sum(map(len, wrong.values()))
    state.update_one({"_id": "song_filter"}, {"$set": {"version": TITLE_RULES, "hidden": len(hidden), "retagged": retagged}}, upsert=True)
    print("Hidden non-songs", len(hidden), "corrected moods", retagged, flush=True)


def quality_snapshot(db):
    """Summarize the canonical video rows once per worker pass, never on page load."""
    from collections import Counter
    songs = db.discovery
    match = {**recent_filter(), "key": {"$regex": "^yt:"}}
    rows = songs.aggregate([
        {"$match": match},
        {"$group": {"_id": "$video_id", "languages": {"$first": "$languages"},
                    "tags": {"$first": "$mood_tags"}, "art": {"$first": "$cover_url"},
                    "at": {"$first": "$indexed_at"}}},
        {"$project": {"languages": 1, "at": 1, "art": {"$ne": [{"$ifNull": ["$art", ""]}, ""]},
                      "tagged": {"$gt": [{"$size": {"$ifNull": ["$tags", []]}}, 0]}}},
        # Collapse equal language combinations on MongoDB instead of sending
        # every video to the app worker on each hourly pass.
        {"$group": {"_id": "$languages", "n": {"$sum": 1}, "oldest": {"$min": "$at"},
                    "tagged": {"$sum": {"$cond": ["$tagged", 1, 0]}},
                    "missing": {"$sum": {"$cond": ["$art", 0, 1]}}}},
    ])
    coverage, tagged = Counter(), Counter()
    total = regional = missing = untagged = 0
    oldest = None
    for row in rows:
        total += row["n"]
        langs = set(row["_id"] or [])
        if langs.intersection(REGIONAL):
            regional += row["n"]
        for lang in langs:
            coverage[lang] += row["n"]
            tagged[lang] += row["tagged"]
        untagged += row["n"] - row["tagged"]
        missing += row["missing"]
        if oldest is None or row["oldest"] < oldest:
            oldest = row["oldest"]
    # Alternate uploads may be legitimate versions. Flag them, never delete by title.
    duplicates = list(songs.aggregate([
        {"$match": {**match, "search_text": {"$type": "string"}, "seconds": {"$gt": 0}}},
        {"$group": {"_id": {"name": "$search_text", "length": "$seconds"}, "n": {"$sum": 1}}},
        {"$match": {"n": {"$gt": 1}}},
        {"$group": {"_id": None, "extra": {"$sum": {"$subtract": ["$n", 1]}}}},
    ]))
    result = {"at": datetime.utcnow(), "oldest": oldest, "total": total, "regional": regional,
              "target": TARGET, "missing": missing, "untagged": untagged,
              "duplicates": duplicates[0]["extra"] if duplicates else 0,
              "languages": [[lang, coverage[lang], tagged[lang]] for lang in LANGUAGES]}
    db.regional_progress.update_one({"_id": "quality"}, {"$set": result}, upsert=True)
    return result


def catalog_sample(db, removed=0):
    now = datetime.utcnow()
    fields = {"$inc": {"removed": removed}, "$setOnInsert": {"at": now}}
    if not removed:
        fields["$set"] = {"size": db.discovery.count_documents({"matched": True})}
    db.catalog_samples.update_one({"_id": now.date().isoformat()}, fields, upsert=True)


def refresh_catalog(catalog, batches=50):
    """Recheck 2,500 oldest entries per hour. Network errors leave the batch intact."""
    if not catalog.api_key_fn():
        return
    collection = catalog.discovery
    cutoff = datetime.now(timezone.utc) - timedelta(days=25)
    for batch in range(batches + 1):
        # At most one extra, independently verified batch per hourly pass.
        criteria = {"recheck": {"$exists": True}} if batch == 0 else {"indexed_at": {"$lte": cutoff}}
        rows = list(collection.find(criteria,
                    {"video_id": 1, "indexed_at": 1}).sort("indexed_at", 1).limit(50))
        if not rows:
            if batch == 0:
                continue
            return
        ids = [r["video_id"] for r in rows]
        response = youtube_page("videos", catalog, part="snippet,status,contentDetails", id=",".join(ids))
        if not isinstance(response.get("items"), list) or response.get("error"):
            raise ValueError("Incomplete video verification response")
        videos = {item["id"]: item for item in response["items"]}
        writes = []
        missing = []
        for row in rows:
            vid = row["video_id"]
            match = {"_id": row["_id"], "indexed_at": row["indexed_at"]}
            track = regional_track(videos[vid]) if vid in videos else None
            if track:
                writes.append(UpdateOne(match, {"$set": track, "$unset": {"recheck": ""}}))
            else:
                writes.append(DeleteOne(match))
                missing.append(vid)
        result = collection.bulk_write(writes, ordered=False)
        if result and result.deleted_count:
            catalog_sample(catalog.db, result.deleted_count)
        if missing:
            catalog.db["video_cache"].delete_many({"video_id": {"$in": missing}})
            collection.update_many({"video_id": {"$in": missing}, "indexed_at": {"$exists": False}},
                                   {"$set": {"matched": False}, "$unset": {"video_id": ""}})


def maintain_catalog(catalog):
    # Run in the worker thread so index builds never hold up API startup.
    songs = catalog.discovery
    songs.create_index("recheck", sparse=True)
    songs.create_index("indexed_at", expireAfterSeconds=30 * 86400)
    catalog.db["video_cache"].create_index("checked_at", expireAfterSeconds=30 * 86400)
    # Backfill only missing fields in bounded writes. Resume safely after restarts.
    pending = []
    for song in songs.find({"terms": {"$exists": False}}, {"track_name": 1, "artist_name": 1}):
        words = tokens(f"{song.get('track_name', '')} {song.get('artist_name', '')}")
        pending.append(UpdateOne({"_id": song["_id"], "terms": {"$exists": False}},
                                 {"$set": {"terms": words}}))
        if len(pending) == 500:
            songs.bulk_write(pending, ordered=False)
            pending = []
    if pending:
        songs.bulk_write(pending, ordered=False)
    songs.create_index("terms")
    songs.create_index("video_id")
    songs.create_index("occasions", sparse=True)


def index_playlist(collection, catalog, language, playlist, pages=5, checkpoint=None, occasion=None, mood=None, regional_only=False, focus=None):
    """`mood` is what the whole playlist is for; songs whose own title says the opposite don't get it."""
    snippet = playlist["snippet"]
    playlist_tags = tags_for(NOT_A_MOOD.sub(" ", clean(snippet["title"])))
    playlist_id = playlist["id"]["playlistId"]
    if focus:
        playlist_id = focus + ":" + playlist_id
    saved = checkpoint.find_one({"_id": playlist_id}) if checkpoint is not None else None
    if saved and saved.get("finished"):
        return 0
    token = saved.get("next") if saved else None
    added = 0
    for _ in range(pages):
        page = youtube_page("playlistItems", catalog, part="contentDetails",
                            playlistId=playlist["id"]["playlistId"], pageToken=token)
        ids = [item["contentDetails"]["videoId"] for item in page.get("items", [])
               if item.get("contentDetails", {}).get("videoId")]
        if not ids:
            break
        videos = youtube_page("videos", catalog, part="snippet,status,contentDetails", id=",".join(ids))
        writes = []
        # Moods that listeners voted a song out of must not come back with the next import
        rejected = {row["key"]: row["not_moods"] for row in collection.find(
            {"key": {"$in": ["yt:" + i for i in ids]}, "not_moods.0": {"$exists": True}}, {"key": 1, "not_moods": 1})}
        for video in videos.get("items", []):
            track = regional_track(video)
            if not track:
                continue
            if regional_only and not set(track.get("languages", [language])).intersection(REGIONAL):
                continue
            title, video_id = track["track_name"], track["video_id"]
            if focus:
                # Never infer a language just because a mixed publisher once used it.
                if not track.get("languages"):
                    names = clean(title + " " + track["artist_name"]).split()
                    labels = [lang for lang in REGIONAL if lang.lower() in names]
                    if labels == [focus]:
                        track["languages"] = labels
                if focus not in track.get("languages", []):
                    continue
            own = song_moods(title)
            tags = own or playlist_tags
            if mood and mood not in tags and fit(mood, own) >= 0:
                tags = [*tags, mood]
            tags = [tag for tag in tags if tag not in rejected.get("yt:" + video_id, ())]
            added_tags = {"mood_tags": {"$each": tags}}
            if "languages" not in track and language:
                added_tags["languages"] = language
            if occasion:
                added_tags["occasions"] = occasion
            update = {"$set": track, "$addToSet": added_tags}
            if not tags:
                inferred = infer(title)
                if inferred:
                    del added_tags["mood_tags"]
                    update["$setOnInsert"] = {"mood_tags": inferred, "mood_source": VERSION}
            writes.append(UpdateOne({"key": "yt:" + video_id}, update, upsert=True))
        if writes:
            added += collection.bulk_write(writes, ordered=False).upserted_count
        token = page.get("nextPageToken")
        if checkpoint is not None:
            checkpoint.update_one({"_id": playlist_id}, {"$set": {
                "next": token, "finished": not token, "updated": datetime.now(timezone.utc),
            }}, upsert=True)
        if not token:
            break
    return added


def expand_publishers(catalog, rounds=16):
    """Use language-specific channels or explicit audio metadata on mixed channels."""
    collection = catalog.discovery
    checkpoints = catalog.db["publisher_progress"]
    counts = {row["_id"]: row["n"] for row in collection.aggregate([
        {"$match": recent_filter()}, {"$unwind": "$languages"},
        {"$group": {"_id": "$languages", "n": {"$sum": 1}}}])}
    channels = {}
    volume = {}
    rows = collection.aggregate([
        {"$match": {**recent_filter(), "channel_id": {"$ne": ""}, "languages": {"$in": list(REGIONAL)}}},
        {"$group": {"_id": "$channel_id", "name": {"$first": "$artist_name"},
                    "n": {"$sum": 1}}},
    ])
    for row in rows:
        names = clean(row["name"]).split()
        matches = [language for language in LANGUAGES if language.lower() in names]
        if not row["_id"]:
            continue
        volume[row["_id"]] = row["n"]
        if len(matches) == 1 and matches[0] in REGIONAL:
            channels[row["_id"]] = matches[0]
        elif row["n"] >= 4 and not matches:
            # Mixed publishers are usable only with explicit video audio language.
            channels[row["_id"]] = None
    jobs = []
    for i in range(0, len(channels), 50):
        ids = list(channels)[i:i+50]
        result = youtube_page("channels", catalog, part="contentDetails", id=",".join(ids))
        for item in result["items"]:
            uploads = item["contentDetails"]["relatedPlaylists"]["uploads"]
            jobs.append((channels[item["id"]], uploads, volume[item["id"]]))

    finished = set(checkpoints.distinct("_id", {"finished": True}))
    jobs = sorted((job for job in jobs if job[1] not in finished),
                  key=lambda job: (counts.get(job[0], TARGET), -job[2]))
    def ingest(job):
        language, uploads, _ = job
        playlist = {"id": {"playlistId": uploads}, "snippet": {"title": ""}}
        try:
            return index_playlist(collection, catalog, language, playlist, pages=3, checkpoint=checkpoints, regional_only=True)
        except requests.HTTPError as exc:
            if exc.response.status_code in (400, 404):
                if exc.response.status_code == 400:
                    checkpoints.update_one({"_id": uploads}, {"$unset": {"next": ""}})
                return 0
            raise

    print("Regional publishers", len(jobs), flush=True)
    with ThreadPoolExecutor(max_workers=10) as executor:
        for cycle in range(rounds):
            total = regional_size(collection)
            if total >= TARGET or not jobs:
                break
            # Leave capacity for scheduled rechecks and playlist imports.
            budget = catalog.db.youtube_usage.find_one({"day": catalog._quota_day()}) or {}
            available = (5100 - budget.get("list_units", 0)) // 6
            if available <= 0:
                break
            count = min(available, 36, len(jobs), max(1, (TARGET - total + 99) // 100))
            results = list(executor.map(ingest, jobs[:count]))
            additions = sum(results)
            print("Publisher round", cycle+1, "added", additions, "catalog", total+additions, flush=True)
            # Continue productive channels on the next page. Rotate exhausted
            # or low-yield sources to the end, never replay a finished playlist.
            active = list(zip(jobs[:count], results))
            jobs = ([job for job, n in active if n >= 40] + jobs[count:]
                    + [job for job, n in active if n < 40])
            finished = set(checkpoints.distinct("_id", {"finished": True}))
            jobs = [job for job in jobs if job[1] not in finished]


def expand_channels(catalog):
    """Find mood playlists from music channels already represented in the index."""
    collection = catalog.discovery
    if not catalog.api_key_fn() or collection is None:
        return
    progress = catalog.db["channel_imports"]
    recent = datetime.now(timezone.utc) - timedelta(days=14)
    completed = set(progress.distinct("_id", {"checked": {"$gt": recent}}))
    channels = set(collection.distinct("channel_id")) - {""}
    missing = collection.find({"languages": {"$exists": True}, "channel_id": {"$exists": False}}, {"video_id": 1})
    ids = [row["video_id"] for row in missing]
    stop = threading.Event()

    def fetch_channels(batch):
        details = youtube_page("videos", catalog, part="snippet", id=",".join(batch))
        updates = []
        for item in details.get("items", []):
            info = item["snippet"]
            updates.append(UpdateOne({"key": "yt:" + item["id"]}, {"$set": {
                "channel_id": info["channelId"], "published": info["publishedAt"],
            }}))
        if updates:
            collection.bulk_write(updates, ordered=False)

    def playlists(channel):
        found = []
        token = None
        for _ in range(3):
            if stop.is_set():
                break
            try:
                page = youtube_page("playlists", catalog, part="snippet,contentDetails",
                                    channelId=channel, pageToken=token)
            except requests.HTTPError as error:
                if error.response.status_code == 403:
                    stop.set()
                break
            except requests.RequestException:
                break
            for item in page.get("items", []):
                title = clean(item["snippet"]["title"])
                languages = [lang for lang in LANGUAGES if lang.lower() in title.split()]
                count = item["contentDetails"]["itemCount"]
                if len(languages) == 1 and count >= 5 and item["id"] not in completed:
                    found.append((languages[0], count, item["id"], item["snippet"]["title"]))
            token = page.get("nextPageToken")
            if not token:
                break
        return found

    def import_one(job):
        language, _, identifier, title = job
        if stop.is_set():
            return 0
        playlist = {"id": {"playlistId": identifier}, "snippet": {"title": title}}
        try:
            count = index_playlist(collection, catalog, language, playlist, pages=4)
            progress.update_one({"_id": identifier}, {"$set": {
                "checked": datetime.now(timezone.utc), "language": language,
            }}, upsert=True)
            return count
        except requests.HTTPError as error:
            if error.response.status_code == 403:
                stop.set()
        except requests.RequestException:
            LOG.warning("Playlist temporarily unavailable")
        return 0

    with ThreadPoolExecutor(max_workers=8) as executor:
        list(executor.map(fetch_channels, [ids[i:i+50] for i in range(0, len(ids), 50)]))
        channels.update(collection.distinct("channel_id"))
        channels.discard("")
        print("Channels", len(channels), flush=True)
        groups = {}
        for batch in executor.map(playlists, sorted(channels)[:350]):
            for job in batch:
                groups.setdefault(job[0], []).append(job)
        for group in groups.values():
            group.sort(key=lambda job: -job[1])
        jobs = [group[index] for index in range(max(map(len, groups.values()), default=0))
                for group in groups.values() if index < len(group)]
        print("Eligible playlists", len(jobs), sorted(groups), flush=True)
        total = regional_size(collection)
        for offset in range(0, min(750, len(jobs)), 16):
            if total >= TARGET or stop.is_set():
                break
            total += sum(executor.map(import_one, jobs[offset:offset+16]))
            print("Playlists processed", offset + 16, "catalog", total, flush=True)
        if stop.is_set():
            print("Provider rejected further list requests", flush=True)


# Truly happy songs are the scarcest: few titles say so, and most that do mean a name
HAPPY_PLAYLIST = re.compile(r"\b(?:happy|feel(?:ing?)? good|upbeat|peppy|cheerful|mood booster)\b")
OTHER_PLAYLIST = re.compile(r"\b(?:birthday|kids|children|rhymes|bhajans?|devotional|sad|sleep|movie|film)\b")
HAPPY_FIRST = ("Hindi", "Tamil", "Punjabi")
HAPPY_ENOUGH = 100


def happy_playlist(title, language):
    title = NOT_A_MOOD.sub(" ", clean(title))
    named = {name for name in LANGUAGES if name.lower() in title.split()}
    if "bollywood" in title.split():
        named.add("Hindi")
    return named == {language} and bool(HAPPY_PLAYLIST.search(title)) and not OTHER_PLAYLIST.search(title)


def gather_happy(catalog, limit=3):
    """Look for happy playlists in languages short of happy songs; each search runs at most once in two weeks."""
    if not catalog.api_key_fn() or catalog.discovery is None:
        return
    progress = catalog.db["mood_imports"]
    recent = datetime.utcnow() - timedelta(days=14)
    regional = LANGUAGES[:LANGUAGES.index("English")]
    languages = [*HAPPY_FIRST, *(name for name in regional if name not in HAPPY_FIRST)]
    for words in ("feel good", "happy"):
        for language in languages:
            key = f"{language}:{words}"
            if (progress.find_one({"_id": key, "at": {"$gt": recent}})
                    or catalog.discovery.count_documents({"matched": True, "languages": language, "mood_tags": "happy"},
                                                         limit=HAPPY_ENOUGH) >= HAPPY_ENOUGH):
                continue
            if limit <= 0:
                return
            limit -= 1
            found = youtube_page("search", catalog, part="snippet", type="playlist", regionCode="IN",
                                 q=f"{language} {words} songs", safeSearch="moderate")
            progress.update_one({"_id": key}, {"$set": {"at": datetime.utcnow()}}, upsert=True)
            playlists = [item for item in found.get("items", []) if happy_playlist(item["snippet"]["title"], language)][:6]
            added = 0
            for playlist in playlists:
                try:
                    added += index_playlist(catalog.discovery, catalog, language, playlist, pages=4, mood="happy")
                except requests.HTTPError as error:
                    if error.response.status_code != 404:
                        raise
            print("Happy playlists", language, len(playlists), "new videos", added, flush=True)


def underserved(collection):
    counts = {row["_id"]: row["count"] for row in collection.aggregate([
        {"$match": recent_filter()}, {"$unwind": "$languages"},
        {"$group": {"_id": "$languages", "count": {"$sum": 1}}},
    ])}
    regional = LANGUAGES[:LANGUAGES.index("English")]
    return sorted((lang for lang in regional if counts.get(lang, 0) < 1500),
                  key=lambda lang: counts.get(lang, 0))


def grow_small(catalog, per_language=2, pages=2):
    """Spend bounded list reads on the thinnest languages, even after reaching TARGET."""
    db = catalog.db
    progress = db["small_language_imports"]
    wanted = underserved(catalog.discovery)[:5]
    total = 0
    for lang in wanted:
        usage = db.youtube_usage.find_one({"day": catalog._quota_day()}) or {}
        if usage.get("list_units", 0) + 1 + 2*pages*per_language > 5150:
            break
        rows = catalog.discovery.aggregate([
            {"$match": {**recent_filter(), "languages": lang, "channel_id": {"$ne": ""}}},
            {"$group": {"_id": "$channel_id", "n": {"$sum": 1}}},
            {"$sort": {"n": -1}}, {"$limit": 50}])
        ids = [r["_id"] for r in rows if r["_id"]]
        if not ids:
            continue
        result = youtube_page("channels", catalog, part="contentDetails", id=",".join(ids))
        uploads = {i["id"]: i["contentDetails"]["relatedPlaylists"]["uploads"]
                   for i in result["items"]}
        done = set(progress.distinct("_id", {"finished": True}))
        jobs = [uploads[i] for i in ids if i in uploads and lang + ":" + uploads[i] not in done]
        def ingest(identifier, language=lang):
            playlist = {"id": {"playlistId": identifier}, "snippet": {"title": ""}}
            try:
                return index_playlist(catalog.discovery, catalog, None, playlist, pages=pages,
                                      checkpoint=progress, focus=language)
            except requests.HTTPError as exc:
                if exc.response.status_code not in (400, 404):
                    raise
                progress.update_one({"_id": language + ":" + identifier},
                                    {"$set": {"finished": True}}, upsert=True)
                return 0
        with ThreadPoolExecutor(max_workers=4) as pool:
            added = sum(pool.map(ingest, jobs[:per_language]))
        print("Small catalog", lang, added, flush=True)
        total += added
    return total


def expand(catalog, limit=8):
    if not catalog.api_key_fn() or catalog.discovery is None:
        return
    state = catalog.db["regional_progress"]
    priority = None
    for _ in range(limit):
        now = datetime.now(timezone.utc)
        state.update_one({"_id": "rotation"}, {"$setOnInsert": {"position": 0, "next": now}}, upsert=True)
        job = state.find_one_and_update({"_id": "rotation", "next": {"$lte": now}},
                                        {"$set": {"next": now + timedelta(minutes=15)}},
                                        return_document=ReturnDocument.AFTER)
        if not job:
            break
        position = job["position"]
        language = LANGUAGES[position % len(LANGUAGES)]
        style = ("hits", *MOODS)[(position // len(LANGUAGES)) % (len(MOODS)+1)]
        playlists = job.get("playlists")
        # Alternate regular searches with extra turns for thin regional catalogs.
        # Keep the chosen language alongside pending playlists across restarts.
        extra = job.get("extra", False)
        language = job.get("pending_language", language)
        if playlists is None:
            extra = False
            if position % 2 and job.get("last_extra") != position:
                if priority is None:
                    priority = underserved(catalog.discovery)
                if priority:
                    extra = True
                    turn = job.get("extra_turn", 0)
                    language = priority[turn % len(priority)]
                    style = ("film", "folk", "love", "popular")[(turn // len(priority)) % 4]
            results = youtube_page("search", catalog, part="snippet", type="playlist", regionCode="IN",
                                   q=f"{language} {style} songs", safeSearch="moderate")
            playlists = [{"id": item["id"], "snippet": {"title": item["snippet"]["title"]}}
                         for item in results.get("items", [])
                         if language.lower() in clean(item["snippet"]["title"]).split()][:6]
            state.update_one({"_id": "rotation"}, {"$set": {
                "playlists": playlists, "pending_language": language, "extra": extra}})
        added = 0
        for playlist in playlists:
            try:
                added += index_playlist(catalog.discovery, catalog, language, playlist)
            except requests.HTTPError as error:
                if error.response.status_code != 404:
                    raise
            if added >= 600:
                break
        print(language, style, "new videos", added, flush=True)
        state.update_one({"_id": "rotation", "position": position}, {
            "$inc": {"extra_turn": 1} if extra else {"position": 1},
            "$set": {"next": now, "last_extra": position if extra else -1},
            "$unset": {"playlists": "", "pending_language": "", "extra": ""},
        })


def start_expansion(catalog):
    def run():
        initialized = False
        while True:
            try:
                if not initialized:
                    maintain_catalog(catalog)
                    initialized = True
            except Exception as exc:
                LOG.warning("Catalog indexes: %s", type(exc).__name__)
            try:
                recheck_titles(catalog)
            except Exception as exc:
                LOG.warning("Song filter: %s", type(exc).__name__)
            try:
                refresh_catalog(catalog)
            except Exception as exc:
                LOG.warning("Video refresh: %s", type(exc).__name__)
            try:
                if os.getenv("DISABLE_REGIONAL_CATALOG") != "1":
                    from occasions import gather
                    gather(catalog)
            except Exception as exc:
                LOG.warning("Festival songs: %s", type(exc).__name__)
            try:
                if os.getenv("DISABLE_REGIONAL_CATALOG") != "1":
                    grow_small(catalog)
                    gather_happy(catalog)
            except Exception as exc:
                LOG.warning("Happy songs: %s", type(exc).__name__)
            try:
                if os.getenv("DISABLE_REGIONAL_CATALOG") != "1":
                    expand(catalog, limit=8)
                    budget = catalog.db.youtube_usage.find_one({"day": catalog._quota_day()}) or {}
                    if budget.get("list_units", 0) < 4800 and regional_size(catalog.discovery) < TARGET:
                        expand_publishers(catalog, rounds=1)
            except Exception as exc:
                LOG.warning("Regional catalog refresh stopped: %s", type(exc).__name__)
            try:
                from catalog_moods import classify
                scan = catalog.db.regional_progress.find_one({"_id": "mood_scan"}) or {}
                if scan.get("at", datetime.min) < datetime.utcnow() - timedelta(days=1):
                    classify(catalog.db, apply=True, since=scan.get("at"))
            except Exception as exc:
                LOG.warning("Metadata moods: %s", type(exc).__name__)
            try:
                catalog_sample(catalog.db)
                quality_snapshot(catalog.db)
            except Exception as exc:
                LOG.warning("Catalog count: %s", type(exc).__name__)
            threading.Event().wait(3600)
    threading.Thread(target=run, daemon=True, name="regional-catalog").start()


if __name__ == "__main__":
    import argparse
    parser = argparse.ArgumentParser()
    parser.add_argument("--channels", action="store_true")
    parser.add_argument("--publishers", action="store_true")
    args = parser.parse_args()
    from database import MongoManager
    manager = MongoManager()
    catalog = PlaybackCatalog(manager.db, lambda: os.getenv("YOUTUBE_API_KEY"))
    try:
        if args.publishers:
            expand_publishers(catalog)
        elif args.channels:
            expand_channels(catalog)
        else:
            expand(catalog)
    except Exception as exc:
        print("Import failed:", type(exc).__name__, str(exc) if isinstance(exc, KeyError) else "",
              getattr(getattr(exc, "response", None), "status_code", ""))
        raise SystemExit(1)
    print("Regional videos", manager.db.discovery.count_documents({"languages": {"$exists": True}}))
