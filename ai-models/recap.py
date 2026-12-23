"""A monthly look back, patterns in when moods happen, and private Journal notes."""
import re
from collections import Counter
from datetime import datetime, timedelta

from bson import ObjectId
from flask import Blueprint, g, jsonify, request

from support import MESSAGE, needs_support

NOTE_LENGTH = 500
PARTS = ((5, "night"), (12, "morning"), (17, "afternoon"), (22, "evening"), (24, "night"))


def part_of(moment):
    return next(name for hour, name in PARTS if moment.hour < hour)


def patterns(rows, least=4):
    """Times when one mood clearly leads: at least `least` check-ins and half of them the same."""
    groups = {}
    for moment, mood in rows:
        groups.setdefault(part_of(moment), Counter())[mood] += 1
        groups.setdefault("weekend" if moment.weekday() >= 5 else "weekday", Counter())[mood] += 1
    found = []
    for when, moods in groups.items():
        mood, count = moods.most_common(1)[0]
        total = sum(moods.values())
        if total >= least and count * 2 >= total:
            found.append({"when": when, "mood": mood, "count": count, "total": total})
    return sorted(found, key=lambda row: (-row["count"] / row["total"], -row["total"]))[:3]


def recap_pages(db):
    api = Blueprint("recap", __name__, url_prefix="/api")

    @api.get("/recap")
    def recap():
        offset = request.args.get("tz", 330, type=int)  # minutes ahead of UTC; India by default
        shift = timedelta(minutes=max(-840, min(840, 330 if offset is None else offset)))
        now = datetime.utcnow() + shift
        rows = [(row["timestamp"] + shift, row.get("mood") or "calm") for row in
                db["mood_history"].find({"username": g.username, "timestamp": {"$type": "date"}},
                                        {"timestamp": 1, "mood": 1}).sort("timestamp", -1).limit(5000)]
        totals = {row["month"]: row for row in db["monthly_listening"].find({"username": g.username})}
        months = sorted({moment.strftime("%Y-%m") for moment, _ in rows} | set(totals), reverse=True)[:12]
        month = request.args.get("month", "")
        if not re.fullmatch(r"20\d\d-(0[1-9]|1[0-2])", month):
            month = now.strftime("%Y-%m")
        mine = [(moment, mood) for moment, mood in rows if moment.strftime("%Y-%m") == month]
        start = datetime.strptime(month, "%Y-%m")
        end = (start + timedelta(days=32)).replace(day=1)
        artists, helped = Counter(), Counter()
        # Artists come from the listening history, which keeps 90 days; older months have totals only
        for row in db["listening"].find({"username": g.username, "at": {"$gte": start - shift, "$lt": end - shift}},
                                        {"track.artist_name": 1, "rating": 1}):
            artist = row["track"].get("artist_name")
            if artist:
                artists[artist] += 1
                if row.get("rating") == "better":
                    helped[artist] += 1
        total = totals.get(month, {})
        ratings = {key: max(0, value) for key, value in total.get("ratings", {}).items()}
        return jsonify(month=month, months=months, check_ins=len(mine), days=len({moment.date() for moment, _ in mine}),
                       moods=Counter(mood for _, mood in mine).most_common(5), plays=total.get("plays", 0),
                       ratings=ratings, artists=[name for name, _ in artists.most_common(3)],
                       helped=[name for name, _ in helped.most_common(3)],
                       patterns=patterns([row for row in rows if row[0] > now - timedelta(days=90)]))

    @api.post("/mood/note")
    def note():
        data = request.get_json(silent=True)
        if (not isinstance(data, dict) or not isinstance(data.get("note"), str)
                or not isinstance(data.get("id"), str) or not ObjectId.is_valid(data["id"])):
            return jsonify(message="Write a note first."), 400
        words = data["note"].strip()[:NOTE_LENGTH]
        change = {"$set": {"note": words}} if words else {"$unset": {"note": ""}}
        if not db["mood_history"].update_one({"_id": ObjectId(data["id"]), "username": g.username}, change).matched_count:
            return jsonify(message="That Journal entry is gone."), 404
        # The note is the person's own diary, so it is kept, and a helpline is shown beside it
        support = needs_support(words)
        return jsonify(success=True, note=words, support=support, message=MESSAGE if support else "")

    return api
