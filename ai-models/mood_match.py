"""Mood Match: two people each say how they feel and get a mix that meets in the middle.

Nobody's mood is guessed or looked up. The person who starts a match chooses what to share, the
other person sees it only after sharing theirs, and matches disappear after a week.
"""
import secrets
from datetime import datetime, timedelta
from random import sample

from flask import Blueprint, g, jsonify, request
from pymongo.database import Database

from guest import text
from mood_journey import POINTS, journey_stages
from operations import tally
from regional_catalog import LANGUAGES

MATCH_DAYS = 7


def meeting_moods(first, second):
    """The mood between two distant ones, or both when they are already close."""
    stages = journey_stages(first, second)
    return stages[1:2] if len(stages) == 3 else list(dict.fromkeys(stages))


def match_pages(db, pool, limiter):
    api = Blueprint("match", __name__, url_prefix="/api/match")
    matches = db["mood_matches"]
    if isinstance(db, Database):
        matches.create_index("expires", expireAfterSeconds=0)
        matches.create_index("owner")

    def choice():
        data = request.get_json(silent=True)
        if not isinstance(data, dict) or data.get("mood") not in POINTS:
            return None, None, None
        asked = data.get("languages") if isinstance(data.get("languages"), list) else []
        return data, data["mood"], [name for name in LANGUAGES if name in asked][:5]

    def find(identifier):
        row = matches.find_one({"_id": identifier})
        return row if row and row["expires"] > datetime.utcnow() else None

    def view(row):
        if not row:
            return jsonify(message="This Mood Match has expired."), 404
        if "answer" not in row:
            return jsonify(success=True, waiting=True, owner=row["owner"])
        return jsonify(success=True, waiting=False, owner=row["owner"], mood=row["mood"], **row["answer"])

    @api.post("")
    @limiter.limit("30 per hour", key_func=lambda: g.username, exempt_when=lambda: request.method == "OPTIONS")
    def start():
        _, mood, languages = choice()
        if not mood:
            return jsonify(message="Pick a mood."), 400
        identifier = secrets.token_hex(8)
        matches.insert_one({"_id": identifier, "owner": g.username, "mood": mood, "languages": languages,
                            "expires": datetime.utcnow() + timedelta(days=MATCH_DAYS)})
        return jsonify(success=True, id=identifier)

    @api.get("/<identifier>")
    def show(identifier):
        return view(find(identifier))

    @api.post("/<identifier>/answer")
    @limiter.limit("60 per minute", exempt_when=lambda: request.method == "OPTIONS")
    def answer(identifier):
        data, mood, languages = choice()
        if not mood:
            return jsonify(message="Pick a mood."), 400
        row = find(identifier)
        if not row or "answer" in row:
            return view(row)
        both = [name for name in row["languages"] if name in languages]
        moods = meeting_moods(row["mood"], mood)
        songs = {}
        for language in both or list(dict.fromkeys(row["languages"] + languages)) or ["Hindi", "English"]:
            for middle in moods:
                songs.update({song["video_id"]: song for song in pool(middle, language)})
        if row["mood"] == mood:
            why = f"You both feel {mood}"
        else:
            why = f"Between {row['mood']} and {mood}"
        tracks = [{**song, "why": why} for song in sample(list(songs.values()), min(len(songs), 15))]
        if not tracks:
            return jsonify(message="No songs came back for that pair. Try another mood."), 503
        reply = {"name": text(data.get("name"), 30) or "Your friend", "their_mood": mood, "middle": moods, "tracks": tracks}
        # Only the first answer counts, even when two arrive together
        if matches.update_one({"_id": identifier, "answer": {"$exists": False}}, {"$set": {"answer": reply}}).modified_count:
            tally(db, "match_answered")
        return view(find(identifier))

    return api
