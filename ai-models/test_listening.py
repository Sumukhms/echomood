import unittest
from unittest.mock import Mock

import mongomock
from flask import Flask, g, request

from listening import listening_pages
from regional_catalog import expand
from unittest.mock import patch


class ListeningTests(unittest.TestCase):
    def setUp(self):
        manager = self.manager = Mock()
        manager.client = mongomock.MongoClient()
        manager.db = manager.client.test
        manager.get_user_profile.return_value = {"preferences": {"languages": ["Tamil"]}}
        manager.get_user_favorites.return_value = []
        manager.get_user_skips.return_value = ["Tamil 0"]
        catalog = Mock(discovery=manager.db.discovery)
        for lang in ("Hindi", "Tamil"):
            for i in range(20):
                name = f"{lang} {i}"
                catalog.discovery.insert_one(dict(key="yt:" + name, video_id=name, file_url=name,
                    artist_name=str(i), track_name=name, cover_url="", matched=True,
                    languages=[lang], mood_tags=["calm"]))
        app = Flask(__name__)
        app.testing = True
        analyzer = Mock()
        analyzer.analyze_text.return_value = "calm"
        app.register_blueprint(listening_pages(manager, catalog, analyzer)[0])

        @app.before_request
        def identity():
            g.username = request.headers.get("User", "alice")

        self.client = app.test_client()
        self.months = manager.db.monthly_listening

    def test_liked_track_and_skipped_alternate(self):
        self.manager.get_user_favorites.return_value = [
            dict(track_name="Tamil 7", file_url="Tamil 7", artist_name="7", mood="happy"),
            dict(track_name="Tamil 8", file_url="Tamil 8", artist_name="8", mood="happy")]
        self.manager.get_user_skips.return_value = ["Tamil 8 | Official video"]
        tracks = self.client.get("/api/listening/daily").json["tracks"]
        self.assertEqual(tracks[0]["track_name"], "Tamil 7")
        self.assertEqual(tracks[0]["why"], "From your liked songs")
        self.assertNotIn("Tamil 8", [t["track_name"] for t in tracks])

    def test_monthly_totals(self):
        api = "/api/listening/"
        track = self.client.post(api+"dj", json={"text": "calm Tamil"}).json["tracks"][0]
        for event in ("event-one", "event-one", "event-two"):
            self.client.post(api+"play", json={"event": event, "track": track})
        for rating in ("same", "better", "better"):
            self.client.post(api+"outcome", json={"mix_id": track["mix_id"], "rating": rating})
        row = self.months.find_one()
        self.assertEqual((row["plays"], row["moods"], row["ratings"]), (2, {"calm": 2}, {"same": 0, "better": 1}))
        self.client.delete(api+"history", headers={"User": "bob"})
        self.assertEqual(self.months.count_documents({}), 1)
        self.client.delete(api+"history")
        self.assertEqual(self.months.count_documents({}), 0)

    @patch("regional_catalog.youtube_page", return_value={"items": []})
    def test_extra_search_keeps_regular_rotation(self, page):
        db = mongomock.MongoClient().test
        from datetime import datetime
        db.discovery.insert_many([{"languages": ["Kannada"], "matched": True,
                                   "indexed_at": datetime.utcnow(), "video_id": str(i)} for i in range(500)])
        expand(Mock(db=db, discovery=db.discovery), limit=3)
        queries = [call.kwargs["q"] for call in page.call_args_list]
        self.assertEqual(queries, ["Kannada hits songs", "Tamil film songs", "Tamil hits songs"])

    def test_private_history_and_feedback(self):
        api = "/api/listening/"
        track = self.client.post(api+"dj", json={"text": "calm Tamil"}).json["tracks"][0]
        rating = {"mix_id": track["mix_id"], "rating": "better"}
        for _ in range(2):
            self.client.post(api+"play", json={"event": "test-event", "track": track})
        other = {"User": "bob"}
        self.assertEqual(self.client.post(api+"outcome", json=rating, headers=other).status_code, 409)
        self.assertEqual(self.client.post(api+"outcome", json=rating).status_code, 200)
        self.assertEqual(self.client.get(api+"history", headers=other).json["tracks"], [])
        self.client.delete(api+"history", headers=other)
        self.assertEqual(len(self.client.get(api+"history").json["tracks"]), 1)
        self.client.delete(api+"history")
        self.assertEqual(self.client.get(api+"history").json["tracks"], [])

    def test_weekly_private_and_repeat_penalty(self):
        api = "/api/listening/"
        track = self.client.get(api+"daily").json["tracks"][0]
        for i in range(105):
            self.client.post(api+"play", json={"event": "test-evt-"+str(i), "track": track})
        summary = self.client.get(api+"weekly").json
        self.assertEqual(summary["total"], 105)
        self.assertEqual(summary["artists"], [[track["artist_name"], 105]])
        self.assertEqual(summary["moods"], [["happy", 105]])
        self.assertEqual(self.client.get(api+"weekly", headers={"User": "bob"}).json["total"], 0)
        self.assertNotIn(track, self.client.get(api+"daily").json["tracks"])
        self.client.delete(api+"history")
        self.assertEqual(self.client.get(api+"weekly").json["total"], 0)

    def test_dj_duration_and_followups(self):
        url = "/api/listening/dj"
        first = self.client.post(url, json={"text": "10 minute Tamil focus mix without repeating artists"}).json
        self.assertTrue(first["context"]["unique"])
        self.assertEqual(first["context"]["minutes"], 10)
        self.assertEqual(len(first["tracks"]), 3)
        second = self.client.post(url, json={"text": "New artists", "context": first["context"]}).json
        self.assertEqual(second["context"]["mode"], "discover")
        self.assertEqual(second["context"]["mood"], "focused")
        self.assertEqual(second["context"]["languages"], ["Tamil"])
        self.assertFalse(second["felt"])
        self.assertTrue(second["context"]["unique"])
        self.assertEqual(len({t["artist_name"] for t in second["tracks"]}), len(second["tracks"]))

    def test_journey_rating_is_private(self):
        track = {"track_name": "Test", "file_url": "video", "mood": "happy", "mix_id": "a"*32,
                 "journeyPath": ["sad", "calm", "happy"]}
        url = "/api/listening/"
        self.client.post(url+"play", json={"event":"test-event", "track":track})
        self.assertEqual(self.client.post(url+"outcome", headers={"User":"bob"},
                         json={"mix_id":"a"*32, "rating":"better"}).status_code, 409)
        self.client.post(url+"outcome", json={"mix_id":"a"*32, "rating":"better"})
        row = self.manager.db.listening.find_one({"username":"alice"})
        self.assertEqual(row["track"]["journey_path"], track["journeyPath"])
        self.assertEqual(row["rating"], "better")

    def test_preferences_and_followup(self):
        daily = self.client.get("/api/listening/daily").json["tracks"]
        self.assertEqual(len(daily), 18)
        self.assertTrue(all(t["track_name"].startswith("Tamil ") and t["track_name"] != "Tamil 0" for t in daily))
        first = self.client.post("/api/listening/dj", json={"text": "Hindi for studying"}).json
        second = self.client.post("/api/listening/dj", json={"text": "make this happier",
            "context": first["context"], "avoid": [t["file_url"] for t in first["tracks"]]}).json
        self.assertEqual(second["context"], {"languages": ["Hindi"], "mood": "happy"})
        self.assertEqual(len({t["video_id"] for t in first["tracks"] + second["tracks"]}), 20)
