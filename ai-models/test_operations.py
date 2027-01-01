import os
from concurrent.futures import ThreadPoolExecutor
from threading import Event, Lock
import unittest
from datetime import datetime, timedelta
from unittest.mock import patch

import mongomock
from flask import Flask

from account_auth import configure_account_auth
from database import MongoManager
from operations import operations
from playback_catalog import PlaybackCatalog
from regional_catalog import catalog_sample


class OperationsTests(unittest.TestCase):
    def setUp(self):
        self.env = patch.dict(os.environ, {"JWT_SECRET": "test-secret-" * 5, "MONGO_URI": "",
                                          "RATELIMIT_STORAGE_URI": "memory://"})
        self.env.start()
        self.addCleanup(self.env.stop)
        self.db = mongomock.MongoClient().test
        users = MongoManager.__new__(MongoManager)
        users.registration_lock = Lock()
        users.client = self.db.client
        users.db, users.users = self.db, self.db.users
        app = Flask(__name__)
        app.testing = True
        limiter = configure_account_auth(app, users)
        app.register_blueprint(operations(self.db, PlaybackCatalog(self.db, lambda: None), limiter))
        self.client = app.test_client()
        self.admin = self.register("Owner")
        self.other = self.register("owner")
        self.db.dashboard_admins.insert_one({"_id": self.db.users.find_one({"username": "Owner"})["_id"],
                                            "enabled": True})

    def register(self, username):
        response = self.client.post("/api/auth/register", json=dict(username=username, password="random-password-test", adult=True))
        return {"Authorization": "Bearer "+response.json["token"]}

    def test_gate(self):
        path = "/api/admin/overview"
        self.assertEqual(self.client.get(path).status_code, 401)
        self.assertEqual(self.client.get(path+"?username=Owner", headers=self.other).status_code, 403)
        self.assertEqual(self.client.get(path, headers=self.admin).status_code, 200)
        self.db.dashboard_admins.update_one({}, {"$set": {"enabled": False}})
        self.assertEqual(self.client.get(path, headers=self.admin).status_code, 403)

    def test_metrics(self):
        for kind in ("visit","start","failure","skip","render"):
            res = self.client.post("/api/usage", headers=self.other,
                  json=dict(kind=kind, language="Tamil", mood="happy", firstMs=2350, reason="video",
                            title="secret-song", message="secret-text", username="Owner"))
            self.assertEqual(res.status_code, 204)
        daily = self.db.usage_daily.find_one()
        self.db.usage_daily.insert_one({"at": datetime.utcnow()-timedelta(days=8), "visitor": daily["visitor"]})
        for _ in range(2):
            self.db.listening.insert_one(dict(track={"mix_id":"a"},rating="better",at=datetime.utcnow()))
        catalog_sample(self.db)
        catalog_sample(self.db, 4)
        result = self.client.get("/api/admin/overview", headers=self.admin).json
        for k in ["active","starts","skips","failed","returned","previous"]:
            self.assertEqual(result[k],1)
        self.assertEqual(result["ratings"], {"better":1})
        self.assertEqual(result["removed"], 4)
        self.assertEqual(result["languages"], [["Tamil",1]])
        self.assertEqual(result["firstSeconds"], 2.4)
        self.assertEqual(len(result["errors"]), 2)
        for value in ["owner","Owner","secret-song","secret-text"]:
            self.assertNotIn(value, str([result,daily,list(self.db.error_daily.find())]))

    def test_catalog_snapshot_and_timings(self):
        from regional_catalog import quality_snapshot
        now = datetime.utcnow()
        for i in range(5):
            self.db.discovery.insert_one(dict(key="yt:"+str(i), video_id=str(i), matched=i != 3,
                indexed_at=now-timedelta(days=31 if i == 4 else 0), languages=["Kannada","Tamil"],
                search_text="same recording" if i < 2 else "new", seconds=140, mood_tags=["happy"] if i else []))
        snapshot = quality_snapshot(self.db)
        self.assertEqual(snapshot["regional"], 3)
        self.assertEqual(snapshot["duplicates"], 1)
        self.assertEqual(snapshot["untagged"], 1)
        self.assertEqual(snapshot["languages"][0], ["Kannada", 3, 2])
        for kind, ms in [("songs", 1600), ("songs", 2400), ("home", 5000), ("startup", 900), ("stall", 0)]:
            self.assertEqual(self.client.post("/api/usage", headers=self.other,
                json={"kind":kind, "ms":ms, "track":"private"}).status_code, 204)
        self.assertEqual(self.client.post("/api/usage", headers=self.other,
            json={"kind":"home", "ms":True}).status_code, 400)
        self.assertEqual(self.client.get("/api/admin/overview", headers=self.other).status_code, 403)
        report = self.client.get("/api/admin/overview", headers=self.admin).json
        self.assertEqual(report["quality"]["regional"], 3)
        self.assertEqual(report["timings"]["songs"], {"samples":2, "fast":1, "seconds":2.0})
        self.assertEqual(report["timings"]["home"]["fast"], 1)
        self.assertEqual(report["stalls"], 1)
        self.assertNotIn("private", str(self.db.usage_daily.find_one()))

    def test_failure_schedules_provider_check_only(self):
        vid = "abcdefghijk"
        self.db.discovery.insert_one(dict(key="yt:"+vid, video_id=vid, matched=True, indexed_at=datetime.utcnow()))
        for reason in ("timeout", "video"):
            self.client.post("/api/usage", headers=self.other, json=dict(kind="failure", reason=reason, video=vid))
            row = self.db.discovery.find_one()
            self.assertTrue(row["matched"])
            self.assertEqual("recheck" in row, reason == "video")
        self.assertNotIn(vid, str(self.db.usage_daily.find_one()))

    def test_reject_bad_events(self):
        for kind in ("invented", None, {}, ["start"]):
            self.assertEqual(self.client.post("/api/usage", headers=self.other, json={"kind":kind}).status_code,400)
        self.assertEqual(self.client.post("/api/usage", json={"kind":"visit"}).status_code,401)
        self.assertEqual(self.client.options("/api/usage").status_code,200)


class ApplicationTests(unittest.TestCase):
    def test_startup_auth_home_and_error_collection(self):
        users = MongoManager.__new__(MongoManager)
        users.vault = None
        users.client = mongomock.MongoClient()
        users.db, users.users = users.client.test, users.client.test.users
        users.registration_lock = Lock()
        with patch.dict(os.environ, {"JWT_SECRET": "temporary-test-key" * 3, "MONGO_URI": "",
                                      "RATELIMIT_STORAGE_URI": "memory://", "DISABLE_YOUTUBE_PREFILL": "1"}), \
                patch("database.MongoManager", return_value=users), \
                patch("requests.get") as provider:
            import ai_server
            api = ai_server.app
            api.testing = True
            client = api.test_client()
            self.assertEqual(client.get("/api/health").status_code, 200)
            token = client.post("/api/auth/register", json=dict(username="viewer",password="abcdefgh12345678", adult=True)).json["token"]
            auth = {"Authorization":"Bearer "+token}
            self.assertFalse(client.get("/api/profile", headers=auth).json["admin"])
            users.db.dashboard_admins.insert_one(dict(_id=users.users.find_one()["_id"],enabled=True))
            # Granting access works at once for the dashboard itself (uncached check)...
            self.assertEqual(client.get("/api/admin/overview", headers=auth).status_code, 200)
            # ...while the Profile "Admin" button uses a short display cache; simulate it expiring.
            import operations
            operations._ADMIN_FLAGS.clear()
            self.assertTrue(client.get("/api/profile", headers=auth).json["admin"])
            response = client.options("/api/usage", headers={"Origin":"https://echomood-app.vercel.app",
                "Access-Control-Request-Method":"POST","Access-Control-Request-Headers":"authorization"})
            self.assertEqual(response.status_code, 200)
            self.assertIn("Access-Control-Allow-Origin", response.headers)
            self.assertEqual(client.get("/api/admin/overview", headers=auth).status_code, 200)
            self.assertEqual(client.get("/api/admin/overview").status_code, 401)
            self.assertEqual(client.post("/api/vault/upload", headers=auth).status_code, 503)
            self.assertEqual(users.db.error_daily.find_one()["count"], 1)
            provider.return_value.json.return_value = {"results":[dict(trackName="New song",
                artistName="Music", previewUrl="https://audio.itunes.apple.com/example", artworkUrl100="")]}
            ai_server.catalog.discovery = users.db.discovery
            users.db.discovery.insert_one(dict(key="yt:abcdefghijk",matched=True,languages=["Kannada"],
                track_name="Test track",artist_name="Test artist",cover_url="",video_id="abcdefghijk",
                file_url="https://www.youtube.com/watch?v=abcdefghijk"))
            users.users.update_one({}, {"$set":{"preferences":{"languages":["Kannada"]}}})
            ai_server.db_manager.invalidate_session("viewer")  # the app's own profile save does this
            preview = client.get("/api/library/home?preview=1", headers=auth).json
            self.assertTrue(preview["partial"])
            self.assertEqual(preview["library"]["Kannada picks"][0]["video_id"], "abcdefghijk")
            provider.assert_not_called()
            with patch.object(ai_server.INDEX_SLOTS, "acquire", return_value=False):
                home = client.get("/api/library/home", headers=auth).json["library"]
            self.assertEqual(home["Kannada Top Hits"][0]["track_name"], "Test track")
            provider.reset_mock()
            with patch.object(ai_server.catalog, "_cached", return_value={}) as matches:
                cached = client.get("/api/library/home?preview=1", headers=auth).json
                self.assertEqual(cached["library"], home)
                bootstrap = client.get("/api/profile?home=1&compact=1", headers=auth).json["feed"]
                self.assertFalse(bootstrap["partial"])
                self.assertIn("Kannada Top Hits", bootstrap["shelves"])
                matches.assert_not_called()
                ai_server.HOME_CACHE["viewer"]["ready_until"] = 0
                client.get("/api/library/home", headers=auth)
                matches.assert_called_once()
                provider.assert_not_called()
            path = "/api/library/home"
            def save(language):
                result = client.post("/api/profile", headers=auth,
                                     json={"preferences": {"languages": [language]}})
                self.assertEqual(result.status_code, 200)

            # An older request finishes after a new feed has already been cached.
            save("Kannada")
            entered, resume = Event(), Event()
            original = ai_server.catalog.prepare_library
            def delayed(library):
                if "Kannada Top Hits" in library:
                    entered.set()
                    if not resume.wait(10):
                        raise TimeoutError()
                return original(library)

            with patch.object(ai_server.INDEX_SLOTS, "acquire", return_value=False), \
                    patch.object(ai_server.catalog, "prepare_library", side_effect=delayed), \
                    ThreadPoolExecutor(max_workers=1) as pool:
                pending = pool.submit(api.test_client().get, path, headers=auth)
                try:
                    self.assertTrue(entered.wait(8))
                    save("Tamil")
                    fresh = client.get(path, headers=auth)
                    self.assertIn("Tamil Top Hits", fresh.json["library"])
                finally:
                    resume.set()
                self.assertEqual(pending.result().status_code, 409)
                hit = client.get(path, headers=auth)
                self.assertEqual(hit.headers["X-Echo-Feed"], "cached")
                self.assertEqual(hit.json, fresh.json)

            # Simulate a preference change made in a different worker.
            users.users.update_one({"username":"viewer"}, {"$set":{"preferences.languages":["Kannada"]}})
            ai_server.db_manager.invalidate_session("viewer")  # the app's own profile save does this
            self.assertTrue(client.get(path+"?preview=1", headers=auth).json["partial"])
            with patch.object(ai_server.INDEX_SLOTS, "acquire", return_value=False):
                client.get(path, headers=auth)
            ai_server.HOME_CACHE["viewer"]["expires"] = 0
            self.assertTrue(client.get(path+"?preview=1", headers=auth).json["partial"])
            for index in range(150):
                ai_server.home_slot("test"+str(index))
            self.assertEqual(len(ai_server.HOME_CACHE), 128)
            self.assertNotIn("viewer", ai_server.HOME_CACHE)
            ai_server.HOME_CACHE.clear()
            self.assertTrue(ai_server.recommender.get_recommendations("happy", ["Tamil"]))
            self.assertTrue(all(c.args[0].startswith("https://itunes.apple.com/") for c in provider.call_args_list))
