from gridfs import GridFS
import copy
import os
import time
import secrets
from threading import Lock
from urllib.parse import urlsplit
from pymongo import MongoClient
from pymongo.errors import DuplicateKeyError
from datetime import datetime, timedelta
import hashlib
from dotenv import load_dotenv
from werkzeug.security import generate_password_hash, check_password_hash
from bson import ObjectId

load_dotenv()


# The login check reads the account on every request; the database can be a
# continent away (~0.2 s per round trip), so keep it briefly in memory.
# Every write to a user record below clears that user's entry.
SESSION_CACHE_SECONDS = 60
SESSION_CACHE_SIZE = 1024
# "Keep me signed in" lasts this long after the last visit, and never beyond the maximum
STAY_SIGNED_IN = timedelta(days=30)
STAY_SIGNED_IN_MAX = timedelta(days=180)


MISFIT_VOTES = 3  # different people who must agree before a song leaves a mood for everyone


class MongoManager:
    def _session_store(self):
        # Created lazily: some tests build MongoManager without __init__
        if not hasattr(self, "_session_cache"):
            self._session_cache = {}
            self._session_cache_lock = Lock()
        return self._session_cache, self._session_cache_lock

    def invalidate_session(self, username):
        cache, lock = self._session_store()
        with lock:
            cache.pop(username, None)
    def __init__(self):
        self.mongo_uri = os.getenv("MONGO_URI", "mongodb://localhost:27017/")
        try:
            timeout = 15000 if os.getenv("MONGO_URI") else 2000
            self.client = MongoClient(self.mongo_uri, serverSelectionTimeoutMS=timeout)
            self.client.server_info()
            print("MongoDB Connected Successfully!")
        except Exception as e:
            if os.getenv("MONGO_URI"):
                raise RuntimeError("Configured MongoDB is unavailable") from e
            print(f"MongoDB Connection Failed: {e}")
            print("Falling back to LOCAL PERSISTENT database (Mongita). Data will be saved locally!")
            from mongita import MongitaClientDisk
            os.makedirs("echomood_db_data", exist_ok=True)
            self.client = MongitaClientDisk(host="./echomood_db_data")

        self.db = self.client["echomood_db"]
        self.users = self.db["users"]
        self.personal_tracks = self.db["personal_tracks"]
        self.global_library = self.db["global_library"]
        self.playlists = self.db["playlists"]
        self.favorites = self.db["favorites"]
        self.feedback = self.db["feedback"]
        self.registration_lock = Lock()
        self.vault = None
        if isinstance(self.client, MongoClient):
            self.vault = GridFS(self.db, collection="vault_audio")
            self.db["vault_audio.files"].create_index("metadata.user_id")
            self.users.create_index("username", unique=True)
            self.db["sessions"].create_index("username")
            self.db["sessions"].create_index("expires", expireAfterSeconds=0)
            self.favorites.create_index([("username", 1), ("added_at", -1)])
            self.playlists.create_index("user_id")
            self.feedback.create_index([("username", 1), ("action", 1), ("mood", 1)])
            self.feedback.create_index([("video_id", 1), ("mood", 1)], sparse=True)
            self.db["mood_history"].create_index([("username", 1), ("timestamp", -1)])

    # ── auth ──────────────────────────────────────────────────────────────────

    def register_user(self, username, password, recovery_hash, terms=None):
        password_hash = generate_password_hash(password)
        with self.registration_lock:
            if self.users.find_one({"username": username}):
                return False
            try:
                self.users.insert_one({
                    "username": username,
                    "password_hash": password_hash,
                    "recovery_hash": recovery_hash,
                    "created_at": datetime.utcnow(),
                    **({"terms": {"version": terms, "adult": True, "at": datetime.utcnow()}} if terms else {}),
                })
            except DuplicateKeyError:
                return False
        self.invalidate_session(username)
        return True

    def reset_password(self, username, new_password, recovery_hash):
        query = {"username": username, "recovery_hash": recovery_hash}
        if not self.users.find_one(query):
            return False
        result = self.users.update_one(query, {"$set": {
            "password_hash": generate_password_hash(new_password),
            "recovery_hash": None,
            "auth_version": secrets.token_hex(16),
        }})
        self.invalidate_session(username)  # old sessions must stop working at once
        self.db["sessions"].delete_many({"username": username})
        return result.modified_count == 1

    # Remembered sign-ins: only a hash of the key is stored, so a copy of the database can't sign in.
    def start_session(self, username, version):
        key, now = secrets.token_urlsafe(32), datetime.utcnow()
        self.db["sessions"].insert_one({"_id": hashlib.sha256(key.encode()).hexdigest(), "username": username,
                                        "version": version, "created": now, "expires": now + STAY_SIGNED_IN})
        return key

    def resume_session(self, key):
        """(username, version) for a valid key, whose time then starts again. None otherwise."""
        identifier, now = hashlib.sha256((key or "").encode()).hexdigest(), datetime.utcnow()
        session = self.db["sessions"].find_one({"_id": identifier})
        if not session:
            return None
        if session["expires"] <= now or self.get_auth_version(session["username"]) != session["version"]:
            self.db["sessions"].delete_one({"_id": identifier})
            return None
        expires = min(now + STAY_SIGNED_IN, session["created"] + STAY_SIGNED_IN_MAX)
        self.db["sessions"].update_one({"_id": identifier}, {"$set": {"expires": expires}})
        return session["username"], session["version"]

    def end_session(self, key):
        self.db["sessions"].delete_one({"_id": hashlib.sha256((key or "").encode()).hexdigest()})

    def end_all_sessions(self, username):
        version = secrets.token_hex(16)
        self.users.update_one({"username": username}, {"$set": {"auth_version": version}})
        self.db["sessions"].delete_many({"username": username})
        self.invalidate_session(username)
        return version

    def session_account(self, username):
        cache, lock = self._session_store()
        now = time.monotonic()
        with lock:
            hit = cache.get(username)
            if hit and hit[0] > now:
                return copy.deepcopy(hit[1])
        query = {"username": username}
        if isinstance(self.client, MongoClient):
            doc = self.users.find_one(query, {"auth_version": 1, "preferences": 1, "is_public": 1})
        else:
            doc = self.users.find_one(query)
        with lock:
            if len(cache) >= SESSION_CACHE_SIZE:
                cache.pop(next(iter(cache)), None)
            cache[username] = (now + SESSION_CACHE_SECONDS, copy.deepcopy(doc))
        return doc

    def get_auth_version(self, username):
        user = self.users.find_one({"username": username})
        return user.get("auth_version", "0") if user is not None else None

    def set_recovery_code(self, username, version, recovery_hash):
        user = self.users.find_one({"username": username})
        if not user or user.get("auth_version", "0") != version:
            return False
        query = {"username": username, "password_hash": user["password_hash"]}
        result = self.users.update_one(query, {"$set": {"recovery_hash": recovery_hash}})
        self.invalidate_session(username)
        return result.matched_count == 1

    def verify_user(self, username, password):
        username = (username or "").strip()
        password = password or ""
        if not username or not password:
            return None
        user = self.users.find_one({"username": username})
        if not user or not user.get("password_hash"):
            return None
        if not check_password_hash(user["password_hash"], password):
            return None
        user.pop("password_hash", None)
        user.pop("_id", None)
        return user

    # ── personal vault ────────────────────────────────────────────────────────

    def store_vault_audio(self, source, filename, metadata):
        # GridFS publishes the file document and its track metadata after the last chunk.
        self.vault.put(source, _id=filename, filename=filename, metadata=metadata)

    def open_vault_audio(self, username, filename):
        if self.vault is None:
            return None
        return self.vault.find_one({"_id": filename, "metadata.user_id": username})

    def vault_bytes(self, username=None):
        """Audio stored for one user, or for everyone."""
        match = {"metadata.user_id": username} if username else {}
        rows = list(self.db["vault_audio.files"].aggregate([
            {"$match": match}, {"$group": {"_id": None, "bytes": {"$sum": "$length"}}}]))
        return rows[0]["bytes"] if rows else 0

    def delete_vault_audio(self, username, filename):
        """Permanently remove one of this user's uploads. False when it isn't theirs."""
        path = f"/api/vault/stream/{filename}"
        found = False
        if self.vault is not None and self.db["vault_audio.files"].find_one(
                {"_id": filename, "metadata.user_id": username}, {"_id": 1}):
            self.vault.delete(filename)
            found = True
        for track in list(self.personal_tracks.find({"user_id": username})):  # uploads from before GridFS
            if "cover_url" not in track and urlsplit(track["file_url"]).path == path:
                self.personal_tracks.delete_one({"_id": track["_id"]})
                found = True
        if found:
            self.favorites.delete_many({"username": username, "track_data.file_url": path})
            self.playlists.update_many({"user_id": username}, {"$pull": {"tracks": {"file_url": path}}})
        return found

    def add_personal_track(self, user_id, track_name, artist_name, file_url,
                           mood_tags, is_external=False):
        self.personal_tracks.insert_one({
            "user_id": user_id,
            "track_name": track_name,
            "artist_name": artist_name,
            "file_url": file_url,
            "mood_tags": mood_tags,
            "is_external": is_external,
            "uploaded_at": datetime.utcnow(),
        })
        return True

    def owns_vault_file(self, user_id, filename):
        path = f"/api/vault/stream/{filename}"
        for track in self.personal_tracks.find({"user_id": user_id}):
            # Only uploaded tracks omit cover_url. Saved catalog URLs cannot grant access.
            if "cover_url" not in track and urlsplit(track["file_url"]).path == path:
                return True
        return False

    def get_user_tracks(self, user_id):
        tracks = self.personal_tracks.find({"user_id": user_id})
        results = [{key: value for key, value in track.items() if key != "_id"} for track in tracks]
        if self.vault is not None:
            files = self.db["vault_audio.files"].find({"metadata.user_id": user_id}, {"metadata": 1})
            results.extend(doc["metadata"] for doc in files)
        return results

    # ── global library ────────────────────────────────────────────────────────

    def seed_library(self, track_name, artist_name, preview_url, mood,
                     language, category, cover_url=""):
        track_data = {
            "track_name": track_name,
            "artist_name": artist_name,
            "preview_url": preview_url,
            "cover_url": cover_url,
            "mood": str(mood).strip().lower(),
            "language": str(language).strip(),
            "category": str(category).strip(),
            "is_external": False,
            "added_at": datetime.utcnow(),
        }
        query = {"track_name": track_name, "artist_name": artist_name}
        if not self.global_library.find_one(query):
            self.global_library.insert_one(track_data)
        return True

    def get_grouped_library(self):
        grouped = {}
        for track in self.global_library.find({}, {"_id": 0}):
            cat = track.get("category", "Uncategorized")
            grouped.setdefault(cat, []).append(track)
        return grouped

    def search_library(self, query):
        if not query or not query.strip():
            return []
        pattern = {"$regex": query.strip(), "$options": "i"}
        return list(
            self.global_library.find(
                {"$or": [
                    {"track_name": pattern},
                    {"artist_name": pattern},
                    {"mood": pattern},
                    {"category": pattern},
                ]},
                {"_id": 0},
            ).limit(15)
        )

    # ── favorites ─────────────────────────────────────────────────────────────

    def add_to_favorites(self, username, track_data):
        username = (username or "").strip()
        if not username:
            return False
            
        # Deduplicate
        track_url = track_data.get("file_url") or track_data.get("preview_url", "")
        if self.favorites.find_one({"username": username, "track_data.file_url": track_url}):
            return True
            
        # Ensure file_url is set for consistent lookups
        if "file_url" not in track_data:
            track_data["file_url"] = track_url
            
        self.favorites.insert_one({
            "username": username,
            "track_data": track_data,
            "added_at": datetime.utcnow()
        })
        return True

    def remove_from_favorites(self, username, file_url):
        username = (username or "").strip()
        if not username or not file_url:
            return False
            
        result = self.favorites.delete_one({"username": username, "track_data.file_url": file_url})
        return result.deleted_count > 0

    def get_user_favorites(self, username):
        username = (username or "").strip()
        if not username:
            return []
            
        # Return list of track_data
        docs = self.favorites.find({"username": username}).sort("added_at", -1)
        return [doc["track_data"] for doc in docs]

    # ── playlists ─────────────────────────────────────────────────────────────

    def create_playlist(self, user_id, name, cover_url=None):
        # FIX: was ObjectId().get_inc() which doesn't exist and crashes
        doc = {
            "user_id": user_id,
            "name": name,
            "tracks": [],
            "created_at": datetime.utcnow(),
        }
        if cover_url:
            doc["cover_url"] = cover_url
        result = self.playlists.insert_one(doc)
        return result.inserted_id

    def save_ai_playlist(self, user_id, name, tracks, cover_url=None):
        formatted_tracks = []
        for track_data in tracks:
            track_url = track_data.get("file_url") or track_data.get("preview_url", "")
            formatted_tracks.append({
                "track_name": track_data.get("track_name", "Unknown"),
                "artist_name": track_data.get("artist_name", "Unknown"),
                "file_url": track_url,
                "cover_url": track_data.get("cover_url", ""),
                "is_external": track_data.get("is_external", False),
                "mood_tags": track_data.get("mood_tags", []),
            })
            
        doc = {
            "user_id": user_id,
            "name": name,
            "tracks": formatted_tracks,
            "created_at": datetime.utcnow(),
        }
        if cover_url:
            doc["cover_url"] = cover_url
        result = self.playlists.insert_one(doc)
        return str(result.inserted_id)

    def _find_owned_playlist(self, owner):
        # Mongita find_one short-circuits on _id and skips the owner predicate.
        return next(iter(self.playlists.find(owner).limit(1)), None)

    def add_track_to_playlist(self, user_id, playlist_id, track_data):
        track_url = track_data.get("file_url") or track_data.get("preview_url", "")
        owner = {"_id": ObjectId(playlist_id), "user_id": user_id}
        playlist = self._find_owned_playlist(owner)
        if playlist is None:
            return False
        if any(track.get("file_url") == track_url for track in playlist.get("tracks", [])):
            return True
        result = self.playlists.update_one(
            owner,
            {"$push": {"tracks": {
                "track_name": track_data.get("track_name", "Unknown"),
                "artist_name": track_data.get("artist_name", "Unknown"),
                "file_url": track_url,
                "cover_url": track_data.get("cover_url", ""),
                "is_external": track_data.get("is_external", False),
                "mood_tags": track_data.get("mood_tags", []),
            }}},
        )
        return result.matched_count == 1

    def get_user_playlists(self, user_id):
        return [
            {**p, "_id": str(p["_id"])}
            for p in self.playlists.find({"user_id": user_id})
        ]

    def reorder_playlist(self, user_id, playlist_id, new_tracks):
        # We assume new_tracks is the perfectly formatted list of track dicts
        return self.playlists.update_one(
            {"_id": ObjectId(playlist_id), "user_id": user_id},
            {"$set": {"tracks": new_tracks}}
        )

    def delete_playlist(self, user_id, playlist_id):
        owner = {"_id": ObjectId(playlist_id), "user_id": user_id}
        if isinstance(self.client, MongoClient):
            return self.playlists.delete_one(owner)
        # The compound filter still selects at most one document because _id is unique.
        return self.playlists.delete_many(owner)

    def toggle_playlist_pin(self, user_id, playlist_id):
        owner = {"_id": ObjectId(playlist_id), "user_id": user_id}
        playlist = self._find_owned_playlist(owner)
        if playlist is None:
            return None
        new_status = not playlist.get("is_pinned", False)
        result = self.playlists.update_one(owner, {"$set": {"is_pinned": new_status}})
        return new_status if result.matched_count else None

    def remove_track_from_playlist(self, user_id, playlist_id, file_url):
        owner = {"_id": ObjectId(playlist_id), "user_id": user_id}
        if isinstance(self.client, MongoClient):
            result = self.playlists.update_one(owner, {"$pull": {"tracks": {"file_url": file_url}}})
            return result.matched_count == 1

        # Mongita supports replacing an array, but does not implement $pull.
        playlist = self._find_owned_playlist(owner)
        if playlist is None:
            return False
        tracks = [track for track in playlist.get("tracks", []) if track.get("file_url") != file_url]
        return self.playlists.update_one(owner, {"$set": {"tracks": tracks}}).matched_count == 1

    def update_playlist_name(self, user_id, playlist_id, name):
        return self.playlists.update_one(
            {"_id": ObjectId(playlist_id), "user_id": user_id},
            {"$set": {"name": name}}
        )

    def get_user_profile(self, username):
        user = self.users.find_one({"username": username})
        if user:
            prefs = user.get("preferences", {"languages": [], "vibes": []})
            return {"preferences": prefs, "is_public": user.get("is_public", False)}
        return {"preferences": {"languages": [], "vibes": []}, "is_public": False}

    def update_user_profile(self, username, preferences, is_public=None):
        update_doc = {"preferences": preferences}
        if is_public is not None:
            update_doc["is_public"] = is_public
            
        self.users.update_one(
            {"username": username},
            {"$set": update_doc}
        )
        self.invalidate_session(username)
        return True
        
    def get_public_users(self):
        users = self.users.find({"is_public": True})
        return [{"username": u["username"]} for u in users]

    def get_public_user_profile(self, username):
        user = self.users.find_one({"username": username, "is_public": True})
        if not user:
            return None
            
        # Get liked songs
        liked_songs = self.get_user_favorites(username)
        # Get playlists
        playlists = self.get_user_playlists(username)
        
        return {
            "username": user["username"],
            "preferences": user.get("preferences", {}),
            "liked_songs": liked_songs,
            "playlists": playlists
        }

    # ── feedback ─────────────────────────────────────────────────────────────

    def record_feedback(self, username, track_name, artist_name, mood, action):
        username = (username or "").strip()
        if not username:
            return False
            
        self.db["feedback"].insert_one({
            "username": username,
            "track_name": track_name,
            "artist_name": artist_name,
            "mood": str(mood).strip().lower() if mood else "calm",
            "action": action, # 'like' or 'skip'
            "timestamp": datetime.utcnow()
        })
        return True

    def get_user_skips(self, username, mood=None):
        criteria = {"username": username, "action": {"$in": ["skip", "misfit"]}}
        if mood:
            criteria["mood"] = str(mood).strip().lower()
        skips = self.db["feedback"].find(criteria)
        return [skip.get("track_name") for skip in skips if skip.get("track_name")]

    def mark_misfit(self, username, video_id, track_name, artist_name, mood, undo=False):
        """One listener says a song doesn't fit a mood. It leaves that mood for them at once, and for everyone
        when enough different people agree. Undoing takes the vote back. True when it has left for everyone."""
        vote = {"username": username, "action": "misfit", "video_id": video_id, "mood": mood}
        if undo:
            self.db["feedback"].delete_many(vote)
        else:
            self.db["feedback"].update_one(vote, {"$set": {
                "track_name": track_name, "artist_name": artist_name, "timestamp": datetime.utcnow()}}, upsert=True)
        voters = len(self.db["feedback"].distinct("username", {"video_id": video_id, "mood": mood, "action": "misfit"}))
        agreed = voters >= MISFIT_VOTES
        song = {"key": "yt:" + video_id}
        # lost_moods remembers a tag the song really had, so an undo never invents one
        if agreed:
            self.db["discovery"].update_one({**song, "mood_tags": mood}, {"$addToSet": {"lost_moods": mood}})
            self.db["discovery"].update_one(song, {"$addToSet": {"not_moods": mood}, "$pull": {"mood_tags": mood}})
        elif undo:
            self.db["discovery"].update_one({**song, "lost_moods": mood}, {"$addToSet": {"mood_tags": mood}})
            self.db["discovery"].update_one({**song, "not_moods": mood}, {"$pull": {"not_moods": mood, "lost_moods": mood}})
        return agreed

    def log_mood_history(self, username, mood, source):
        username = (username or "").strip()
        if not username:
            return False
        self.db["mood_history"].insert_one({
            "username": username,
            "mood": str(mood).strip().lower() if mood else "calm",
            "source": source,
            "timestamp": datetime.utcnow()
        })
        return True

    def correct_mood(self, username, mood):
        """Fix the latest reading (typed, spoken or camera) from the last half hour. Returns its source."""
        latest = next(iter(self.db["mood_history"].find({"username": username}).sort("timestamp", -1).limit(1)), None)
        if (not latest or latest.get("source") not in ("text", "voice", "face")
                or latest["timestamp"] < datetime.utcnow() - timedelta(minutes=30)):
            return None
        self.db["mood_history"].update_one({"_id": latest["_id"]}, {"$set": {"mood": mood}})
        return latest["source"]

    def get_mood_history(self, username, limit=50):
        username = (username or "").strip()
        if not username:
            return []
        history = self.db["mood_history"].find({"username": username}).sort("timestamp", -1).limit(limit)
        return [{
            "id": str(doc["_id"]),
            "note": doc.get("note", ""),
            "mood": doc.get("mood", "calm"),
            "source": doc.get("source", "unknown"),
            "timestamp": doc.get("timestamp").isoformat() if doc.get("timestamp") else None
        } for doc in history]

    def get_user_history(self, username):
        username = (username or "").strip()
        if not username:
            return []
        # Return all feedback items to calculate top tracks and listening time
        return list(self.db["feedback"].find({"username": username}))
