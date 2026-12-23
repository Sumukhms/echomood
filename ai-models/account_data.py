"""Download everything EchoMood holds about you, or delete it for good."""
from datetime import date, datetime

from bson import ObjectId
from flask import Blueprint, Response, g, jsonify, request

from operations import visitor_id

# Collection: the field holding the username. A new collection with personal data must be added here.
OWNED = {"favorites": "username", "feedback": "username", "mood_history": "username", "listening": "username",
         "monthly_listening": "username", "playlists": "user_id", "personal_tracks": "user_id",
         "shared_mixes": "owner", "mood_matches": "owner", "sessions": "username"}
EXPORTED = [name for name in OWNED if name != "sessions"]


def export(db, username):
    user = db["users"].find_one({"username": username}) or {}
    data = {"username": username, "exported_at": datetime.utcnow(),
            "account": {key: user[key] for key in ("created_at", "preferences", "is_public", "terms") if key in user}}
    for name in EXPORTED:
        data[name] = [{key: value for key, value in row.items() if key not in ("_id", "username", "user_id", "owner")}
                      for row in db[name].find({OWNED[name]: username})]
    data["uploads"] = [row["metadata"] for row in db["vault_audio.files"].find({"metadata.user_id": username})]
    return data


def erase(manager, username):
    """The account itself goes last, so a failure part-way can simply be run again and the
    name can't be registered by someone else while any of this person's data remains."""
    db = manager.db
    for row in list(db["vault_audio.files"].find({"metadata.user_id": username}, {"_id": 1})):
        manager.vault.delete(row["_id"])
    for name, field in OWNED.items():
        db[name].delete_many({field: username})
    db["usage_daily"].delete_many({"visitor": visitor_id(username)})
    rooms = db["party_rooms"]
    rooms.delete_many({"host": username})
    for room in list(rooms.find({"guests": username})):
        for song in room["queue"]:
            song["voted_by"] = [name for name in song["voted_by"] if name != username]
            song["upvotes"] = len(song["voted_by"])
        rooms.update_one({"_id": room["_id"]}, {"$inc": {"version": 1}, "$set": {
            "queue": room["queue"], "guests": [name for name in room["guests"] if name != username],
            "messages": [m for m in room["messages"] if m["username"] != username]}})
    user = db["users"].find_one({"username": username})
    if user:
        db["dashboard_admins"].delete_many({"_id": user["_id"]})
        db["users"].delete_one({"_id": user["_id"]})
    manager.invalidate_session(username)


def account_data(manager, limiter, forget):
    api = Blueprint("account_data", __name__, url_prefix="/api/account")
    per_user = dict(key_func=lambda: g.username, exempt_when=lambda: request.method == "OPTIONS")

    def readable(value):
        if isinstance(value, (datetime, date)):
            return value.isoformat()
        if isinstance(value, ObjectId):
            return str(value)
        raise TypeError(type(value).__name__)

    @api.get("/export")
    @limiter.limit("10 per hour", **per_user)
    def download():
        import json
        body = json.dumps(export(manager.db, g.username), default=readable, ensure_ascii=False, indent=2)
        return Response(body, mimetype="application/json",
                        headers={"Content-Disposition": "attachment; filename=echomood-data.json"})

    @api.post("/delete")
    @limiter.limit("10 per hour", **per_user)
    def delete():
        data = request.get_json(silent=True)
        password = data.get("password") if isinstance(data, dict) else None
        if not isinstance(password, str) or not manager.verify_user(g.username, password):
            return jsonify(success=False, message="Incorrect password."), 403
        erase(manager, g.username)
        forget(g.username)
        return jsonify(success=True)

    return api
