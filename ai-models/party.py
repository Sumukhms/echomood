"""Shared rooms with optimistic updates and a 24-hour idle timeout."""
import json
import secrets
import time
from datetime import datetime, timedelta

from flask import Blueprint, g, jsonify, request
from pymongo.database import Database
from pymongo.errors import DuplicateKeyError


def party_pages(db):
    rooms = db["party_rooms"]
    if isinstance(db, Database):
        rooms.create_index("expires", expireAfterSeconds=0)
    api = Blueprint("party", __name__, url_prefix="/api/party")

    def error(message, status=400):
        return jsonify(success=False, error=message), status

    @api.post("/create")
    def create():
        for _ in range(5):
            code = "".join(secrets.choice("ABCDEFGHJKLMNPQRSTUVWXYZ23456789") for _ in range(6))
            try:
                rooms.insert_one(dict(_id=code, host=g.username, guests=[], current_track=None,
                    is_playing=False, current_time=0, queue=[], messages=[], last_updated=time.time(),
                    version=0, expires=datetime.utcnow()+timedelta(days=1)))
                return jsonify(success=True, code=code)
            except DuplicateKeyError:
                continue
        return error("Try again", 503)

    @api.post("/<action>")
    def update(action):
        data = request.get_json(silent=True)
        if not isinstance(data, dict) or not isinstance(data.get("code"), str):
            return error("Enter a room code")
        code = data["code"].strip().upper()
        user = g.username
        if len(json.dumps(data)) > 24000:
            return error("Request too large", 413)
        for _ in range(5):
            now = datetime.utcnow()
            room = rooms.find_one({"_id": code})
            if not room or room["expires"] <= now:
                return error("Room missing or expired", 404)
            host = room["host"] == user
            if not host and user not in room["guests"]:
                if action != "join":
                    return error("Join the room first", 403)
                if len(room["guests"]) >= 100:
                    return error("Room is full", 409)
                room["guests"].append(user)
            queue = room["queue"]
            if action == "sync":
                if host:
                    for field in ("current_track", "is_playing", "current_time"):
                        if field in data:
                            room[field] = data[field]
                else:
                    return response(room)
            elif action == "add":
                track = data.get("track")
                if not isinstance(track, dict) or not track.get("track_name") or len(queue) >= 100:
                    return error("Missing track or queue full")
                queue.append(dict(track, upvotes=0, voted_by=[]))
            elif action == "upvote":
                i = data.get("track_index")
                if type(i) is not int or not 0 <= i < len(queue):
                    return error("Invalid index")
                votes = queue[i]["voted_by"]
                if user in votes:
                    votes.remove(user)
                else:
                    votes.append(user)
                queue[i]["upvotes"] = len(votes)
                queue.sort(key=lambda t: -t["upvotes"])
            elif action == "chat":
                message = data.get("text")
                if not isinstance(message, str) or not 0 < len(message.strip()) <= 500:
                    return error("Enter 1 to 500 characters")
                room["messages"] = room["messages"][-49:] + [
                    dict(username=user, text=message.strip(), timestamp=int(time.time()*1000))]
            elif action != "join":
                return error("Unknown action", 404)
            version = room["version"]
            room.update(version=version+1, expires=now+timedelta(days=1), last_updated=time.time())
            if rooms.replace_one({"_id": code, "version": version}, room).matched_count:
                return response(room)
            if action == "upvote":
                return error("Queue changed. Please vote again.", 409)
        return error("Room busy. Please retry.", 409)

    def response(room):
        public = {k: v for k, v in room.items() if k not in ("_id", "version", "expires")}
        return jsonify(success=True, session=public, queue=room["queue"],
                       current_track=room["current_track"], messages=room["messages"])

    return api
