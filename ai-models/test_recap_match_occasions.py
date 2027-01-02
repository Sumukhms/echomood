"""Recaps and notes stay private, Mood Match needs both people, and festival mixes stay on topic."""
import unittest
from datetime import date, datetime, timedelta
from unittest.mock import Mock, patch

import mongomock
from bson import ObjectId
from flask import Flask, g, request
from flask_limiter import Limiter
from flask_limiter.util import get_remote_address

from guest import guest_pages
from mood_match import match_pages, meeting_moods
from occasions import FESTIVALS, LEAD_DAYS, TRADITIONS, gather, occasion_pages, upcoming
from recap import patterns, recap_pages
from regional_catalog import index_playlist


def song(i, title="Song", language="Tamil", mood="calm", **more):
    video = f"abcdefg{i:04}"
    return {"key": "yt:" + video, "video_id": video, "file_url": "https://www.youtube.com/watch?v=" + video, "cover_url": "",
            "track_name": f"{title} {i}", "artist_name": f"A{i}", "matched": True, "languages": [language],
            "mood_tags": [mood], "terms": [*title.lower().split(), str(i)]} | more


class Tests(unittest.TestCase):
    def setUp(self):
        self.db = mongomock.MongoClient().test
        self.catalog = Mock(discovery=self.db.discovery, db=self.db)
        app = Flask(__name__)
        app.testing = True
        limiter = Limiter(get_remote_address, app=app, storage_uri="memory://")

        @app.before_request
        def identity():
            g.username = request.headers.get("User", "asha")

        guests, pool = guest_pages(self.db, self.catalog, limiter)
        occasions, self.mix = occasion_pages(Mock(), self.catalog)
        for api in (guests, occasions, match_pages(self.db, pool, limiter), recap_pages(self.db)):
            app.register_blueprint(api)
        self.client = app.test_client()

    def test_short_moods_are_filled_from_nearby_moods_never_opposite_ones(self):
        self.db.discovery.insert_many([song(i, mood=mood) for i, mood in enumerate(["happy"] * 2 + ["party"] * 20 + ["sad"] * 20)])
        self.db.discovery.insert_one(song(90, mood="party", mood_tags=["party", "sad"]))
        ask = lambda mood: self.client.post("/api/guest/mix", json={"mood": mood, "languages": ["Tamil"]}).json["tracks"]
        for _ in range(3):
            tracks = ask("happy")
            self.assertEqual(len(tracks), 10)
            for track in tracks:
                self.assertNotIn("sad", track["mood_tags"])
                self.assertEqual(track["why"], "Tamil · happy" if "happy" in track["mood_tags"] else "Tamil · party, close to happy")
        self.assertTrue(all("sad" in track["mood_tags"] for track in ask("sad")))

    def test_recap_counts_only_my_month_in_my_time_zone(self):
        entry = lambda who, mood, when: {"username": who, "mood": mood, "timestamp": when}
        self.db.mood_history.insert_many([
            entry("asha", "happy", datetime(2026, 11, 30, 20)),  # already 1 December in India
            entry("asha", "happy", datetime(2026, 12, 1, 9)), entry("asha", "sad", datetime(2026, 12, 5, 9)),
            entry("asha", "calm", datetime(2026, 11, 3, 9)), entry("ravi", "party", datetime(2026, 12, 5, 9)),
            {"username": "asha", "mood": "calm"}])
        self.db.monthly_listening.insert_one({"username": "asha", "month": "2026-12", "plays": 9, "ratings": {"better": 2, "same": -1}})
        play = lambda who, artist, **more: {"username": who, "at": datetime(2026, 12, 2), "track": {"artist_name": artist}, **more}
        self.db.listening.insert_many([play("asha", "One"), play("asha", "One"), play("asha", "Two", rating="better"), play("ravi", "Three")])
        got = self.client.get("/api/recap?month=2026-12&tz=330").json
        self.assertEqual((got["check_ins"], got["days"], got["plays"]), (3, 2, 9))
        self.assertEqual(got["moods"], [["happy", 2], ["sad", 1]])
        self.assertEqual((got["artists"], got["helped"]), (["One", "Two"], ["Two"]))
        self.assertEqual((got["months"], got["ratings"]), (["2026-12", "2026-11"], {"better": 2, "same": 0}))
        self.assertEqual(self.client.get("/api/recap?month=x&tz=x").status_code, 200)

    def test_patterns_need_enough_check_ins_and_a_clear_lead(self):
        monday = datetime(2026, 12, 7, 8)
        rows = [(monday + timedelta(days=d), "calm") for d in range(4)] + [(monday + timedelta(hours=14), "sad")]
        found = {row["when"]: row for row in patterns(rows)}
        self.assertEqual((found["morning"]["mood"], found["morning"]["count"]), ("calm", 4))
        self.assertNotIn("night", found)
        self.assertEqual(patterns([(monday, m) for m in ("calm", "sad", "happy", "party")]), [])

    def test_notes_are_private_and_can_be_removed(self):
        entry = self.db.mood_history.insert_one({"username": "asha", "mood": "sad", "timestamp": datetime.utcnow()}).inserted_id
        write = lambda words, who="asha", key=entry: self.client.post("/api/mood/note", headers={"User": who}, json={"id": str(key), "note": words})
        self.assertEqual(write("mine now", "ravi").status_code, 404)
        self.assertEqual(write("x", key=ObjectId()).status_code, 404)
        self.assertEqual(write("x", key="junk").status_code, 400)
        self.assertFalse(write("  Long day  ").json["support"])
        self.assertEqual(self.db.mood_history.find_one()["note"], "Long day")
        heavy = write("I want to die").json
        self.assertTrue(heavy["support"] and "14416" in heavy["message"])
        write("")
        self.assertNotIn("note", self.db.mood_history.find_one())

    def test_match_shows_a_mood_only_after_both_answer(self):
        self.db.discovery.insert_many([song(i, mood="calm") for i in range(20)] + [song(i, language="Hindi") for i in range(50, 60)])
        self.assertEqual(self.client.post("/api/match", json={"mood": "nope"}).status_code, 400)
        key = self.client.post("/api/match", json={"mood": "sad", "languages": ["Tamil", "Hindi"]}).json["id"]
        waiting = self.client.get("/api/match/" + key)
        self.assertEqual(waiting.json, {"success": True, "waiting": True, "owner": "asha"})
        reply = {"mood": "happy", "languages": ["Tamil"], "name": " Ravi\n"}
        done = self.client.post(f"/api/match/{key}/answer", json=reply).json
        self.assertEqual((done["mood"], done["their_mood"], done["middle"], done["name"]), ("sad", "happy", ["calm"], "Ravi"))
        self.assertTrue(done["tracks"] and all(t["languages"] == ["Tamil"] if "languages" in t else True for t in done["tracks"]))
        self.assertTrue(all(int(t["video_id"][-4:]) < 50 for t in done["tracks"]))
        again = self.client.post(f"/api/match/{key}/answer", json={**reply, "mood": "party", "name": "Eve"}).json
        self.assertEqual((again["name"], again["their_mood"]), ("Ravi", "happy"))
        self.db.mood_matches.update_many({}, {"$set": {"expires": datetime.utcnow() - timedelta(days=1)}})
        self.assertEqual(self.client.get("/api/match/" + key).status_code, 404)
        self.assertEqual(meeting_moods("calm", "calm"), ["calm"])

    def test_festivals_show_near_the_day_and_only_with_enough_songs(self):
        names = lambda day: [row["id"] for row in upcoming(date.fromisoformat(day))]
        self.assertEqual(names("2026-12-19"), [])
        self.assertEqual(names("2026-12-20"), ["christmas"])
        self.assertEqual(names("2026-12-26"), ["christmas"])
        self.assertEqual(names("2026-12-27"), [])
        self.assertIn("navratri", names("2027-09-30"))
        self.assertEqual([row[0] for row in FESTIVALS], sorted(row[0] for row in FESTIVALS))
        self.assertTrue(set(LEAD_DAYS) <= {row[1] for row in FESTIVALS})
        self.db.discovery.insert_many([song(i, "Christmas carol", "Hindi" if i % 2 else "Tamil") for i in range(20)] + [song(99, "Naat")])
        with patch("occasions.today_in_india", return_value=date(2026, 12, 24)):
            got = self.client.get("/api/occasions").json
        self.assertEqual([row["id"] for row in got["festivals"]], ["christmas"])
        self.assertEqual(got["traditions"], [])
        first = self.mix("christmas", ["Tamil"])
        self.assertEqual(len(first), 10)
        self.assertTrue(all(int(t["video_id"][-4:]) % 2 == 0 for t in first))
        rest = self.mix("christmas", ["Tamil"], avoid=[t["file_url"] for t in first])
        self.assertFalse({t["file_url"] for t in first} & {t["file_url"] for t in rest})
        self.assertEqual(self.mix("made-up", []), [])
        self.assertEqual(self.mix(["x"], []), [])

    @patch("occasions.today_in_india", return_value=date(2027, 7, 1))
    def test_collecting_songs_searches_each_tradition_once(self, _today):
        titles = ["Best Buddhist chants", "Top party hits"]
        page = {"items": [{"id": {"playlistId": t}, "snippet": {"title": t}} for t in titles]}
        with patch("youtube_import.youtube_page", return_value=page) as search, patch("regional_catalog.index_playlist") as index:
            for _ in range(6):
                gather(self.catalog)
        self.assertEqual(search.call_count, len(TRADITIONS))
        self.assertEqual([(c.args[3]["snippet"]["title"], c.kwargs["occasion"]) for c in index.call_args_list],
                         [("Best Buddhist chants", "buddhist")])

    @patch("occasions.today_in_india", return_value=date(2027, 1, 2))
    def test_harvest_festivals_are_searched_in_each_region(self, _today):
        self.db.discovery.insert_many([song(i, language="Telugu", occasions=["sankranti"]) for i in range(60)])
        titles = ["Sankranti Songs 2025| Telugu Songs | Pongal Songs |", "Uttarayan Gujarati songs", "Pongal Songs", "Party hits"]
        page = {"items": [{"id": {"playlistId": t}, "snippet": {"title": t}} for t in titles]}
        with patch("youtube_import.youtube_page", return_value=page) as search, patch("regional_catalog.index_playlist") as index:
            gather(self.catalog, limit=6)
        # Plenty of Telugu songs must not stop the search for the other regions
        self.assertEqual([c.kwargs["q"] for c in search.call_args_list][:6], [
            "pongal special songs tamil", "guru gobind singh gurpurab shabad", "sankranti songs kannada",
            "uttarayan songs gujarati", "magh bihu songs assamese", "pongal songs tamil"])
        used = {(c.args[2], c.args[3]["snippet"]["title"], c.kwargs["occasion"]) for c in index.call_args_list}
        self.assertIn(("Gujarati", "Uttarayan Gujarati songs", "sankranti"), used)
        self.assertIn((None, "Pongal Songs", "pongal"), used)
        self.assertNotIn("Party hits", {title for _, title, _ in used})

    def test_songs_voted_out_of_a_mood_stay_out(self):
        self.db.discovery.insert_many([song(i, mood="happy") for i in range(20)])
        self.db.discovery.insert_many([song(i, mood_tags=[], not_moods=["happy"]) for i in range(20, 60)])
        for _ in range(3):
            tracks = self.client.post("/api/guest/mix", json={"mood": "happy", "languages": ["Tamil"]}).json["tracks"]
            self.assertTrue(len(tracks) == 10 and all(t["mood_tags"] == ["happy"] for t in tracks))

        def page(kind, *_args, **_kw):
            if kind == "playlistItems":
                return {"items": [{"contentDetails": {"videoId": f"abcdefg{i:04}"}} for i in (20, 99)]}
            return {"items": [{"id": f"abcdefg{i:04}", "status": {"embeddable": True, "privacyStatus": "public"},
                               "snippet": {"title": "Song", "channelTitle": "A", "categoryId": "10"},
                               "contentDetails": {"duration": "PT4M"}} for i in (20, 99)]}
        playlist = {"id": {"playlistId": "p"}, "snippet": {"title": "Feel good Tamil songs"}}
        with patch("regional_catalog.youtube_page", side_effect=page), \
                patch.object(self.db.discovery, "bulk_write") as write:
            write.return_value.upserted_count = 0
            index_playlist(self.db.discovery, self.catalog, "Tamil", playlist, pages=1, mood="happy")
        added = [row._doc["$addToSet"].get("mood_tags", {}).get("$each", []) for row in write.call_args.args[0]]
        self.assertEqual(added, [[], ["happy"]])


if __name__ == "__main__":
    unittest.main()
