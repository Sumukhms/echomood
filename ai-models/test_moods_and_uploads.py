"""Mood readings are never mixed between people or guessed, and uploads stay within limits."""
import importlib
import io
import os
import sys
import unittest
from datetime import datetime
from threading import Lock
from types import SimpleNamespace
from unittest.mock import MagicMock, patch

import gridfs
import mongomock
from gridfs.synchronous import grid_file

from database import MongoManager
from listening import interpret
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
        reply = cls.client.post("/api/auth/register", json=dict(username=name, password="random-password-test"))
        return {"Authorization": "Bearer " + reply.json["token"]}

    def setUp(self):
        self.server.limiter.reset()
        for name in ("mood_history", "vault_audio.files", "vault_audio.chunks", "favorites", "playlists", "event_daily"):
            self.users.db[name].delete_many({})
        self.log = patch.object(self.users, "log_mood_history").start()
        patch.object(self.users, "get_user_skips", return_value=[], create=True).start()
        patch.object(self.server.recommender, "get_recommendations", return_value=[]).start()
        self.addCleanup(patch.stopall)

    def send(self, path, field, data, headers=None, **form):
        name = "song.mp3" if field == "audio" else "face.jpg"
        return self.client.post(path, headers=headers or self.asha, data={field: (io.BytesIO(data), name), **form})

    def upload(self, headers=None, size=1000):
        tagger = SimpleNamespace(analyze_audio_mood=lambda path: ["calm"])
        with patch.dict(sys.modules, audio_tagger=tagger):
            return self.send("/api/vault/upload", "audio", b"x" * size, headers, track_name="Mine", moods="happy")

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
        self.assertIsNone(analyzer.analyze_text("ನನಗೆ ಬೇಸರವಾಗಿದೆ"))
        self.assertEqual(analyzer.analyze_text("I am angry"), "angry")
        self.assertEqual(interpret("play kannada songs", {}, None), (None, ["Kannada"]))
        self.assertEqual(interpret("I am angry", {}, "angry")[0], "angry")
        self.assertEqual(interpret("more", {"mood": "sad"}, None)[0], "sad")
        reply = self.client.post("/api/listening/dj", headers=self.asha, json={"text": "ನನಗೆ ಬೇಸರವಾಗಿದೆ"})
        self.assertEqual(reply.status_code, 422)
        self.assertIn("couldn't tell", reply.json["message"])
        self.log.assert_not_called()

    def test_helpline_instead_of_songs(self):
        for text in ("I want to die", "i don’t want to live anymore", "main marna chahta hoon", "ಸಾಯಬೇಕು ಅನಿಸುತ್ತಿದೆ",
                     "मुझे आत्महत्या के विचार आते हैं", "தற்கொலை", "खुदकुशी", "చనిపోవాలని ఉంది"):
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
