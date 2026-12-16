import unittest
from unittest.mock import Mock, patch

from mood_journey import build_journey, journey_stages
from regional_catalog import index_playlist, tags_for


class RegionalMusicTests(unittest.TestCase):
    def test_journey_sequence_skips_and_language(self):
        collection = Mock()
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

    @patch("regional_catalog.youtube_page")
    def test_region_and_duration_filters(self, page):
        collection = Mock()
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
