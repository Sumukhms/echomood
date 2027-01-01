"""Private operational metrics. No raw error messages, URLs, recordings or song titles."""
import ipaddress
import hashlib
import hmac
import os
import re
import time
from collections import Counter
from datetime import datetime, timedelta

from flask import Blueprint, g, jsonify, request
from pymongo.database import Database
from pymongo.errors import PyMongoError

from mood_journey import POINTS
from regional_catalog import LANGUAGES

TIMINGS = ("songs", "home", "startup")
EVENTS = TIMINGS + ("stall", "visit", "start", "skip", "failure", "browser", "promise", "render")
REASONS = ("file", "video", "timeout", "quota", "not_found", "error", "not_configured")


_ADMIN_FLAGS = {}  # username -> (expires, bool); display only, never used to grant access
_ADMIN_FLAG_SECONDS = 300


def is_admin(db, username, account=None, cached=False):
    if cached:
        hit = _ADMIN_FLAGS.get(username)
        if hit and hit[0] > time.monotonic():
            return hit[1]
    user = account if account is not None else db.users.find_one({"username": username})
    result = bool(user and db.dashboard_admins.find_one({"_id": user["_id"], "enabled": True}))
    if len(_ADMIN_FLAGS) >= 1024:
        _ADMIN_FLAGS.pop(next(iter(_ADMIN_FLAGS)), None)
    _ADMIN_FLAGS[username] = (time.monotonic() + _ADMIN_FLAG_SECONDS, result)
    return result


def visitor_id(username):
    """The coded identifier used in daily usage counts."""
    return hmac.new(os.environ["JWT_SECRET"].encode(), ("usage-v1:" + username).encode(), hashlib.sha256).hexdigest()


def tally(db, name):
    """Count an event for the day with nothing about who did it."""
    now = datetime.utcnow()
    try:
        db["event_daily"].update_one({"_id": now.date().isoformat() + " " + name},
                                     {"$inc": {"count": 1}, "$set": {"at": now, "name": name}}, upsert=True)
    except PyMongoError:
        pass  # counting must never get in the way


def server_checks(db):
    """What the owner can't see from outside: database size and whose address the limits count."""
    try:
        stats = db.command("dbStats")
        used = round((stats["dataSize"] + stats["indexSize"]) / 1024 / 1024, 1)
    except Exception:  # not available on every database
        used = None
    try:
        public = ipaddress.ip_address(request.remote_addr or "").is_global
    except ValueError:
        public = False
    return dict(databaseMb=used, address=request.remote_addr, addressPublic=public)


def operations(db, catalog, limiter):
    api = Blueprint("operations", __name__, url_prefix="/api")
    daily = db["usage_daily"]
    faults = db["error_daily"]
    if isinstance(db, Database):
        for collection in (daily, faults, db.catalog_samples, db.event_daily):
            collection.create_index("at", expireAfterSeconds=35 * 86400)

    def fault(kind):
        now = datetime.utcnow()
        faults.update_one({"_id": now.date().isoformat()+"."+kind},
                          {"$inc": {"count": 1}, "$set": {"at": now, "kind": kind}}, upsert=True)

    @api.after_app_request
    def server_errors(response):
        if response.status_code >= 500 and request.endpoint != "health_check":
            try:
                fault("server / " + (request.endpoint or "unknown") + " / " + str(response.status_code))
            except PyMongoError:
                pass
        return response

    @api.post("/usage/visit")
    @limiter.limit("60 per hour", exempt_when=lambda: request.method == "OPTIONS")
    def visit():
        """Signed-out visitors: a bare daily count of sign-in screens and shared links opened."""
        data = request.get_json(silent=True)
        if not isinstance(data, dict) or data.get("kind") not in ("door", "link", "guest", "guest_play"):
            return jsonify(message="Invalid event"), 400
        tally(db, data["kind"])
        return "", 204

    @api.post("/usage")
    @limiter.limit("240 per minute", key_func=lambda: g.username, exempt_when=lambda: request.method == "OPTIONS")
    def usage():
        data = request.get_json(silent=True)
        if not isinstance(data, dict) or data.get("kind") not in EVENTS:
            return jsonify(message="Invalid event"), 400
        kind = data["kind"]
        if kind in ("browser", "promise", "render"):
            fault(kind)
            return "", 204
        now = datetime.utcnow()
        visitor = visitor_id(g.username)
        increment = {kind: 1}
        if kind in TIMINGS:
            ms = data.get("ms")
            if type(ms) is not int or not 0 <= ms <= 120000:
                return jsonify(message="Invalid duration"), 400
            increment[kind + "Ms"] = ms
            if ms <= (5000 if kind == "home" else 2000):
                increment[kind + "Fast"] = 1
        if kind == "failure":
            reason = data.get("reason")
            video = data.get("video")
            if reason == "video" and isinstance(video, str) and re.fullmatch(r"[\w-]{11}", video):
                # A client report only schedules an independent provider check.
                db.discovery.update_one({"key": "yt:" + video, "matched": True,
                    "indexed_at": {"$exists": True}, "recheck": {"$exists": False}},
                    {"$set": {"recheck": now}})
            fault("player / " + (reason if reason in REASONS else "unknown"))
        if kind == "start":
            ms = data.get("firstMs")
            if type(ms) is int and 0 < ms <= 3600000:
                increment.update(firstMs=ms, samples=1)
            mood = data.get("mood")
            if isinstance(mood, str) and mood in POINTS:
                increment["moods."+mood] = 1
            language = data.get("language")
            vid = data.get("video")
            if language not in LANGUAGES and isinstance(vid, str) and re.fullmatch(r"[\w-]{11}", vid):
                song = db.discovery.find_one({"video_id": vid})
                language = next(iter((song or {}).get("languages") or []), None)
            if language in LANGUAGES:
                increment["languages."+language] = 1
            db.users.update_one({"username": g.username, "first_play": {"$exists": False},
                                 "created_at": {"$gte": now - timedelta(days=1)}}, {"$set": {"first_play": now}})
        daily.update_one({"_id": now.date().isoformat()+visitor}, {
            "$setOnInsert": {"at": now, "visitor": visitor}, "$inc": increment}, upsert=True)
        return "", 204

    @api.get("/admin/overview")
    @limiter.limit("30 per minute", key_func=lambda: g.username, exempt_when=lambda: request.method == "OPTIONS")
    def overview():
        if not is_admin(db, g.username):
            return jsonify(message="Admin access required"), 403
        today = datetime.utcnow().replace(hour=0, minute=0, second=0, microsecond=0)
        week = today - timedelta(days=6)
        prior = week - timedelta(days=7)
        active, before, totals = set(), set(), Counter()
        moods, languages, errors = Counter(), Counter(), Counter()
        trend = {(week+timedelta(days=i)).date().isoformat(): 0 for i in range(7)}
        for row in daily.find({"at": {"$gte": prior}}):
            if row["at"] < week:
                before.add(row["visitor"])
                continue
            active.add(row["visitor"])
            trend[row["at"].date().isoformat()] += 1
            for key in ("start", "failure", "skip", "firstMs", "samples"):
                totals[key] += row.get(key, 0)
            totals["stall"] += row.get("stall", 0)
            for name in TIMINGS:
                for suffix in ("", "Ms", "Fast"):
                    totals[name + suffix] += row.get(name + suffix, 0)
            moods.update(row.get("moods", {}))
            languages.update(row.get("languages", {}))
        for row in faults.find({"at": {"$gte": week}}):
            errors[row["kind"]] += row["count"]
        events = Counter()
        for row in db.event_daily.find({"at": {"$gte": week}}):
            events[row["name"]] += row["count"]
        new_accounts = {"created_at": {"$gte": week}}
        # Count each rated mix once even when several songs were rated together.
        ratings = {}
        for row in db.listening.find({"at": {"$gte": week}, "rating": {"$in": ["better","same","worse"]}, "track.mix_id": {"$exists": True}},
                                     {"track.mix_id": 1, "rating": 1}):
            ratings[row["track"]["mix_id"]] = row["rating"]
        samples = list(db.catalog_samples.find({"at": {"$gte": week}}).sort("at", 1))
        sizes = [s["size"] for s in samples if "size" in s]
        size = db.discovery.count_documents({"matched": True})
        budget = db.youtube_usage.find_one({"day": catalog._quota_day()}) or {}
        return jsonify(active=len(active), daily=trend, previous=len(before), returned=len(before & active),
            starts=totals["start"], failed=totals["failure"], skips=totals["skip"],
            firstSeconds=round(totals["firstMs"]/totals["samples"]/1000, 1) if totals["samples"] else None,
            samples=totals["samples"], moods=moods.most_common(6), languages=languages.most_common(6),
            errors=errors.most_common(12), ratings=Counter(ratings.values()), size=size,
            growth=size-sizes[0] if sizes else None, removed=sum(s.get("removed", 0) for s in samples),
            server=server_checks(db), events=events,
            inference=db.regional_progress.find_one({"_id": "mood_scan"}, {"_id": 0}),
            quality=db.regional_progress.find_one({"_id": "quality"}, {"_id": 0}),
            stalls=totals["stall"],
            timings={key: {"samples": totals[key], "fast": totals[key + "Fast"],
                           "seconds": round(totals[key + "Ms"] / totals[key] / 1000, 2) if totals[key] else None}
                     for key in TIMINGS},
            signups=db.users.count_documents(new_accounts),
            firstPlays=db.users.count_documents({**new_accounts, "first_play": {"$exists": True}}),
            searches=budget.get("count", 0), reads=budget.get("list_units", 0))

    return api
