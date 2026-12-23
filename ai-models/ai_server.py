from regional_catalog import LANGUAGES, start_expansion
from mood_journey import POINTS, build_journey, journey_stages
import youtube_import
from party import party_pages
from listening import listening_pages
from music_pages import pages
from datetime import datetime, timedelta, timezone
import itertools
import mimetypes
from tempfile import TemporaryDirectory
from urllib.parse import urlsplit

from gridfs.errors import GridFSError
import pymongo
from pymongo import MongoClient
from pymongo.errors import PyMongoError
from werkzeug.utils import secure_filename
import os
from bson import ObjectId
import uuid
import json
from functools import lru_cache
from home_speed import SharedReads, compact, measure, transport
from threading import BoundedSemaphore, Lock
import time
import requests
import concurrent.futures
from flask import Flask, g, request, jsonify, send_from_directory, Response
from flask_cors import CORS
from werkzeug.middleware.proxy_fix import ProxyFix
from account_auth import configure_account_auth
from playback_catalog import PlaybackCatalog, QuotaExhausted
from database import MongoManager
from music_recommender import RegionalMusicRecommender
from voice_analyzer import VoiceEmotionAnalyzer
from operations import is_admin, operations, tally
from account_data import account_data
from guest import guest_pages
from support import MESSAGE as SUPPORT_MESSAGE

app = Flask(__name__)
app.wsgi_app = ProxyFix(
    app.wsgi_app, x_proto=1, x_host=1, x_for=int(os.getenv("AUTH_TRUSTED_PROXY_HOPS", "0")),
)
app.config["JSON_SORT_KEYS"] = False
CORS(app, expose_headers=["Server-Timing", "X-Echo-Feed"], max_age=600)
transport(app)

app.config["UPLOAD_FOLDER"] = "temp_uploads"
app.config["VAULT_FOLDER"] = "vault_audio"
os.makedirs(app.config["UPLOAD_FOLDER"], exist_ok=True)
os.makedirs(app.config["VAULT_FOLDER"], exist_ok=True)

print("Booting up AI Brain...")
recommender = RegionalMusicRecommender()
db_manager = MongoManager()
limiter = configure_account_auth(app, db_manager)
# Full-song playback: YouTube matches cached in MongoDB within the daily API budget
catalog = PlaybackCatalog(db_manager.db, lambda: os.getenv("YOUTUBE_API_KEY"))
if os.getenv("DISABLE_YOUTUBE_PREFILL") != "1":
    if catalog.discovery is not None:
        start_expansion(catalog)
    catalog.start_prefill()
voice_analyzer = VoiceEmotionAnalyzer(device_id=None)
@lru_cache(maxsize=1)
def get_face_analyzer():
    from facial_analyzer import FacialEmotionAnalyzer
    return FacialEmotionAnalyzer()


app.register_blueprint(operations(db_manager.db, catalog, limiter))
app.register_blueprint(pages(db_manager))
listening_api, personal_mix = listening_pages(db_manager, catalog, voice_analyzer)
app.register_blueprint(listening_api)
app.register_blueprint(guest_pages(db_manager.db, catalog, limiter))
app.register_blueprint(account_data(db_manager, limiter, lambda username: forget_home(username)))
print("AI Brain fully online.")


# ── upload limits ─────────────────────────────────────────────────────────────
MB = 1024 * 1024
MAX_PHOTO_BYTES = 5 * MB
MAX_PHOTO_PIXELS = 20_000_000
MAX_VOICE_BYTES = 5 * MB
MAX_VAULT_FILE_BYTES = 50 * MB
# The free Atlas plan holds 512 MB for everything, so uploads must leave room for the app itself.
VAULT_USER_BYTES = int(os.getenv("VAULT_USER_LIMIT_MB", "100")) * MB
VAULT_TOTAL_BYTES = int(os.getenv("VAULT_TOTAL_LIMIT_MB", "300")) * MB
VAULT_LOCK = Lock()  # one process: keeps "check the space, then store" together
# Photo, voice and song analysis are heavy; a few at a time keeps the server answering others.
ANALYSIS_SLOTS = BoundedSemaphore(2)


def per_user(rule):
    return limiter.limit(rule, key_func=lambda: g.username, exempt_when=lambda: request.method == "OPTIONS")


def analyse(work, *args):
    """Run heavy work in a free slot. Raises Busy when none frees up in time."""
    if not ANALYSIS_SLOTS.acquire(timeout=15):
        raise Busy
    try:
        return work(*args)
    finally:
        ANALYSIS_SLOTS.release()


class Busy(Exception):
    pass


@app.errorhandler(Busy)
def server_busy(_error):
    message = "EchoMood is busy right now. Try again in a minute."
    return jsonify(success=False, message=message, error=message), 503


@app.errorhandler(413)
def upload_too_large(_error):
    return jsonify(success=False, message="That file is too large.", error="That file is too large."), 413


def offer_support():
    """A helpline instead of songs. Nothing is saved or counted."""
    return jsonify(status="success", detected_mood=None, support=True, message=SUPPORT_MESSAGE, tracks=[])


def undetected(message, source):
    """No guess is shown, played or saved to the Journal when a mood can't be read."""
    tally(db_manager.db, f"read.{source}.unclear")
    return jsonify(status="success", detected_mood=None, undetected=True, message=message, tracks=[])


def _parse_languages(form):
    """Parse languages from multipart form data — handles all encoding variants."""
    user_languages = form.getlist("languages")
    if len(user_languages) == 1:
        candidate = user_languages[0].strip()
        if candidate.startswith("["):
            try:
                parsed = json.loads(candidate)
                if isinstance(parsed, list):
                    user_languages = [str(l).strip() for l in parsed if str(l).strip()]
            except json.JSONDecodeError:
                user_languages = [l.strip() for l in candidate.split(",") if l.strip()]
        else:
            user_languages = [l.strip() for l in candidate.split(",") if l.strip()]
    elif len(user_languages) > 1:
        user_languages = [l.strip() for l in user_languages if l and l.strip()]
    return user_languages if user_languages else ["Hindi"]


# ── health ────────────────────────────────────────────────────────────────────

@app.route("/api/health", methods=["GET"])
def health_check():
    """Checks the database too, at most every 30 seconds however often this is called."""
    with HEALTH_LOCK:
        if time.monotonic() >= HEALTH["until"]:
            HEALTH.update(ok=database_answers(), until=time.monotonic() + 30)
        ok = HEALTH["ok"]
    if not ok:
        return jsonify(status="error", message="The database is not answering."), 503
    return jsonify({"status": "success", "message": "The VIP Lounge is open."})


HEALTH = {"ok": True, "until": 0}
HEALTH_LOCK = Lock()


def database_answers():
    if not isinstance(db_manager.client, MongoClient):
        return True  # local development database
    try:
        with pymongo.timeout(5):
            db_manager.client.admin.command("ping")
        return True
    except PyMongoError:
        return False


# ── auth ──────────────────────────────────────────────────────────────────────

@app.route("/")
def index():
    return "<h1>EchoMood API is Running Successfully!</h1><p>The backend is fully online.</p>"

# ── Proxy ───────────────────────────────────────────────────────────────────

PREVIEW_HOSTS = {
    "audio-ssl.itunes.apple.com",
    "audio.itunes.apple.com",
    "audio-ssl.mzstatic.com",
}


@app.get("/api/proxy/audio")
def proxy_audio():
    url = request.args.get("url", "")
    try:
        target = urlsplit(url)
    except ValueError:
        return jsonify(message="Invalid preview URL"), 400
    if target.scheme != "https" or target.netloc.lower() not in PREVIEW_HOSTS:
        return jsonify(message="Unsupported preview host"), 403

    headers = {"Accept-Encoding": "identity"}
    if request.headers.get("Range"):
        headers["Range"] = request.headers["Range"]
    try:
        upstream = requests.get(url, stream=True, headers=headers, timeout=(4, 15), allow_redirects=False)
    except requests.RequestException:
        return jsonify(message="Preview unavailable"), 502

    mime = upstream.headers.get("Content-Type", "").split(";")[0].lower()
    if upstream.status_code not in (200, 206) or not mime.startswith("audio/"):
        upstream.close()
        return jsonify(message="Preview unavailable"), 416 if upstream.status_code == 416 else 502

    response = Response(upstream.iter_content(65536), status=upstream.status_code, mimetype=mime)
    response.call_on_close(upstream.close)
    response.headers["X-Content-Type-Options"] = "nosniff"
    for name in ("Content-Range", "Accept-Ranges", "Content-Length"):
        if name == "Content-Length" and upstream.headers.get("Content-Encoding"):
            continue
        if name in upstream.headers:
            response.headers[name] = upstream.headers[name]
    return response


# ── profile ───────────────────────────────────────────────────────────────────

@app.route("/api/profile", methods=["GET"])
def get_profile():
    username = g.username
    preferences = g.account.get("preferences") or {"languages": [], "vibes": []}
    result = dict(success=True, preferences=preferences, is_public=g.account.get("is_public", False),
                  admin=measure("admin", is_admin, db_manager.db, username, g.account, cached=True))
    if request.args.get("home") == "1" and preferences.get("languages"):
        try:
            feed = get_library_home(bootstrap=True)
            if isinstance(feed, Response):
                result["feed"] = feed.get_json()
        except PyMongoError:
            app.logger.warning("Home preview unavailable")
    return jsonify(result)

@app.route("/api/profile", methods=["POST"])
def update_profile():
    payload = request.get_json(silent=True) or {}
    username = g.username
    preferences = payload.get("preferences", {"languages": []})
    is_public = payload.get("is_public", None)
    db_manager.update_user_profile(username, preferences, is_public)
    forget_home(username)
    return jsonify({"success": True})


def forget_home(username):
    """Drop this user's cached home page."""
    with HOME_LOCK:
        HOME_CACHE.pop(username, None)
        SAVED_AT[username] = time.perf_counter()
        if len(SAVED_AT) > 256:
            SAVED_AT.pop(next(iter(SAVED_AT)))


# ── community ─────────────────────────────────────────────────────────────────

@app.route("/api/community/users", methods=["GET"])
def get_community_users():
    users = db_manager.get_public_users()
    return jsonify({"success": True, "users": users})

@app.route("/api/community/user/<username>", methods=["GET"])
def get_community_user_profile(username):
    profile = db_manager.get_public_user_profile(username)
    if not profile:
        return jsonify({"success": False, "message": "User not found or not public"}), 404
    return jsonify({"success": True, "profile": profile})

@app.route("/api/community/blend", methods=["GET"])
def blend_profiles():
    username1 = g.username
    username2 = request.args.get("user2")
    if not username2:
        return jsonify({"success": False, "message": "Choose a user to blend with"}), 400

    profile1 = db_manager.get_user_profile(username1) or {}
    profile2 = db_manager.get_public_user_profile(username2)
    if profile2 is None:
        return jsonify({"success": False, "message": "User not found or not public"}), 404
    
    prefs1 = profile1.get("preferences", {})
    prefs2 = profile2.get("preferences", {})
    
    # Merge languages
    langs1 = prefs1.get("languages", ["English"])
    langs2 = prefs2.get("languages", ["English"])
    combined_langs = list(dict.fromkeys(langs1 + langs2))
    
    # Only the signed-in listener has granted access to their mood history.
    history = db_manager.get_mood_history(username1, limit=1)
    mood1 = (history[0].get("mood") or "happy") if history else "happy"
    mood2 = "happy"
    
    # Simple blend logic: just use mood1 for the first half, mood2 for second half, 
    # but we can just ask the recommender for both. Wait, recommender takes a single string.
    # We will fetch 10 songs for mood1 and 10 songs for mood2!
    
    songs1 = recommender.get_recommendations(mood1, languages=combined_langs, limit=10)
    songs2 = recommender.get_recommendations(mood2, languages=combined_langs, limit=10)
    
    # Interleave them for a blended feel
    blended_tracks = []
    for i in range(max(len(songs1), len(songs2))):
        if i < len(songs1):
            blended_tracks.append(songs1[i])
        if i < len(songs2):
            blended_tracks.append(songs2[i])
            
    # Dedup by track_name
    seen = set()
    final_blend = []
    for t in blended_tracks:
        if t["track_name"] not in seen:
            seen.add(t["track_name"])
            final_blend.append(t)
            
    return jsonify({
        "success": True, 
        "blend_name": f"{username1} x {username2} Blend",
        "description": f"A magical blend of {mood1} and {mood2} vibes across {', '.join(combined_langs)}.",
        "tracks": final_blend
    })

# ── semantic voice & text analysis ───────────────────────────────────────────────────────────────

def generate_ai_explanation(mood):
    explanations = {
        "happy": "I detected a lot of positive energy! I've curated some upbeat and vibrant tracks to keep your spirits high.",
        "sad": "I sense a heavier frequency. I've queued up some emotional and reflective tracks to help you process and find comfort.",
        "angry": "I'm picking up on some intense energy. Here are some heavy, powerful tracks to help you release that tension.",
        "calm": "Your frequency feels very balanced and peaceful. I've selected some lo-fi and acoustic sounds to maintain your zen.",
        "energetic": "You've got amazing momentum! Here are some high-BPM hits to keep that adrenaline pumping.",
        "romantic": "I detect a warm, affectionate vibe. I've curated some smooth, soulful melodies for you.",
        "nostalgic": "I sense you're feeling reflective. I've pulled some classic hits and acoustic covers to match that nostalgic aura.",
        "focused": "I see you're locked in. I've prepared a mix of instrumental and ambient tracks to keep you in the zone.",
        "party": "The vibe is electric! I've loaded up the global top hits to get the party started.",
        "sleepy": "Your energy is winding down. I've queued some ambient and gentle tracks to help you drift off."
    }
    return explanations.get(mood.lower(), f"I've curated these tracks to perfectly match your {mood} frequency.")

@app.route("/api/analyze/voice", methods=["POST"])
@per_user("30 per hour")
def analyze_voice():
    request.max_content_length = MAX_VOICE_BYTES
    if "audio" not in request.files:
        return jsonify({"error": "No audio file found"}), 400

    audio_file = request.files["audio"]
    user_languages = _parse_languages(request.form)

    file_path = os.path.join(app.config["UPLOAD_FOLDER"], f"{uuid.uuid4().hex}.webm")
    audio_file.save(file_path)
    print("Audio saved securely.")

    try:
        detected_mood = analyse(voice_analyzer.analyze_file, file_path, request.form.get("speech", "English"))
    finally:
        if os.path.exists(file_path):
            os.remove(file_path)

    username = g.username

    if detected_mood == "support":
        return offer_support()
    if detected_mood is None:
        return undetected("We couldn't tell how you feel from that. Pick a mood below, or try again.", "voice")
    if detected_mood != "blocked":
        tally(db_manager.db, "read.voice.ok")
        db_manager.log_mood_history(username, detected_mood, "voice")

    if detected_mood == "blocked":
        return jsonify({"status": "success", "detected_mood": "CONTENT BLOCKED", "tracks": []})

    skipped_tracks = db_manager.get_user_skips(username, detected_mood)
    songs = recommender.get_recommendations(detected_mood, languages=user_languages, limit=6, skipped_tracks=skipped_tracks)
    explanation = generate_ai_explanation(detected_mood)
    return jsonify({"status": "success", "detected_mood": detected_mood, "explanation": explanation, "tracks": catalog.prepare(songs)})


@app.route("/api/analyze/text", methods=["POST"])
def analyze_text():
    payload = request.get_json(silent=True) or {}
    text = (payload.get("text") or "").strip()
    user_languages = payload.get("languages", ["Hindi"])

    if not text:
        return jsonify({"error": "No text provided"}), 400
    if not isinstance(user_languages, list):
        user_languages = ["Hindi"]
    user_languages = [str(l).strip() for l in user_languages if str(l).strip()] or ["Hindi"]

    username = g.username

    detected_mood = voice_analyzer.analyze_text(text)
    if detected_mood == "support":
        return offer_support()
    if detected_mood is None:
        return undetected("We couldn't tell the mood from that. Pick one below, or say it another way.", "text")
    if username and detected_mood != "blocked":
        db_manager.log_mood_history(username, detected_mood, "text")

    if detected_mood == "blocked":
        return jsonify({"status": "success", "detected_mood": "CONTENT BLOCKED", "tracks": []})

    skipped_tracks = db_manager.get_user_skips(username, detected_mood)
    songs = recommender.get_recommendations(detected_mood, languages=user_languages, limit=6, skipped_tracks=skipped_tracks)
    explanation = generate_ai_explanation(detected_mood)
    return jsonify({"status": "success", "detected_mood": detected_mood, "explanation": explanation, "tracks": catalog.prepare(songs)})


def read_photo(data):
    """Decoded photo, or None when it isn't a readable picture of a sensible size."""
    import io
    import cv2
    import numpy as np
    from PIL import Image
    try:
        with Image.open(io.BytesIO(data)) as image:  # reads only the header
            if image.width * image.height > MAX_PHOTO_PIXELS:
                return None
    except Exception:
        return None
    return cv2.imdecode(np.frombuffer(data, np.uint8), cv2.IMREAD_COLOR)


@app.route("/api/analyze/face", methods=["POST"])
@per_user("30 per hour")
def analyze_face():
    request.max_content_length = MAX_PHOTO_BYTES
    if "image" not in request.files:
        return jsonify({"error": "No image file found"}), 400

    image_file = request.files["image"]
    user_languages = _parse_languages(request.form)

    frame = read_photo(image_file.read())
    if frame is None:
        return jsonify({"error": "Invalid image data — could not decode frame"}), 400

    username = g.username

    result = analyse(lambda: get_face_analyzer().analyze_frame(frame))
    if not result.get("success"):
        return undetected("We couldn't read your expression. Pick a mood below, or try again in better light.", "face")
    tally(db_manager.db, "read.face.ok")
    detected_mood = result["mood"]

    db_manager.log_mood_history(username, detected_mood, "face")

    skipped_tracks = db_manager.get_user_skips(username, detected_mood)
    songs = recommender.get_recommendations(detected_mood, languages=user_languages, limit=6, skipped_tracks=skipped_tracks)
    explanation = generate_ai_explanation(detected_mood)
    return jsonify({"status": "success", "detected_mood": detected_mood, "explanation": explanation, "tracks": catalog.prepare(songs)})

# ── feedback ──────────────────────────────────────────────────────────────────

@app.route("/api/feedback", methods=["POST"])
def record_feedback():
    payload = request.get_json(silent=True) or {}
    username = g.username
    track_name = payload.get("track_name")
    artist_name = payload.get("artist_name")
    mood = payload.get("mood")
    action = payload.get("action")

    if not track_name or not action:
        return jsonify({"success": False, "error": "Missing fields"}), 400

    db_manager.record_feedback(username, track_name, artist_name, mood, action)
    return jsonify({"success": True})


@app.route("/api/mood/correct", methods=["POST"])
def correct_mood():
    """One tap when EchoMood read the mood wrong: the Journal keeps the right one."""
    payload = request.get_json(silent=True)
    mood = payload.get("mood") if isinstance(payload, dict) else None
    if mood not in POINTS:
        return jsonify(success=False, message="Pick a mood."), 400
    source = db_manager.correct_mood(g.username, mood)
    if source:
        tally(db_manager.db, f"read.{source}.corrected")
    return jsonify(success=True, corrected=bool(source))


@app.route("/api/mood/history", methods=["GET"])
def get_mood_history_route():
    username = g.username
    history = db_manager.get_mood_history(username)
    return jsonify({"success": True, "history": history})


# ── vault ─────────────────────────────────────────────────────────────────────

def vault_space_error(username, size):
    """Why this upload doesn't fit, or None when it does."""
    if db_manager.vault_bytes(username) + size > VAULT_USER_BYTES:
        return f"That goes over your {VAULT_USER_BYTES // MB} MB of upload space. Delete a song to make room."
    if db_manager.vault_bytes() + size > VAULT_TOTAL_BYTES:
        return "EchoMood's upload space is full right now, so new songs can't be added."
    return None


@app.route("/api/vault/upload", methods=["POST"])
@per_user("20 per hour")
def upload_to_vault():
    if db_manager.vault is None:
        return jsonify(error="Vault uploads require a MongoDB connection."), 503
    request.max_content_length = MAX_VAULT_FILE_BYTES
    if "audio" not in request.files:
        return jsonify({"error": "No audio file provided"}), 400

    audio_file = request.files["audio"]
    track_name = (request.form.get("track_name") or "Unknown Track").strip()
    artist_name = (request.form.get("artist_name") or "Unknown Artist").strip()
    moods = (request.form.get("moods") or "calm").strip()
    username = g.username


    ext = secure_filename(audio_file.filename or "").rpartition(".")[2].lower()
    if ext not in {"mp3", "wav", "m4a", "aac", "ogg", "flac", "opus", "webm"}:
        return jsonify(error="Unsupported audio format."), 415
    unique_filename = f"{uuid.uuid4().hex}.{ext}"
    file_url = f"/api/vault/stream/{unique_filename}"
    mood_list = [m.strip().lower() for m in moods.split(",") if m.strip()]
    with TemporaryDirectory(dir=app.config["UPLOAD_FOLDER"]) as folder:
        filepath = os.path.join(folder, unique_filename)
        audio_file.save(filepath)
        size = os.path.getsize(filepath)
        problem = vault_space_error(username, size)
        if problem:
            return jsonify(error=problem), 409
        import audio_tagger
        detected_tags = analyse(audio_tagger.analyze_audio_mood, filepath)
        if detected_tags is None:
            return jsonify(error="Choose a readable, nonempty audio file."), 415
        metadata = {
            "user_id": username,
            "track_name": track_name,
            "artist_name": artist_name,
            "file_url": file_url,
            "mood_tags": sorted(set(mood_list + detected_tags)),
            "is_external": False,
            "uploaded_at": datetime.now(timezone.utc),
        }
        try:
            with VAULT_LOCK, open(filepath, "rb") as source:
                problem = vault_space_error(username, size)  # another upload may have finished meanwhile
                if problem:
                    return jsonify(error=problem), 409
                db_manager.store_vault_audio(source, unique_filename, metadata)
        except (GridFSError, PyMongoError):
            return jsonify(error="Vault storage unavailable. Please retry."), 503

    return jsonify({
        "success": True, 
        "message": "Track secured in Vault!", 
        "url": file_url,
        "detected_moods": detected_tags
    })


@app.route("/api/vault/stream/<filename>")
def stream_vault_audio(filename):
    audio = db_manager.open_vault_audio(g.username, filename)
    if audio is not None:
        mime = mimetypes.guess_type(filename)[0] or "application/octet-stream"
        response = Response(iter(lambda: audio.read(65536), b""), mimetype=mime)
        response.content_length = audio.length
        response.headers.set("Content-Disposition", "attachment", filename=filename)
        response.call_on_close(audio.close)
        return response
    if not db_manager.owns_vault_file(g.username, filename):
        return jsonify(error="Track not found"), 404
    return send_from_directory(app.config["VAULT_FOLDER"], filename, as_attachment=True)


@app.route("/api/vault/tracks", methods=["GET"])
def get_vault_tracks():
    username = g.username
    tracks = db_manager.get_user_tracks(username)
    used = db_manager.vault_bytes(username) if db_manager.vault is not None else 0
    return jsonify({"success": True, "tracks": tracks, "used_bytes": used, "limit_bytes": VAULT_USER_BYTES})


@app.route("/api/vault/tracks/<filename>", methods=["DELETE"])
def delete_vault_track(filename):
    try:
        deleted = db_manager.delete_vault_audio(g.username, filename)
    except (GridFSError, PyMongoError):
        return jsonify(error="Couldn't delete the song. Please retry."), 503
    if not deleted:
        return jsonify(error="Track not found"), 404
    # Uploads from before GridFS live on disk; ownership was checked above
    old_file = os.path.join(app.config["VAULT_FOLDER"], secure_filename(filename))
    if os.path.isfile(old_file):
        os.remove(old_file)
    return jsonify(success=True)


# ── global library ────────────────────────────────────────────────────────────

HOME_CACHE = {}
SAVED_AT = {}
PUBLIC_READS = SharedReads(256)
POOLS = SharedReads(40)

import random
from threading import Thread

POOL_FIELDS = {key: 1 for key in ("track_name", "artist_name", "file_url", "cover_url",
                              "video_id", "languages", "mood_tags")}
POOL_FIELDS["_id"] = 0

def load_pool(language):
    match = {"languages": language, "matched": True}
    pivot = "yt:" + random.choice("0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz")
    try:
        rows = list(catalog.discovery.find({**match, "key": {"$gte": pivot}}, POOL_FIELDS)
                    .sort("key", 1).limit(120).batch_size(120))
        if len(rows) < 60:
            rows.extend(catalog.discovery.find({**match, "key": {"$lt": pivot}}, POOL_FIELDS)
                        .sort("key", 1).limit(120-len(rows)).batch_size(120))
        return rows
    except PyMongoError:
        return []

def preview_tracks(language):
    return PUBLIC_READS.read(("preview", language),
        lambda: catalog.browse("", "", size=16, language=language, suggest=True)[0], 600)


def warm_catalog():
    # One background reader, public catalog only. Never prime personalized feeds.
    common = ("English", "Hindi", "Kannada", "Tamil", "Telugu", "Malayalam", "Punjabi", "Bengali", "Marathi")
    for language in common:
        try:
            preview_tracks(language)
        except PyMongoError:
            continue
    for language in common:
        POOLS.read(language, lambda: load_pool(language), 900)


if catalog.discovery is not None and os.getenv("DISABLE_YOUTUBE_PREFILL") != "1":
    Thread(target=warm_catalog, daemon=True).start()

HOME_LOCK = Lock()
INDEX_WORKER = concurrent.futures.ThreadPoolExecutor(max_workers=1)
INDEX_SLOTS = BoundedSemaphore(3)


def index_home(library):
    try:
        catalog.remember_home(library)
    except PyMongoError:
        app.logger.warning("Could not index home songs for discovery")
    finally:
        INDEX_SLOTS.release()


def home_slot(username):
    # Each slot doubles as a generation token. Profile saves and eviction detach
    # the old slot so pending requests cannot write into the next generation.
    with HOME_LOCK:
        if username not in HOME_CACHE:
            if len(HOME_CACHE) >= 128:
                HOME_CACHE.pop(next(iter(HOME_CACHE)))
            HOME_CACHE[username] = {}
        return HOME_CACHE[username]


def feed_response(username, slot, library, status, ttl=0):
    now = time.monotonic()
    with HOME_LOCK:
        prepared = slot.get("prepared") if status == "cached" and now < slot.get("ready_until", 0) else None
    refresh = prepared is None
    if refresh:
        prepared = measure("playback", catalog.prepare_library, library)
    with HOME_LOCK:
        if HOME_CACHE.get(username) is not slot:
            return jsonify(message="Feed changed. Please reload.", retry=True), 409
        if ttl and any(prepared.values()):
            slot.update(library=library, expires=time.monotonic() + ttl)
        if refresh and slot.get("library") is library:
            slot.update(prepared=prepared, ready_until=now + 90)
    payload = compact(prepared) if request.args.get("compact") == "1" else {"library": prepared}
    response = jsonify(success=True, partial=status == "preview", **payload)
    response.headers["X-Echo-Feed"] = status
    return response

def get_language_hits_query(lang):
    lang_lower = lang.lower()
    if lang_lower == "english":
        return "Global Top Hits", "top pop hits"
    elif lang_lower == "hindi":
        return "Bollywood Top 50", "bollywood top romantic"
    else:
        return f"{lang} Top Hits", f"{lang} top hits pop"

def get_category_query(lang, vibe):
    lang_lower = lang.lower()
    vibe_lower = vibe.lower()
    
    if vibe_lower == "bollywood":
        if lang_lower == "hindi":
            return "Bollywood Hits", "bollywood hits"
        elif lang_lower in ["english", "global"]:
            return "Bollywood Top Hits", "bollywood top hits"
        else:
            return f"{lang} Cinema Hits", f"{lang} movie songs soundtrack"
    elif vibe_lower == "lo-fi":
        if lang_lower == "hindi":
            return "Hindi Lo-Fi", "bollywood lofi chill beats"
        return f"{lang} Lo-Fi", f"{lang} lofi beats chill"
    elif vibe_lower == "edm":
        if lang_lower == "hindi":
            return "Hindi EDM", "bollywood remix dj party"
        return f"{lang} EDM", f"{lang} edm electronic dance"
    elif vibe_lower == "acoustic":
        if lang_lower == "hindi":
            return "Hindi Acoustic", "bollywood unplugged acoustic"
        return f"{lang} Acoustic", f"{lang} acoustic cover unplugged"
    elif vibe_lower == "classical":
        if lang_lower == "hindi":
            return "Indian Classical", "indian classical instrumental sitar"
        return f"{lang} Classical", f"{lang} classical instrumental"
    elif vibe_lower == "hip-hop":
        if lang_lower == "hindi":
            return "Desi Hip-Hop", "desi hip hop rap punjabi"
        return f"{lang} Hip-Hop", f"{lang} hip hop rap"
    elif vibe_lower == "indie":
        if lang_lower == "hindi":
            return "Hindi Indie", "hindi indie pop folk"
        return f"{lang} Indie", f"{lang} indie pop folk"
    elif vibe_lower == "devotional":
        if lang_lower == "hindi":
            return "Morning Devotionals", "hindi bhajan aarti devotional"
        return f"{lang} Spiritual", f"{lang} spiritual worship"
    elif vibe_lower == "romantic":
        if lang_lower == "hindi":
            return "Hindi Romance", "bollywood romantic love hits"
        return f"{lang} Romance", f"{lang} romantic love hits"
    elif vibe_lower == "sad":
        if lang_lower == "hindi":
            return "Heartbreak Hits (Hindi)", "bollywood sad emotional heartbreak"
        return f"{lang} Heartbreak", f"{lang} sad emotional heartbreak"
    elif vibe_lower == "energetic":
        if lang_lower == "hindi":
            return "Desi Workout", "bollywood workout energetic gym"
        return f"{lang} Workout", f"{lang} workout energetic gym"
    elif vibe_lower == "old classics":
        if lang_lower == "hindi":
            return "Golden Era Bollywood", "bollywood old hits kishore lata"
        return f"{lang} Classics", f"{lang} old classic hits"
    elif vibe_lower == "party":
        if lang_lower == "hindi":
            return "Desi Party Anthems", "bollywood dance party hits"
        return f"{lang} Party", f"{lang} dance party hits"
    elif vibe_lower == "focus":
        if lang_lower == "hindi":
            return "Indian Study Focus", "indian classical instrumental focus"
        return f"{lang} Focus", f"{lang} study focus instrumental"
    else:
        return f"{lang} {vibe}", f"{lang} {vibe}"

def fetch_itunes_category(query, limit=20, country="US", *, home=False):
    tracks = []
    for attempt in range(1 if home else 3):
        try:
            url = f"https://itunes.apple.com/search?term={requests.utils.quote(query)}&limit={limit}&media=music&country={country}"
            response = requests.get(url, timeout=2 if home else 5)
            response.raise_for_status()
            data = response.json()
            for track in data.get("results", []):
                track_name = track.get("trackName")
                artist_name = track.get("artistName", "Unknown")
                preview_url = track.get("previewUrl")
                cover_url = track.get("artworkUrl100", "")
                if cover_url:
                    cover_url = cover_url.replace("100x100bb", "600x600bb")
                if preview_url and track_name:
                    tracks.append({
                        "track_name": track_name,
                        "artist_name": artist_name,
                        "preview_url": preview_url,
                        "file_url": preview_url,
                        "cover_url": cover_url,
                        "is_external": False,
                        "source": "iTunes"
                    })
            break # Success, exit retry loop
        except Exception as e:
            print(f"Attempt {attempt+1} - Error fetching {query} from iTunes: {e}")
            if not home:
                time.sleep(1)
    return tracks

@app.route("/api/library/home", methods=["GET"])
def get_library_home(bootstrap=False):
    username = g.username
    slot = home_slot(username)
    preferences = g.account.get("preferences") or {}
    languages = list(preferences.get("languages") or [])
    vibes = list(preferences.get("vibes") or [])
    signature = (tuple(languages), tuple(vibes))
    with HOME_LOCK:
        if HOME_CACHE.get(username) is not slot or SAVED_AT.get(username, 0) > g.started:
            return jsonify(message="Feed changed. Please reload.", retry=True), 409
        # Profile updates can arrive through a different worker.
        if slot.get("preferences", signature) != signature:
            slot = HOME_CACHE[username] = {}
        slot["preferences"] = signature
        cached = slot.get("library") if time.monotonic() < slot.get("expires", 0) else None
    if cached:
        return feed_response(username, slot, cached, "cached")

    if (bootstrap or request.args.get("preview") == "1") and catalog.discovery is not None:
        language = next((lang for lang in languages if lang in LANGUAGES), "")
        tracks = measure("preview", preview_tracks, language)
        if tracks:
            name = f"{language} picks" if language else "Catalog picks"
            return feed_response(username, slot, {name: tracks}, "preview")
    if bootstrap:
        return None

    if not languages:
        languages = ["English", "Hindi"]
    else:
        # Ensure we have defaults, but boost regional languages to the front
        for fallback in ["English", "Hindi"]:
            if fallback not in languages:
                languages.append(fallback)
        
        # Sort so English and Hindi are at the end, making regional languages priority #1
        regional = [l for l in languages if l not in ["English", "Hindi"]]
        global_langs = [l for l in languages if l in ["English", "Hindi"]]
        languages = regional + global_langs
    
    # If the user has selected vibes, prioritize them.
    # To keep layouts rich, if they have selected fewer than 5 vibes, top it up with a few popular default vibes.
    # If they have selected 5 or more vibes, ONLY use their chosen vibes for true personalization.
    if vibes:
        base_vibes = {v.strip() for v in vibes if v.strip()}
        if len(base_vibes) < 5:
            extended_vibes = ["Devotional", "Romantic", "Sad", "Energetic", "Old Classics", "Lo-Fi", "Acoustic", "Bollywood", "EDM", "Indie", "Party", "Focus"]
            for ev in extended_vibes:
                if len(base_vibes) >= 6:
                    break
                base_vibes.add(ev)
        vibes = list(base_vibes)
    else:
        vibes = ["Bollywood", "Indie", "Lo-Fi", "EDM", "Acoustic", "Romantic", "Sad", "Energetic"]
        
    # Generate unique category queries crossing languages and vibes
    categories = {}
    
    import random
    
    # 0. Spotify-like Curated Mixes
    mix_lang = random.choice(languages) if languages else "English"
    mix_vibes = " ".join(random.sample(vibes, min(2, len(vibes)))) if vibes else "hits"
    categories[f"Your Daily Mix"] = f"{mix_lang} {mix_vibes} hits"
    
    top_artists = {
        "English": ["The Weeknd", "Taylor Swift", "Drake", "Billie Eilish"],
        "Hindi": ["Arijit Singh", "Shreya Ghoshal", "A.R. Rahman", "Pritam"],
        "Spanish": ["Bad Bunny", "Rosalia", "J Balvin", "Shakira"],
        "Kannada": ["Sonu Nigam", "Rajesh Krishnan", "Armaan Malik"],
        "Tamil": ["Anirudh Ravichander", "Sid Sriram", "D. Imman"],
        "Telugu": ["S. P. Balasubrahmanyam", "Sid Sriram", "Thaman S"],
        "Malayalam": ["K. J. Yesudas", "Vineeth Sreenivasan"],
        "Punjabi": ["Diljit Dosanjh", "AP Dhillon", "Sidhu Moose Wala"],
        "Korean": ["BTS", "BLACKPINK", "IU"],
        "Japanese": ["YOASOBI", "Kenshi Yonezu", "LiSA"]
    }
    
    for lang in languages[:2]: # Max 2 artist mixes
        if lang in top_artists:
            artist = random.choice(top_artists[lang])
            categories[f"This Is {artist}"] = f"{artist} best hits"

    # Ordered dictionary to maintain strict priority: Languages first
    from collections import OrderedDict
    unique_categories = OrderedDict()

    # 1. Popular Artists (Dynamic based on languages)
    top_artists = {
        "English": ["The Weeknd", "Taylor Swift", "Drake", "Billie Eilish"],
        "Hindi": ["Arijit Singh", "Shreya Ghoshal", "A.R. Rahman", "Pritam"],
        "Spanish": ["Bad Bunny", "Rosalia", "J Balvin", "Shakira"],
        "Kannada": ["Sonu Nigam", "Rajesh Krishnan", "Armaan Malik", "Vijay Prakash"],
        "Tamil": ["Anirudh Ravichander", "Sid Sriram", "D. Imman"],
        "Telugu": ["S. P. Balasubrahmanyam", "Sid Sriram", "Thaman S"],
        "Malayalam": ["K. J. Yesudas", "Vineeth Sreenivasan"],
        "Punjabi": ["Diljit Dosanjh", "AP Dhillon", "Sidhu Moose Wala"],
        "Korean": ["BTS", "BLACKPINK", "IU"],
        "Japanese": ["YOASOBI", "Kenshi Yonezu", "LiSA"]
    }
    
    import random
    selected_artists = []
    # Pick artists sequentially by language to preserve priority order
    for lang in languages:
        if lang in top_artists:
            # Pick up to 4 artists per language
            selected_artists.extend(random.sample(top_artists[lang], min(4, len(top_artists[lang]))))
    
    # Cap at 8 artists while preserving the order (so Kannada artists stay at the front)
    selected_artists = selected_artists[:8]
    if not selected_artists:
        selected_artists = top_artists["English"] + top_artists["Hindi"]
        
    unique_categories["Popular Artists"] = "popular artists mix"
    
    # 2. Group all playlists strictly by language FIRST!
    # This ensures all Kannada shelves are at the top, followed by English, etc.
    for lang in languages:
        lang_name = lang.capitalize()
        
        # Pure language hits
        name, query = get_language_hits_query(lang)
        unique_categories[name] = query
        
        # Trending
        unique_categories[f"Trending {lang_name}"] = f"trending {lang.lower()} hits"
        
        # Language + Vibe combinations
        for vibe in vibes:
            name, query = get_category_query(lang, vibe)
            unique_categories[name] = query

    # 3. Global Fallbacks
    if "English" in languages and "Global Viral 50" not in unique_categories:
        unique_categories["Global Viral 50"] = "global viral 50 hits"
            
    # Fetch track data from APIs in parallel
    library = {}
    
    # Reuse one indexed window per language across its mood shelves.
    from regional_catalog import tags_for
    pools = {}
    def itunes(query, limit, country):
        return PUBLIC_READS.read(("apple", query, limit, country),
            lambda: fetch_itunes_category(query, limit=limit, country=country, home=True), 3600)

    def fetch_category(title, query):
        indian_langs = ['hindi', 'kannada', 'tamil', 'telugu', 'malayalam', 'punjabi', 'bengali', 'marathi', 'gujarati', 'urdu', 'bollywood', 'desi']
        country_code = "IN" if any(lang in title.lower() or lang in query.lower() for lang in indian_langs) else "US"
        
        if title == "Popular Artists":
            artist_tracks = []
            
            def fetch_single_artist(artist_key):
                tracks = itunes(artist_key, 8, country_code)
                return [track for track in tracks if artist_key.casefold() in track["artist_name"].casefold()][:1]

            with concurrent.futures.ThreadPoolExecutor(max_workers=5) as executor:
                results = executor.map(fetch_single_artist, selected_artists)
                for res in results:
                    artist_tracks.extend(res)
                    
            # DO NOT shuffle artist_tracks so that priority languages remain at the top
            return title, artist_tracks

        language = next((lang for lang in LANGUAGES if lang.lower() in query.lower().split()), "")
        merged_tracks = []
        if not language and any(word in query.lower() for word in ("bollywood", "desi")):
            language = "Hindi"
        if language in pools:
            moods = set(tags_for(query))
            merged_tracks = [t for t in pools[language].result()
                             if not moods or moods.intersection(t.get("mood_tags", []))]
        if not merged_tracks:
            merged_tracks = list(itunes(query, 16, country_code))

        random.shuffle(merged_tracks)
        
        # Deduplicate by track name and limit repeated images
        seen = set()
        image_counts = {}
        deduped = []
        for t in merged_tracks:
            t_name = t["track_name"].lower()
            t_img = t.get("cover_url", "")
            img_count = image_counts.get(t_img, 0)
            
            if t_name not in seen and img_count < 2:
                seen.add(t_name)
                if t_img:
                    image_counts[t_img] = img_count + 1
                deduped.append(t)
                
        return title, deduped[:16]

    # Run fetches concurrently to speed up the dashboard loading
    temp_results = {}
    def timed_pool(lang):
        start = time.perf_counter()
        rows = POOLS.read(lang, lambda: load_pool(lang), 900)
        elapsed = (time.perf_counter() - start) * 1000
        pool_times.append(elapsed)
        return rows

    pool_times = []
    shelf_start = time.perf_counter()
    with concurrent.futures.ThreadPoolExecutor(max_workers=10) as executor:
        if catalog.discovery is not None:
            pools = {lang: executor.submit(timed_pool, lang) for lang in LANGUAGES if lang in languages}
        future_to_title = {executor.submit(fetch_category, title, query): title for title, query in unique_categories.items()}
        for future in concurrent.futures.as_completed(future_to_title):
            title = future_to_title[future]
            try:
                result_title, deduped_tracks = future.result()
                temp_results[result_title] = deduped_tracks
            except Exception as exc:
                print(f"Category {title} generated an exception: {exc}")
                temp_results[title] = []
                
    g.timings["pools"] = max(pool_times, default=0)
    g.timings["shelves"] = (time.perf_counter() - shelf_start) * 1000
    # Reconstruct library strictly in the priority order defined in unique_categories
    for title in unique_categories.keys():
        if title in temp_results and temp_results[title]:
            library[title] = temp_results[title]
        
    if library and INDEX_SLOTS.acquire(blocking=False):
        INDEX_WORKER.submit(index_home, library)
    # A partial provider outage should not hide shelves for half an hour.
    ttl = 1800 if len(library) == len(unique_categories) else 60
    return feed_response(username, slot, library, "full", ttl)


@app.get("/api/library/discover")
def browse_catalog():
    language = request.args.get("language", "")
    tracks, cursor, total = catalog.browse(request.args.get("q", "")[:120], request.args.get("after", ""),
                                           language=language, size=6 if request.args.get("suggest") else 20,
                                           suggest=bool(request.args.get("suggest")))
    return jsonify(tracks=tracks, next_cursor=cursor, total=total)


@app.post("/api/mood/journey")
def mood_journey():
    payload = request.get_json(silent=True)
    if not isinstance(payload, dict):
        return jsonify(message="Choose two moods."), 400
    start, end = str(payload.get("start")), str(payload.get("end"))
    language = str(payload.get("language", ""))
    if start not in POINTS or end not in POINTS or start == end:
        return jsonify(message="Choose two different moods."), 400
    if language and language not in LANGUAGES:
        return jsonify(message="Choose a catalog language."), 400
    if catalog.discovery is None:
        return jsonify(message="Mood Journey needs a connected song catalog."), 503
    stages = journey_stages(start, end)
    skipped = {stage: {str(name).casefold() for name in db_manager.get_user_skips(g.username, stage)}
               for stage in stages}
    tracks = build_journey(catalog.discovery, start, end, [language] if language else [], skipped)
    if not tracks:
        return jsonify(message="Too few tagged songs for this journey. Try another language or all languages."), 422
    return jsonify(tracks=tracks, stages=stages)


@app.route("/api/library/search", methods=["GET"])
def search_library():
    query = (request.args.get("q") or "").strip()
    if not query:
        return jsonify({"success": True, "results": []})
    indian_langs = ['hindi', 'kannada', 'tamil', 'telugu', 'malayalam', 'punjabi', 'bengali', 'marathi', 'gujarati', 'urdu', 'bollywood', 'desi']
    country_code = "IN" if any(lang in query.lower() for lang in indian_langs) else "US"
    language = next((lang for lang in LANGUAGES if lang.casefold() == query.casefold()), "")
    local, _, _ = catalog.browse("" if language else query[:120], "", size=50, language=language)
    results = list(local)
    if len(local) < 10:
        seen = {track["file_url"] for track in local}
        remote = fetch_itunes_category(query, limit=50, country=country_code)
        results.extend(track for track in catalog.prepare(remote) if track["file_url"] not in seen)
    return jsonify({"success": True, "results": results[:50], "query": query})


# ── full-song playback via YouTube ──────────────────────────────────────────
# Songs are matched to an embeddable YouTube video once and cached in MongoDB.
# The YouTube Data API allows ~100 searches/day on the free quota, so the cache
# (and the per-user limit below) is what keeps playback working at scale.

@app.route("/api/music/resolve", methods=["GET"])
@limiter.limit("120 per hour", key_func=lambda: g.username)
def resolve_music():
    track = (request.args.get("track") or "").strip()[:200]
    artist = (request.args.get("artist") or "").strip()[:200]
    if not track:
        return jsonify({"success": False, "error": "track is required"}), 400

    result = catalog.resolve(track, artist, background=request.args.get("prefetch") == "1")
    if result.get("video_id"):
        return jsonify({"success": True, **result})
    return jsonify({"success": False, **result})


# ── lyrics ────────────────────────────────────────────────────────────────────

@app.route("/api/lyrics", methods=["GET"])
def get_lyrics():
    track_name = (request.args.get("track_name") or "").strip()
    artist_name = (request.args.get("artist_name") or "").strip()
    
    if not track_name:
        return jsonify({"success": False, "error": "track_name is required"}), 400
        
    try:
        import urllib.parse
        import re
        
        # Clean track name and artist name for better matching
        clean_track = re.sub(r'\(.*?\)', '', track_name).strip()
        clean_track = re.sub(r'\[.*?\]', '', clean_track).strip()
        
        clean_artist = artist_name.split('&')[0].split(',')[0].strip()
        
        query = urllib.parse.urlencode({"track_name": clean_track, "artist_name": clean_artist})
        url = f"https://lrclib.net/api/search?{query}"
        
        response = requests.get(url, timeout=5)
        if response.status_code == 200:
            data = response.json()
            if data and len(data) > 0:
                best_match = data[0]
                synced_lyrics = best_match.get("syncedLyrics")
                plain_lyrics = best_match.get("plainLyrics")
                
                return jsonify({
                    "success": True, 
                    "syncedLyrics": synced_lyrics,
                    "plainLyrics": plain_lyrics
                })
        return jsonify({"success": False, "error": "Lyrics not found", "syncedLyrics": None, "plainLyrics": None}), 200
    except Exception as e:
        print(f"Error fetching lyrics for {track_name}: {e}")
        return jsonify({"success": False, "error": "Lyrics temporarily unavailable", "syncedLyrics": None, "plainLyrics": None}), 200

# ── favorites ─────────────────────────────────────────────────────────────────

@app.route("/api/favorites/all", methods=["GET"])
def get_favorites():
    username = g.username
    favs = db_manager.get_user_favorites(username)
    return jsonify({"success": True, "favorites": favs})

@app.route("/api/favorites/add", methods=["POST"])
def add_favorite():
    data = request.get_json(silent=True) or {}
    username = g.username
    track = data.get("track")
    if not track:
        return jsonify({"success": False, "error": "Track is required"}), 400
    db_manager.add_to_favorites(username, track)
    return jsonify({"success": True})

@app.route("/api/favorites/remove", methods=["POST"])
def remove_favorite():
    data = request.get_json(silent=True) or {}
    username = g.username
    file_url = data.get("file_url")
    if not file_url:
        return jsonify({"success": False, "error": "file_url is required"}), 400
    db_manager.remove_from_favorites(username, file_url)
    return jsonify({"success": True})

# ── playlists ─────────────────────────────────────────────────────────────────

@app.route("/api/playlists/create", methods=["POST"])
def create_user_playlist():
    data = request.get_json(silent=True) or {}
    username = g.username
    name = (data.get("name") or "New Playlist").strip()
    playlist_id = db_manager.create_playlist(username, name)
    return jsonify({"success": True, "playlist_id": str(playlist_id)})


@app.route("/api/playlists/add_track", methods=["POST"])
def add_to_playlist():
    data = request.get_json(silent=True) or {}
    playlist_id = data.get("playlist_id")
    track_data = data.get("track")
    if not isinstance(playlist_id, str) or not ObjectId.is_valid(playlist_id) or not track_data:
        return jsonify({"success": False, "message": "playlist_id and track are required"}), 400
    if not db_manager.add_track_to_playlist(g.username, playlist_id, track_data):
        return jsonify(success=False, message="Playlist not found"), 404
    return jsonify({"success": True, "message": "Added to playlist"})

@app.post("/api/playlists/import_youtube")
@limiter.limit("10 per hour", key_func=lambda: g.username)
def import_youtube_playlist():
    data = request.get_json(silent=True)
    if not isinstance(data, dict) or not all(isinstance(data.get(k, ""), str) for k in ("url", "name", "mood")):
        return jsonify(message="Enter a playlist link and name."), 400
    identifier = youtube_import.playlist_id(data.get("url", ""))
    name = data.get("name", "").strip()
    mood = data.get("mood", "").strip().lower()
    if not identifier or not 1 <= len(name) <= 100 or len(mood) > 32:
        return jsonify(message="Enter a YouTube playlist link and a name."), 400
    key = os.getenv("YOUTUBE_API_KEY")
    if not key:
        return jsonify(message="YouTube imports need a server API key."), 503
    try:
        tracks = youtube_import.import_tracks(identifier, catalog, mood)
    except QuotaExhausted:
        return jsonify(message="Daily playlist import limit reached. Try again tomorrow."), 429
    except (requests.RequestException, ValueError):
        return jsonify(message="Could not read that playlist. Check access or try again later."), 502
    if not tracks:
        return jsonify(message="No public, embeddable videos found in this playlist."), 422
    playlist_id = db_manager.save_ai_playlist(g.username, name, tracks, tracks[0]["cover_url"])
    return jsonify(playlist_id=playlist_id, count=len(tracks))


@app.route("/api/playlists/save_ai", methods=["POST"])
def save_ai_playlist():
    data = request.get_json(silent=True) or {}
    username = g.username
    name = data.get("name")
    tracks = data.get("tracks")
    cover_url = data.get("cover_url")
    
    if not name or not tracks:
        return jsonify({"success": False, "message": "Missing required fields"}), 400
        
    playlist_id = db_manager.save_ai_playlist(username, name, tracks, cover_url)
    return jsonify({"success": True, "playlist_id": playlist_id})


@app.route("/api/playlists/all", methods=["GET"])
def fetch_playlists():
    username = g.username
    return jsonify(db_manager.get_user_playlists(username))


@app.route("/api/playlists/delete", methods=["POST"])
def delete_playlist():
    data = request.get_json(silent=True) or {}
    playlist_id = data.get("playlist_id")
    if not isinstance(playlist_id, str) or not ObjectId.is_valid(playlist_id):
        return jsonify({"success": False, "message": "playlist_id is required"}), 400
    if not db_manager.delete_playlist(g.username, playlist_id).deleted_count:
        return jsonify(success=False, message="Playlist not found"), 404
    return jsonify({"success": True, "message": "Playlist deleted"})

@app.route("/api/playlists/toggle_pin", methods=["POST"])
def toggle_playlist_pin():
    data = request.get_json(silent=True) or {}
    playlist_id = data.get("playlist_id")
    if not isinstance(playlist_id, str) or not ObjectId.is_valid(playlist_id):
        return jsonify({"success": False, "message": "playlist_id is required"}), 400
    new_status = db_manager.toggle_playlist_pin(g.username, playlist_id)
    if new_status is None:
        return jsonify(success=False, message="Playlist not found"), 404
    return jsonify({"success": True, "is_pinned": new_status})

@app.route("/api/playlists/reorder", methods=["POST"])
def reorder_playlist():
    data = request.get_json(silent=True) or {}
    playlist_id = data.get("playlist_id")
    new_tracks = data.get("tracks")
    if not isinstance(playlist_id, str) or not ObjectId.is_valid(playlist_id) or new_tracks is None:
        return jsonify({"success": False, "message": "playlist_id and tracks are required"}), 400
    if not db_manager.reorder_playlist(g.username, playlist_id, new_tracks).matched_count:
        return jsonify(success=False, message="Playlist not found"), 404
    return jsonify({"success": True, "message": "Playlist reordered"})


@app.route("/api/playlists/remove_track", methods=["POST"])
def remove_playlist_track():
    data = request.get_json(silent=True) or {}
    playlist_id = data.get("playlist_id")
    file_url = data.get("file_url")
    if not isinstance(playlist_id, str) or not ObjectId.is_valid(playlist_id) or not file_url:
        return jsonify({"success": False, "message": "playlist_id and file_url are required"}), 400
    if not db_manager.remove_track_from_playlist(g.username, playlist_id, file_url):
        return jsonify(success=False, message="Playlist not found"), 404
    return jsonify({"success": True, "message": "Track removed from playlist"})


@app.route("/api/playlists/update_name", methods=["POST"])
def update_playlist_name():
    data = request.get_json(silent=True) or {}
    playlist_id = data.get("playlist_id")
    name = (data.get("name") or "").strip()
    if not isinstance(playlist_id, str) or not ObjectId.is_valid(playlist_id) or not name:
        return jsonify({"success": False, "message": "playlist_id and name are required"}), 400
    if not db_manager.update_playlist_name(g.username, playlist_id, name).matched_count:
        return jsonify(success=False, message="Playlist not found"), 404
    return jsonify({"success": True, "message": "Playlist name updated"})


def log_tapped_mood(username, mood):
    """A tapped mood button is a check-in too, but tapping it again soon after isn't another."""
    latest = next(iter(db_manager.get_mood_history(username, limit=1)), None)
    if latest and latest["mood"] == mood and latest["timestamp"]:
        if datetime.utcnow() - datetime.fromisoformat(latest["timestamp"]) < timedelta(minutes=30):
            return
    db_manager.log_mood_history(username, mood, "tap")


# What you're doing, not how you feel, so these never go in the Journal. Songs alternate between two moods.
MOMENTS = {"commute": ("happy", "nostalgic"), "study": ("focused", "calm"),
           "gym": ("energetic", "party"), "unwind": ("calm", "romantic")}


@app.route("/api/radio/next", methods=["POST"])
def next_radio_tracks():
    payload = request.get_json(silent=True) or {}
    username = g.username
    seed_mood = (payload.get("seed_mood") or "calm").strip()
    seed_source = (payload.get("seed_source") or "").strip()
    if payload.get("check_in") is True and seed_mood in POINTS:
        log_tapped_mood(username, seed_mood)
    
    user_languages = ["English", "Hindi"]
    skipped_tracks = []
    if username:
        prefs = db_manager.get_user_profile(username).get("preferences", {}) or {}
        user_languages = prefs.get("languages") or ["English", "Hindi"]
        skipped_tracks = db_manager.get_user_skips(username, seed_mood)
        
    previous = payload.get("previous", [])
    avoid = [url for url in previous[-30:] if isinstance(url, str)] if isinstance(previous, list) else []
    moment = payload.get("moment")
    if isinstance(moment, str) and moment in MOMENTS:
        first, second = (personal_mix(mood, user_languages, avoid=avoid)[0] for mood in MOMENTS[moment])
        songs = [song for pair in itertools.zip_longest(first[:4], second[:4]) for song in pair if song]
        songs = list({song["file_url"]: song for song in songs}.values())
        if songs:
            return jsonify(success=True, tracks=songs)
        seed_mood = MOMENTS[moment][0]
    if seed_mood in POINTS:
        regional, _ = personal_mix(seed_mood, user_languages, avoid=avoid)
        if regional:
            return jsonify(success=True, tracks=regional[:5])
        
    songs = recommender.get_recommendations(seed_mood, languages=user_languages, limit=5, skipped_tracks=skipped_tracks)
    return jsonify({"success": True, "tracks": catalog.prepare(songs)})


# ── party sessions ──────────────────────────────────────────────────────────────

import random
# ── DJ Mode ──────────────────────────────────────────────────────────────────

@app.route("/api/dj/next", methods=["POST"])
def dj_next():
    """Fetch tracks for DJ Mode based on energy and vibe levels."""
    payload = request.get_json(silent=True) or {}
    energy = int(payload.get("energy", 50))  # 0-100
    vibe = int(payload.get("vibe", 50))      # 0-100 (sad→happy)
    username = g.username
    
    # Map energy+vibe to mood
    if energy > 70 and vibe > 60:
        mood = "party"
    elif energy > 70 and vibe <= 60:
        mood = "energetic"
    elif energy <= 30 and vibe <= 30:
        mood = "sad"
    elif energy <= 30 and vibe > 60:
        mood = "calm"
    elif energy <= 30:
        mood = "sleepy"
    elif vibe > 70:
        mood = "happy"
    elif vibe <= 30:
        mood = "nostalgic"
    elif energy > 50:
        mood = "focused"
    else:
        mood = "romantic"
    
    # Get user languages
    languages = ["Hindi", "English"]
    if username:
        profile = db_manager.get_user_profile(username)
        user_langs = profile.get("preferences", {}).get("languages", [])
        if user_langs:
            languages = user_langs
    
    source = (payload.get("source") or "global").strip().lower()
    skipped_tracks = db_manager.get_user_skips(username, mood)

    if source == "library":
        # Fetch library tracks
        library_tracks = []
        
        # 1. Favorites
        favorites = db_manager.get_user_favorites(username)
        for fav in favorites:
            library_tracks.append(fav)
            
        # 2. Playlists
        playlists = db_manager.get_user_playlists(username)
        for pl in playlists:
            for t in pl.get("tracks", []):
                library_tracks.append(t)
                
        # 3. Vault (uploaded tracks)
        vault_tracks = db_manager.get_user_tracks(username)
        for vt in vault_tracks:
            library_tracks.append({
                "track_name": vt.get("track_name") or "Unknown",
                "artist_name": vt.get("artist_name") or "Vault",
                "file_url": vt.get("file_url"),
                "cover_url": vt.get("cover_url", ""),
                "mood_tags": vt.get("mood_tags", []),
                "is_external": vt.get("is_external", False)
            })
            
        # Deduplicate
        seen = set()
        unique_library = []
        for t in library_tracks:
            track_id = t.get("file_url") or t.get("preview_url") or t.get("track_name")
            if track_id and track_id not in seen:
                # Filter out skips
                is_skipped = (t.get("track_name") or "").casefold() in {str(n).casefold() for n in skipped_tracks}
                if not is_skipped:
                    seen.add(track_id)
                    unique_library.append(t)
                    
        random.shuffle(unique_library)
        unique_library.sort(key=lambda track: mood not in (track.get("mood_tags") or [])
                            and track.get("mood") != mood)
        songs = unique_library[:8]
        
        # Fallback to global if library is totally empty
        if not songs:
            songs = recommender.get_recommendations(mood, languages=languages, limit=8, skipped_tracks=skipped_tracks)
    else:
        songs = recommender.get_recommendations(mood, languages=languages, limit=8, skipped_tracks=skipped_tracks)
        
    return jsonify({"success": True, "mood": mood, "tracks": catalog.prepare(songs)})

app.register_blueprint(party_pages(db_manager.db))

if __name__ == "__main__":
    print("Starting VIP AI Server on port 5000...")
    app.run(port=5000, debug=True)
