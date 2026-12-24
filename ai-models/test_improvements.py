import unittest
from datetime import datetime, timedelta
from unittest.mock import patch

import mongomock
from flask import Flask, g, request
from pymongo import DeleteOne

from party import party_pages
from playback_catalog import PlaybackCatalog, tokens
from regional_catalog import is_song, maintain_catalog, recheck_titles, refresh_catalog, regional_track, song_moods


class CatalogTests(unittest.TestCase):
    def setUp(self):
        self.db = mongomock.MongoClient().test
        self.catalog = PlaybackCatalog(self.db, lambda: "test")
        self.catalog.discovery = self.db.discovery
        self.video = {"id": "ready", "status": {"privacyStatus": "public", "embeddable": True},
            "snippet": {"title": "Kannada melodies", "channelTitle": "Music",
                        "defaultAudioLanguage": "kn-IN", "categoryId": "10"},
            "contentDetails": {"duration": "PT3M"}}

    @patch("regional_catalog.youtube_page")
    def test_refresh(self, page):
        songs = self.db.discovery
        for vid in ("ready", "private", "gone", "new"):
            songs.insert_one(dict(video_id=vid, track_name="old", languages=["Hindi"], mood_tags=["calm"],
                indexed_at=datetime.utcnow()-timedelta(days=1 if vid == "new" else 26)))
        self.db.video_cache.insert_one(dict(key="abc", video_id="gone"))
        page.side_effect = TimeoutError()
        with self.assertRaises(TimeoutError):
            refresh_catalog(self.catalog)
        self.assertEqual(songs.count_documents({}), 4)
        page.side_effect = None
        page.return_value = {"items": [self.video, {**self.video, "id": "private", "status": {}}]}
        # mongomock lacks PyMongo's bulk sort parameter.
        def apply(ops, **kwargs):
            for op in ops:
                if isinstance(op, DeleteOne):
                    songs.delete_one(op._filter)
                else:
                    songs.update_one(op._filter, op._doc)
        with patch.object(songs, "bulk_write", side_effect=apply):
            refresh_catalog(self.catalog)
        self.assertEqual(songs.count_documents({}), 2)
        self.assertEqual(songs.find_one({"video_id": "new"})["track_name"], "old")
        ready = songs.find_one({"video_id": "ready"})
        self.assertEqual(ready["languages"], ["Kannada"])
        self.assertEqual(ready["mood_tags"], ["calm"])
        self.assertEqual(ready["track_name"], "Kannada melodies")
        self.assertFalse(self.db.video_cache.find_one({}))
        self.assertEqual(page.call_count, 2)

    def test_search(self):
        self.db.discovery.insert_one(dict(key="yt:ready", **regional_track(self.video)))
        maintain_catalog(self.catalog)
        self.assertIn("terms_1", self.db.discovery.index_information())
        for q in ("Kan mel", "Kannaada", "melodise"):
            self.assertEqual(self.catalog.browse(q, "", language="Kannada")[2], 1)
        self.assertEqual(self.catalog.browse("Kannada", "", language="Hindi")[2], 0)
        self.assertEqual(tokens("ಕನ್ನಡ ಹಾಡು"), ["ಕನ್ನಡ", "ಹಾಡು"])

    def test_non_songs_are_recognised(self):
        for title in ("Happy Birthday Naina Dialogue | Bangara So Bangaradha Manushya", "@Love - Official Trailer | Ramaraju",
                      "Secret Soldier - Teaser", "Title Song Teaser", "Father Begs for His Bail - Emotional Scene | Tere Ishk Mein",
                      "Happy Birthday, @SomeSinger", "Movie Clip 14 - Emotional Scene", "नई फिल्म का टीज़र", "ಚಿತ್ರದ ಟ್ರೈಲರ್"):
            self.assertFalse(is_song(title), title)
        for title in ("Tum Hi Ho", "Party Promo Song | Thaman S", "Love Scene (Official Audio)", "Happy Birthday To You",
                      "Saami Saami Dance Performance | Pushpa Pre-Release Event", "Title Song with Dialogues | Kannada",
                      "Trailer Song", "Kesariya Lyrical | Brahmastra", "ಹಾಡು | Kannada Movie"):
            self.assertTrue(is_song(title), title)

    def test_names_and_films_are_not_moods(self):
        for title, moods in (
                ("Main Tan Vi Pyar Kardan (Full Video) | Happy Raikoti | Latest Punjabi Song", []),
                ("Yaaran Di Gaddi (Lofi) Happy Raikoti | All In One", ["focused"]),
                ("Lovely FULL VIDEO Song | Shah Rukh Khan | Happy New Year", []),
                ("Sugar Baby X Mascara | Trisha | Alexandra Joy", []),
                ("Punnagaiye - RETRO | Suriya | Karthik Subbaraj", []),
                ("Oh My Dear Brother - Audio Song | Chill Bro", []),
                ("Kuthe Gela | Marathi Lofi Flip | DJ Deepsi", ["focused"]),
                ("All Time Happy - Video Song | Saba Nayagan", ["happy"]),
                ("Baanige Bhoomige Song (Happy) | Shrungara Raja", ["happy"]),
                ("Premakke Premada - Happy Song | Lorry Driver", ["happy"]),
                ("I Think I am in Love - 8K Video Song | Paper Boy", ["romantic"]),
                ("Jeevinchu Prema | Pelli Kanuka | 90s Telugu Sad Love Song", ["sad", "romantic", "nostalgic"]),
                ("Dhare Chumbisi | Deewana Kannada | 90\u2019s Kannada Melody", ["calm", "nostalgic"]),
                ("Pillaa Raa DJ Song - Audio | RX 100", ["party"])):
            self.assertEqual(song_moods(title), moods, title)

    def test_stored_moods_from_names_are_removed(self):
        self.db.discovery.insert_many([
            {"key": "yt:a", "matched": True, "track_name": "Roka | Happy Raikoti | Sad Song", "mood_tags": ["happy", "sad"]},
            {"key": "yt:b", "matched": True, "track_name": "Kesariya", "mood_tags": ["happy"]},  # from a mood playlist
        ])
        recheck_titles(self.catalog)
        tags = {row["key"]: row["mood_tags"] for row in self.db.discovery.find({"track_name": {"$in": ["Roka | Happy Raikoti | Sad Song", "Kesariya"]}})}
        self.assertEqual(tags, {"yt:a": ["sad"], "yt:b": ["happy"]})

    def test_non_songs_are_neither_added_nor_kept(self):
        self.video["snippet"]["title"] = "Big Film - Official Trailer"
        self.assertIsNone(regional_track(self.video))
        self.db.discovery.insert_many([
            {"key": "yt:a", "matched": True, "track_name": "Big Film - Official Trailer"},
            {"key": "yt:b", "matched": True, "track_name": "Real Song"},
            {"key": "teaser|someone", "matched": True, "track_name": "Teaser"},  # a chosen song, not a YouTube title
        ])
        recheck_titles(self.catalog)
        self.assertEqual(set(self.db.discovery.distinct("key", {"matched": True})) & {"yt:a", "yt:b", "teaser|someone"},
                         {"yt:b", "teaser|someone"})
        self.db.discovery.update_one({"key": "yt:a"}, {"$set": {"matched": True}})
        recheck_titles(self.catalog)  # runs once only
        self.assertTrue(self.db.discovery.find_one({"key": "yt:a"})["matched"])


class PartyTests(unittest.TestCase):
    def client(self):
        app = Flask(__name__)
        app.testing = True
        app.register_blueprint(party_pages(self.db))

        @app.before_request
        def auth():
            g.username = request.headers.get("User", "alice")
        return app.test_client()

    def test_room_restart_members_and_expiry(self):
        self.db = mongomock.MongoClient().test
        client = self.client()
        code = client.post("/api/party/create").json["code"]
        self.assertEqual(len(code), 6)

        def post(action, user="alice", **data):
            return client.post("/api/party/"+action, headers={"User": user}, json=dict(code=code, **data))

        self.assertEqual(post("chat", "bob", text="hello").status_code, 403)
        post("join", "bob")
        post("add", "bob", track={"track_name": "New song"})
        post("upvote", track_index=0)
        post("sync", current_time=15, is_playing=True)
        post("chat", "bob", username="alice", text="hi")
        client = self.client()
        room = post("sync", "bob", current_time=30).json["session"]
        self.assertEqual(room["messages"][0]["username"], "bob")
        self.assertEqual(room["current_time"], 15)
        self.assertEqual(room["queue"][0]["upvotes"], 1)
        self.assertEqual(post("join").json["session"]["host"], "alice")
        self.db.party_rooms.update_one({}, {"$set": {"expires": datetime.utcnow()-timedelta(seconds=1)}})
        self.assertEqual(post("join").status_code, 404)
