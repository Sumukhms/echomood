import unittest
from unittest.mock import Mock, patch

from mood_journey import build_journey, journey_stages
import mongomock

from regional_catalog import gather_happy, happy_playlist, index_playlist, tags_for


class RegionalMusicTests(unittest.TestCase):
    def test_learned_stages(self):
        from mood_journey import learned_stages
        row = {"rating": "worse", "track": {"journey_path": ["sad", "calm", "happy"],
               "mix_id": "a", "mood": "happy"}}
        self.assertNotEqual(learned_stages("sad", "happy", [row])[0][1], "calm")
        self.assertEqual(learned_stages("sad", "happy", [row, row, {**row, "rating":"better",
                         "track": {**row["track"], "mix_id":"b"}}])[0][1], "calm")
        self.assertEqual(learned_stages("sad", "happy", [{**row, "rating":"better",
                         "track": {**row["track"], "journey_path":["sad","focused","happy"]}}])[0][1], "focused")

    @patch("regional_catalog.youtube_page")
    def test_small_language_import(self, page):
        video = {"id": "ok", "status": {"privacyStatus": "public", "embeddable": True},
                 "snippet": {"categoryId": "10", "title": "Tulu Song", "channelTitle": "Artist"},
                 "contentDetails": {"duration": "PT3M15S"}}
        videos = [video, {**video, "id": "bad", "snippet": {**video["snippet"], "defaultAudioLanguage": "hi"}}]
        page.side_effect = [{"items": [{"contentDetails": {"videoId": v["id"]}} for v in videos]}, {"items": videos}]
        collection = Mock(**{"find.return_value": []})
        collection.bulk_write.return_value.upserted_count = 1
        progress = mongomock.MongoClient().test.checkpoints
        playlist = {"id":{"playlistId":"abc"}, "snippet":{"title":""}}
        index_playlist(collection, "test", None, playlist, focus="Tulu", checkpoint=progress)
        self.assertEqual(len(collection.bulk_write.call_args.args[0]), 1)
        self.assertTrue(progress.find_one({"_id":"Tulu:abc"})["finished"])
        self.assertEqual(page.call_args_list[0].kwargs["playlistId"], "abc")

    def test_video_eligibility(self):
        from regional_catalog import regional_track
        video = dict(id="abcdefghijk", status=dict(privacyStatus="public", embeddable=True),
                     snippet=dict(title="Beautiful melody", channelTitle="Band", categoryId="10"),
                     contentDetails=dict(duration="PT3M"))
        self.assertIsNotNone(regional_track(video))
        video["status"]["uploadStatus"] = "failed"
        self.assertIsNone(regional_track(video))
        video["status"]["uploadStatus"] = "processed"
        video["contentDetails"]["contentRating"] = {"ytRating":"ytAgeRestricted"}
        self.assertIsNone(regional_track(video))

    def test_journey_sequence_skips_and_language(self):
        collection = Mock(**{"find.return_value": []})
        stages = journey_stages("sad", "happy")
        self.assertEqual(stages, ["sad", "calm", "happy"])
        collection.aggregate.return_value = [
            {"track_name": f"{mood} {i}", "video_id": f"{mood}{i}", "artist_name": str(i),
             "cover_url": "", "file_url": f"/{mood}{i}", "mood_tags": [mood]}
            for mood in stages for i in range(4)
        ]
        tracks = build_journey(collection, "sad", "happy", ["Kannada"],
                               {"sad": {"sad 0"}, "calm": set(), "happy": set()})
        criteria = collection.aggregate.call_args.args[0][0]["$match"]
        self.assertEqual(criteria["languages"], {"$in": ["Kannada"]})
        self.assertEqual(len({t["video_id"] for t in tracks}), 9)
        self.assertEqual([t["mood"] for t in tracks], [m for m in stages for _ in range(3)])
        self.assertNotIn("sad 0", [t["track_name"] for t in tracks])

    def test_only_real_happy_playlists_are_used(self):
        # Titles from YouTube's own results
        for title, language, wanted in (
                ("Happy Mood Songs (Hindi)", "Hindi", True), ("Feel Good Bollywood Songs! 🤍", "Hindi", True),
                ("Long Drive - Upbeat Hindi Car Songs", "Hindi", True), ("90s Happy Songs: Tamil", "Tamil", True),
                ("Peppy Tamil Songs", "Tamil", True), ("Feelin' Good: Punjabi", "Punjabi", True),
                ("Mood Booster: Punjabi Vibes Only 😎", "Punjabi", True),
                ("Happy Raikoti Songs Collection | Best Punjabi Songs by Happy Raikoti", "Punjabi", False),
                ("Best Hindi Birthday Songs", "Hindi", False), ("Feel good bollywood songs", "Punjabi", False),
                ("Happy Hindi and Punjabi Songs", "Hindi", False), ("soulful punjabi songs", "Punjabi", False),
                ("Happy New Year Hindi Movie Songs", "Hindi", False)):
            self.assertEqual(happy_playlist(title, language), wanted, title)

    def test_happy_songs_are_gathered_once_for_the_main_languages_first(self):
        db = mongomock.MongoClient().test
        catalog = Mock(discovery=db.discovery, db=db)
        page = {"items": [{"id": {"playlistId": "p"}, "snippet": {"title": "Tamil Feel Good Songs"}}]}
        with patch("regional_catalog.youtube_page", return_value=page) as search, \
                patch("regional_catalog.index_playlist", return_value=1) as index:
            gather_happy(catalog)
            self.assertEqual([c.kwargs["q"] for c in search.call_args_list],
                             ["Hindi feel good songs", "Tamil feel good songs", "Punjabi feel good songs"])
            self.assertEqual([(c.args[2], c.kwargs["mood"]) for c in index.call_args_list], [("Tamil", "happy")])
            db.discovery.insert_many([{"matched": True, "languages": ["Kannada"], "mood_tags": ["happy"]} for _ in range(100)])
            search.reset_mock()
            gather_happy(catalog)
            self.assertNotIn("Kannada feel good songs", [c.kwargs["q"] for c in search.call_args_list])
            self.assertEqual(search.call_count, 3)

    @patch("regional_catalog.youtube_page")
    def test_happy_playlist_marks_songs_unless_the_title_disagrees(self, page):
        def video(name, title):
            return {"id": name, "status": {"privacyStatus": "public", "embeddable": True}, "contentDetails": {"duration": "PT3M"},
                    "snippet": {"categoryId": "10", "title": title, "channelTitle": "Artist"}}
        videos = [video("a", "Plain Name"), video("b", "Tune | Romantic Song"), video("c", "Tune | Sad Song")]
        page.side_effect = [{"items": [{"contentDetails": {"videoId": v["id"]}} for v in videos]}, {"items": videos}]
        collection = Mock(**{"find.return_value": []})
        collection.bulk_write.return_value.upserted_count = 3
        index_playlist(collection, "test", "Tamil", {"id": {"playlistId": "p"}, "snippet": {"title": "Peppy Tamil Songs"}}, mood="happy")
        tags = [write._doc["$addToSet"]["mood_tags"]["$each"] for write in collection.bulk_write.call_args.args[0]]
        self.assertEqual(tags, [["happy"], ["romantic", "happy"], ["sad"]])

    @patch("regional_catalog.youtube_page")
    def test_region_and_duration_filters(self, page):
        collection = Mock(**{"find.return_value": []})
        collection.bulk_write.return_value.upserted_count = 1
        video = {"id": "music", "status": {"privacyStatus": "public", "embeddable": True},
                 "snippet": {"categoryId": "10", "title": "Song", "channelTitle": "Artist"},
                 "contentDetails": {"duration": "PT3M15S"}}
        videos = [video, {**video, "id": "short", "contentDetails": {"duration": "PT15S"}},
                  {**video, "id": "blocked", "contentDetails": {
                      "duration": "PT2M", "regionRestriction": {"blocked": ["IN"]}}}]
        page.side_effect = [{"items": [{"contentDetails": {"videoId": v["id"]}} for v in videos]},
                            {"items": videos}]
        playlist = {"id": {"playlistId": "list"}, "snippet": {"title": "Kannada melodies"}}
        index_playlist(collection, "test", "Kannada", playlist)
        self.assertEqual(len(collection.bulk_write.call_args.args[0]), 1)
        self.assertEqual(tags_for("Kannada melodies"), ["calm"])
