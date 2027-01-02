"""Mood readings are never mixed between people or guessed, and uploads stay within limits."""
import importlib
import io
import os
import sys
import json
import unittest
from datetime import datetime, timedelta
from threading import Lock
from types import SimpleNamespace
from unittest.mock import MagicMock, patch

import gridfs
import mongomock
from gridfs.synchronous import grid_file

from database import MongoManager
from listening import interpret
from account_data import EXPORTED, OWNED
from support import needs_support

# mongomock's own GridFS switch doesn't know current PyMongo: let GridFS accept its classes
grid_file.Database = (grid_file.Database, mongomock.Database)
grid_file.Collection = (grid_file.Collection, mongomock.Collection)


def face(emotion, score, found=0.99):
    return [{"dominant_emotion": emotion, "emotion": {emotion: score}, "face_confidence": found,
             "region": dict(x=0, y=0, w=9, h=9)}]


class FaceTests(unittest.TestCase):
    def setUp(self):
        self.deepface = MagicMock()
        stubs = {"cv2": MagicMock(), "numpy": MagicMock(), "deepface": SimpleNamespace(DeepFace=self.deepface)}
        patcher = patch.dict(sys.modules, stubs)
        patcher.start()
        self.addCleanup(patcher.stop)
        sys.modules.pop("facial_analyzer", None)
        self.analyzer = importlib.import_module("facial_analyzer").FacialEmotionAnalyzer()

    def read(self, *args):
        self.deepface.analyze.return_value = face(*args)
        return self.analyzer.analyze_frame("photo")

    def test_earlier_people_never_change_a_result(self):
        for _ in range(20):
            self.assertEqual(self.read("happy", 90)["mood"], "happy")
        self.assertEqual(self.read("sad", 80)["mood"], "sad")

    def test_no_face_or_unclear_expression_is_not_a_mood(self):
        self.assertFalse(self.read("neutral", 95, 0)["success"])
        self.assertFalse(self.read("neutral", 30)["success"])
        self.deepface.analyze.side_effect = ValueError
        self.assertFalse(self.analyzer.analyze_frame("photo")["success"])


class ServerTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.users = users = MongoManager.__new__(MongoManager)
        users.client = mongomock.MongoClient()
        users.db = users.client.uploads
        users.users, users.personal_tracks = users.db.users, users.db.personal_tracks
        users.favorites, users.playlists = users.db.favorites, users.db.playlists
        users.registration_lock = Lock()
        users.vault = gridfs.GridFS(users.db, collection="vault_audio")
        saved = sys.modules.pop("ai_server", None)
        cls.addClassCleanup(lambda: sys.modules.update(ai_server=saved) if saved else sys.modules.pop("ai_server", None))
        env = patch.dict(os.environ, {"JWT_SECRET": "temporary-test-key" * 3, "MONGO_URI": "",
                                      "RATELIMIT_STORAGE_URI": "memory://", "DISABLE_YOUTUBE_PREFILL": "1"})
        env.start()
        cls.addClassCleanup(env.stop)
        with patch("database.MongoManager", return_value=users):
            cls.server = importlib.import_module("ai_server")
        cls.server.app.testing = True
        cls.client = cls.server.app.test_client()
        cls.asha, cls.ravi = cls.register("asha"), cls.register("ravi")

    @classmethod
    def register(cls, name):
        reply = cls.client.post("/api/auth/register", json=dict(username=name, password="random-password-test", adult=True))
        return {"Authorization": "Bearer " + reply.json["token"]}

    def setUp(self):
        self.server.limiter.reset()
        for name in ("mood_history", "vault_audio.files", "vault_audio.chunks", "favorites", "playlists", "event_daily", "sessions",
                     "shared_mixes", "discovery", "feedback"):
            self.users.db[name].delete_many({})
        self.log = patch.object(self.users, "log_mood_history").start()
        patch.object(self.users, "get_user_skips", return_value=[], create=True).start()
        patch.object(self.server.recommender, "get_recommendations", return_value=[]).start()
        self.addCleanup(patch.stopall)

    def send(self, path, field, data, headers=None, **form):
        name = "song.mp3" if field == "audio" else "face.jpg"
        return self.client.post(path, headers=headers or self.asha, data={field: (io.BytesIO(data), name), **form})

    def upload(self, headers=None, size=1000, **form):
        tagger = SimpleNamespace(analyze_audio_mood=lambda path: ["calm"])
        with patch.dict(sys.modules, audio_tagger=tagger):
            return self.send("/api/vault/upload", "audio", b"x" * size, headers, track_name="Mine", moods="happy", **{"rights": "yes", **form})

    def test_uploads_need_the_rights_box(self):
        self.assertEqual(self.upload(rights="").status_code, 400)
        self.assertEqual(self.upload().status_code, 200)

    def test_occasions_play_through_the_radio(self):
        ask = lambda moment: self.client.post("/api/radio/next", headers=self.asha, json={"seed_mood": "calm", "moment": moment}).json
        with patch.object(self.server, "occasion_mix", return_value=[{"file_url": "x"}]) as mix:
            self.assertEqual(ask("bhajan")["tracks"], [{"file_url": "x"}])
        self.assertEqual(mix.call_args.args[0], "bhajan")
        self.assertEqual(self.client.post("/api/match", json={"mood": "calm"}).status_code, 401)
        self.assertEqual(self.client.get("/api/match/nope").status_code, 404)
        self.assertEqual(self.client.get("/api/recap").status_code, 401)

    def test_a_song_leaves_a_mood_for_me_at_once_and_for_all_when_three_agree(self):
        video = "abcdefghij1"
        self.users.db.discovery.insert_one({"key": "yt:" + video, "video_id": video, "mood_tags": ["happy", "sad"]})
        vote = {"video_id": video, "track_name": "Tujhe Bhula Diya", "artist_name": "A", "mood": "happy"}
        send = lambda who, **more: self.client.post("/api/feedback/misfit", headers=who, json=vote | more).status_code
        other = lambda name, **more: self.users.mark_misfit(name, video, "Tujhe Bhula Diya", "A", "happy", **more)
        tags = lambda: self.users.db.discovery.find_one()["mood_tags"]
        for bad in ({"mood": "nope"}, {"mood": ["happy"]}, {"video_id": "x"}, {"track_name": " "}):
            self.assertEqual(send(self.asha, **bad), 400)
        self.assertEqual(self.client.post("/api/feedback/misfit", json=vote).status_code, 401)
        for _ in range(4):  # one person can't outvote everyone
            self.assertEqual(send(self.asha), 200)
        self.assertFalse(other("b"))
        self.assertEqual((tags(), self.users.db.feedback.count_documents({"action": "misfit"})), (["happy", "sad"], 2))
        skips = type(self.users).get_user_skips
        self.assertEqual((skips(self.users, "asha", "happy"), skips(self.users, "asha", "sad")), (["Tujhe Bhula Diya"], []))
        self.assertTrue(other("c"))
        self.assertEqual(tags(), ["sad"])
        self.assertEqual(self.users.db.discovery.find_one()["not_moods"], ["happy"])
        other("d")
        other("d", undo=True)
        self.assertEqual(tags(), ["sad"])  # three still agree
        send(self.asha, undo=True)
        self.assertEqual((sorted(tags()), self.users.db.discovery.find_one()["not_moods"]), (["happy", "sad"], []))

    def test_undo_never_adds_a_mood_the_song_did_not_have(self):
        video = "abcdefghij2"
        self.users.db.discovery.insert_one({"key": "yt:" + video, "video_id": video, "mood_tags": ["calm"]})
        for i in range(3):
            self.users.mark_misfit(f"v{i}", video, "S", "A", "happy")
        self.assertFalse(self.users.mark_misfit("v0", video, "S", "A", "happy", undo=True))
        row = self.users.db.discovery.find_one()
        self.assertEqual((row["mood_tags"], row["not_moods"]), (["calm"], []))

    def test_unread_moods_are_not_saved(self):
        with patch.object(self.server.voice_analyzer, "analyze_file", return_value=None):
            voice = self.send("/api/analyze/voice", "audio", b"x").json
        analyzer = MagicMock()
        analyzer.analyze_frame.return_value = {"success": False}
        with patch.object(self.server, "read_photo", return_value="photo"), \
                patch.object(self.server, "get_face_analyzer", return_value=analyzer):
            photo = self.send("/api/analyze/face", "image", b"x").json
            self.log.assert_not_called()
            analyzer.analyze_frame.return_value = {"success": True, "mood": "sad"}
            read = self.send("/api/analyze/face", "image", b"x").json
        for reply in (voice, photo):
            self.assertIsNone(reply["detected_mood"])
            self.assertTrue(reply["message"])
        self.assertEqual(read["detected_mood"], "sad")
        self.log.assert_called_once_with("asha", "sad", "face")

    def test_typed_moods(self):
        analyzer = self.server.voice_analyzer
        self.assertEqual(analyzer.analyze_text("ನನಗೆ ಬೇಸರವಾಗಿದೆ"), "sad")
        self.assertIsNone(analyzer.analyze_text("ನಮಸ್ಕಾರ"))
        self.assertEqual(analyzer.analyze_text("I am angry"), "angry")
        self.assertEqual(interpret("play kannada songs", {}, None), (None, ["Kannada"]))
        self.assertEqual(interpret("I am angry", {}, "angry")[0], "angry")
        self.assertEqual(interpret("more", {"mood": "sad"}, None)[0], "sad")
        reply = self.client.post("/api/listening/dj", headers=self.asha, json={"text": "ನಮಸ್ಕಾರ"})
        self.assertEqual(reply.status_code, 422)
        self.assertIn("couldn't tell", reply.json["message"])
        self.log.assert_not_called()

    def test_helpline_instead_of_songs(self):
        for text in ("I want to die", "i don’t want to live anymore", "main marna chahta hoon", "ಸಾಯಬೇಕು ಅನಿಸುತ್ತಿದೆ",
                     "मुझे आत्महत्या के विचार आते हैं", "தற்கொலை", "എനിക്ക് മരിക്കണം", "ਮੈਂ ਮਰਨਾ ਚਾਹੁੰਦਾ ਹਾਂ", "खुदकुशी", "చనిపోవాలని ఉంది"):
            self.assertTrue(needs_support(text), text)
        for text in ("songs to die for", "dying to dance", "suicide squad songs", "kill bill soundtrack",
                     "sad songs", "play Marana Mass", "workout that kills"):
            self.assertFalse(needs_support(text), text)
        reply = self.client.post("/api/listening/dj", headers=self.asha, json={"text": "I want to die"})
        self.assertTrue(reply.json["support"])
        self.assertIn("14416", reply.json["message"])
        with patch.object(self.server.voice_analyzer, "analyze_file", return_value="support"):
            self.assertTrue(self.send("/api/analyze/voice", "audio", b"x").json["support"])
        self.log.assert_not_called()
        self.assertEqual(self.users.db.event_daily.count_documents({}), 0)

    def account(self, name):
        return self.client.post("/api/auth/register", json=dict(
            username=name, password="random-password-test", adult=True, remember=True)).json

    def test_staying_signed_in(self):
        signed = self.account("mira")
        key = signed["refresh"]
        self.assertNotIn(key, str(list(self.users.db.sessions.find())))  # only a hash is stored
        renew = lambda key: self.client.post("/api/auth/refresh", json={"refresh": key})
        head = {"Authorization": "Bearer " + renew(key).json["token"]}
        self.assertEqual(self.client.get("/api/mood/history", headers=head).status_code, 200)
        for wrong in ("", "x", None, 5):
            self.assertEqual(renew(wrong).status_code, 401)
        # Signing out elsewhere cancels old tokens and keys at once, but not this device's new ones
        fresh = self.client.post("/api/auth/sign_out_others", headers=head, json={"remember": True}).json
        self.assertEqual(self.client.get("/api/mood/history", headers=head).status_code, 401)
        self.assertEqual((renew(key).status_code, renew(fresh["refresh"]).status_code), (401, 200))
        self.client.post("/api/auth/logout", json={"refresh": fresh["refresh"]})
        self.assertEqual(renew(fresh["refresh"]).status_code, 401)
        login = dict(username="mira", password="random-password-test")
        self.assertNotIn("refresh", self.client.post("/api/auth/login", json=login).json)
        key = self.client.post("/api/auth/login", json={**login, "remember": True}).json["refresh"]
        self.users.db.sessions.update_many({}, {"$set": {"expires": datetime.utcnow() - timedelta(seconds=1)}})
        self.assertEqual(renew(key).status_code, 401)

    def test_adults_only(self):
        reply = self.client.post("/api/auth/register", json=dict(username="young", password="random-password-test"))
        self.assertEqual(reply.status_code, 400)
        self.assertIsNone(self.users.users.find_one({"username": "young"}))

    @patch.dict(os.environ, {"JWT_SECRET": "temporary-test-key" * 3})
    def test_download_and_delete_everything(self):
        me = {"Authorization": "Bearer " + self.account("leela")["token"]}
        db, now = self.users.db, datetime.utcnow()
        for name, field in OWNED.items():
            if name != "sessions":
                db[name].insert_one({field: "leela", "note": name})
        db.mood_history.insert_one({"username": "asha", "mood": "calm"})
        db.party_rooms.insert_one({"_id": "MINE22", "host": "leela", "guests": [], "queue": [], "messages": []})
        db.party_rooms.insert_one({"_id": "ASHA22", "host": "asha", "guests": ["leela"], "version": 0,
            "queue": [{"track_name": "x", "upvotes": 1, "voted_by": ["leela"]}], "messages": [{"username": "leela", "text": "hi"}]})
        self.users.vault.put(b"x", _id="l.mp3", metadata={"user_id": "leela", "track_name": "Mine"})
        self.client.post("/api/usage", headers=me, json={"kind": "visit"})
        coded = db.usage_daily.find_one({"visit": 1})["visitor"]
        text = self.client.get("/api/account/export", headers=me).get_data(as_text=True)
        data = json.loads(text)
        self.assertEqual((data["username"], data["uploads"][0]["track_name"]), ("leela", "Mine"))
        self.assertTrue(all(data[name] == [{"note": name}] for name in EXPORTED))
        self.assertNotIn("password", text)
        remove = lambda password: self.client.post("/api/account/delete", headers=me, json={"password": password})
        self.assertEqual(remove("wrong").status_code, 403)
        self.assertEqual(remove("random-password-test").status_code, 200)
        self.assertEqual(self.client.get("/api/mood/history", headers=me).status_code, 401)
        for name in db.list_collection_names():
            for row in db[name].find():
                self.assertNotIn("leela", str(row), name)
                self.assertNotIn(coded, str(row), name)
        self.assertEqual(db.mood_history.count_documents({"username": "asha"}), 1)
        self.assertEqual(self.client.get("/api/mood/history", headers=self.asha).status_code, 200)

    def test_guests_and_shared_mixes(self):
        songs = [dict(key=f"yt:{i}", video_id=f"abcdefghi{i:02}", file_url=f"https://www.youtube.com/watch?v=abcdefghi{i:02}",
                      track_name=f"Song {i}", artist_name="A", cover_url="", matched=True, languages=["Tamil"],
                      mood_tags=["calm"]) for i in range(20)]
        self.users.db.discovery.insert_many(songs)
        with patch.object(self.server.catalog, "discovery", self.users.db.discovery):
            first = self.client.post("/api/guest/mix", json={"mood": "calm", "languages": ["Tamil"]}).json["tracks"]
            heard = [song["file_url"] for song in first]
            second = self.client.post("/api/guest/mix", json={"mood": "calm", "languages": ["Tamil"], "previous": heard}).json["tracks"]
        self.assertEqual(len({song["video_id"] for song in first + second}), 20)
        self.assertEqual(self.client.post("/api/guest/mix", json={"mood": "x"}).status_code, 400)
        mix = {"name": "<b>Rain</b>", "mood": "calm", "tracks": [
            {"track_name": "One", "artist_name": '"><script>', "video_id": "abcdefghi01", "file_url": "https://evil.example/x"},
            {"track_name": "No video"}, "junk"]}
        self.assertEqual(self.client.post("/api/share", json=mix).status_code, 401)
        link = self.client.post("/api/share", headers=self.asha, json=mix).json
        opened = self.client.get("/api/share/" + link["id"]).json
        self.assertEqual([song["file_url"] for song in opened["tracks"]], ["https://www.youtube.com/watch?v=abcdefghi01"])
        self.assertNotIn("asha", str(opened))
        page = self.client.get("/m/" + link["id"]).get_data(as_text=True)
        self.assertIn("&lt;b&gt;Rain", page)
        self.assertNotIn("<script>", page)
        self.assertNotIn("calm", page)
        self.assertEqual(self.client.get("/api/share/nope").status_code, 404)
        self.assertEqual(self.client.post("/api/share", headers=self.asha, json={"tracks": [{"track_name": "x"}]}).status_code, 422)

    def test_correcting_a_reading(self):
        fix = lambda: self.client.post("/api/mood/correct", headers=self.asha, json={"mood": "happy"}).json["corrected"]
        self.assertFalse(fix())
        moods = self.users.db.mood_history
        moods.insert_one({"username": "asha", "mood": "sad", "source": "voice", "timestamp": datetime.utcnow()})
        self.assertTrue(fix())
        self.assertEqual([row["mood"] for row in moods.find()], ["happy"])
        moods.update_many({}, {"$set": {"source": "tap"}})
        self.assertFalse(fix())

    def test_moments_mix_two_moods_and_stay_out_of_the_journal(self):
        song = lambda mood, i: {"file_url": f"{mood}{i}", "mood": mood}
        with patch.object(self.server, "personal_mix", side_effect=lambda mood, *a, **k: ([song(mood, i) for i in range(9)], "")):
            tracks = self.client.post("/api/radio/next", headers=self.asha, json={"seed_mood": "energetic", "moment": "gym"}).json["tracks"]
        self.assertEqual([t["mood"] for t in tracks], ["energetic", "party"] * 4)
        self.log.assert_not_called()

    def test_moods_in_indian_languages(self):
        cases = {
            "sad": ("I'm not happy", "don't feel good", "main khush nahi hoon", "मैं दुखी हूँ", "मैं खुश नहीं हूँ", "nanage besara agide",
                    "ನನಗೆ ತುಂಬಾ ಬೇಸರ ಆಗಿದೆ", "ನನಗೆ ಸಂತೋಷವಿಲ್ಲ", "எனக்கு சோகமாக இருக்கு", "naaku badhaga undi", "నాకు బాధగా ఉంది",
                    "എനിക്ക് സങ്കടം വരുന്നു", "സന്തോഷമില്ല", "ਮੈਂ ਉਦਾਸ ਹਾਂ"),
            "happy": ("I'm happy!", "aaj main bahut khush hoon", "ತುಂಬಾ ಖುಷಿ ಆಗಿದೆ", "நான் சந்தோஷமாக இருக்கிறேன்",
                      "నేను సంతోషంగా ఉన్నాను", "santhosham aanu", "ਮੈਂ ਖੁਸ਼ ਹਾਂ"),
            "angry": ("bahut gussa aa raha hai", "ನನಗೆ ಕೋಪ ಬಂದಿದೆ", "கோபமாக இருக்கு", "కోపంగా ఉంది", "ദേഷ്യം വരുന്നു"),
            "sleepy": ("neend nahi aa rahi", "I can't sleep", "ನಿದ್ದೆ ಬರ್ತಿದೆ", "no energy today"),
            "calm": ("mujhe sukoon chahiye", "ನೆಮ್ಮದಿ ಬೇಕು", "அமைதி வேண்டும்"),
            None: ("I'm not sad", "I don't want sad songs", "zzz", "badhai ho"),
        }
        read = self.server.voice_analyzer.analyze_text
        for mood, texts in cases.items():
            for text in texts:
                self.assertEqual(interpret(text, {}, read(text))[0], mood, text)
        self.assertEqual(interpret("ಕನ್ನಡ ಹಾಡು", {}, None)[1], ["Kannada"])

    def test_tapped_moods_are_check_ins(self):
        def tap(**extra):
            self.client.post("/api/radio/next", headers=self.asha, json=dict(seed_mood="sad", **extra))
        with patch.object(self.users, "get_mood_history", return_value=[]):
            tap()
            self.log.assert_not_called()
            tap(check_in=True)
        self.log.assert_called_once_with("asha", "sad", "tap")
        now = datetime.utcnow().isoformat()
        with patch.object(self.users, "get_mood_history", return_value=[{"mood": "sad", "timestamp": now}]):
            tap(check_in=True)
        self.log.assert_called_once()

    def test_counts_without_names(self):
        for kind, code in (("door", 204), ("link", 204), ("asha", 400)):
            self.assertEqual(self.client.post("/api/usage/visit", json={"kind": kind}).status_code, code)
        self.client.post("/api/listening/dj", headers=self.asha, json={"text": "zzz"})
        with patch.dict(os.environ, {"JWT_SECRET": "temporary-test-key" * 3}):
            for _ in range(2):
                self.client.post("/api/usage", headers=self.asha, json={"kind": "start"})
        user = self.users.users.find_one({"username": "asha"})
        self.assertIn("first_play", user)
        rows = {row["name"]: row["count"] for row in self.users.db.event_daily.find()}
        self.assertEqual(rows, {"door": 1, "link": 1, "read.text.unclear": 1})
        self.users.db.dashboard_admins.insert_one({"_id": user["_id"], "enabled": True})
        seen = self.client.get("/api/admin/overview", headers=self.asha).json
        self.assertEqual((seen["signups"], seen["firstPlays"], seen["events"]["door"]), (2, 1, 1))

    def test_health_notices_a_lost_database(self):
        self.server.HEALTH["until"] = 0
        with patch.object(self.server, "database_answers", return_value=False) as check:
            self.assertEqual(self.client.get("/api/health").status_code, 503)
            self.assertEqual(self.client.get("/api/health").status_code, 503)
            check.assert_called_once()
        self.server.HEALTH["until"] = 0
        self.assertEqual(self.client.get("/api/health").status_code, 200)

    def test_analysis_limits(self):
        big = b"x" * (6 * 1024 * 1024)
        self.assertEqual(self.send("/api/analyze/face", "image", big).status_code, 413)
        self.assertEqual(self.send("/api/analyze/voice", "audio", big).status_code, 413)
        with patch.object(self.server.voice_analyzer, "analyze_file", return_value=None):
            codes = [self.send("/api/analyze/voice", "audio", b"x").status_code for _ in range(30)]
            self.assertEqual(codes[-1], 429)
            self.assertEqual(self.send("/api/analyze/voice", "audio", b"x", self.ravi).status_code, 200)
        with patch.object(self.server.ANALYSIS_SLOTS, "acquire", return_value=False):
            self.assertEqual(self.send("/api/analyze/voice", "audio", b"x", self.ravi).status_code, 503)

    def test_vault_space(self):
        with patch.object(self.server, "VAULT_USER_BYTES", 2500), patch.object(self.server, "VAULT_TOTAL_BYTES", 3500):
            self.assertEqual([self.upload().status_code for _ in range(3)], [200, 200, 409])
            self.assertEqual(self.upload(self.ravi).status_code, 200)
            full = self.upload(self.ravi)
            self.assertEqual(full.status_code, 409)
            self.assertIn("full", full.json["error"])
            listing = self.client.get("/api/vault/tracks", headers=self.asha).json
            self.assertEqual((len(listing["tracks"]), listing["used_bytes"], listing["limit_bytes"]), (2, 2000, 2500))

    def test_only_the_owner_can_delete(self):
        url = self.upload().json["url"]
        path = "/api/vault/tracks/" + url.rsplit("/", 1)[1]
        self.users.favorites.insert_one({"username": "asha", "track_data": {"file_url": url}})
        self.users.playlists.insert_one({"user_id": "asha", "tracks": [{"file_url": url}, {"file_url": "other"}]})
        self.assertEqual(self.client.delete(path).status_code, 401)
        self.assertEqual(self.client.delete(path, headers=self.ravi).status_code, 404)
        self.assertEqual(len(self.client.get("/api/vault/tracks", headers=self.asha).json["tracks"]), 1)
        self.assertEqual(self.client.delete(path, headers=self.asha).status_code, 200)
        self.assertEqual(self.client.get("/api/vault/tracks", headers=self.asha).json["tracks"], [])
        self.assertEqual(self.users.db["vault_audio.chunks"].count_documents({}), 0)
        self.assertEqual(self.users.favorites.count_documents({}), 0)
        self.assertEqual(self.users.playlists.find_one()["tracks"], [{"file_url": "other"}])
        self.assertEqual(self.client.delete(path, headers=self.asha).status_code, 404)


if __name__ == "__main__":
    unittest.main()
