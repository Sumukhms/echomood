import unittest
from unittest.mock import Mock, patch

import mongomock
import requests

from playback_catalog import PlaybackCatalog, QuotaExhausted
from youtube_import import youtube_page, import_tracks


@patch("youtube_import._http")
class BudgetTests(unittest.TestCase):
    def setUp(self):
        self.db = mongomock.MongoClient().test
        self.cat = PlaybackCatalog(self.db, lambda: "test")
        self.cat.discovery = self.db.discovery
        self.day = self.cat._quota_day()
        self.db.youtube_usage.insert_one({"day": self.day, "count": 54})

    def test_separate_allowances_and_old_records(self, http):
        youtube_page("search", self.cat)
        with self.assertRaises(QuotaExhausted):
            youtube_page("search", self.cat)
        self.assertEqual(self.cat.searches_today(), 55)
        self.assertTrue(self.cat.reserve_search(False))
        youtube_page("channels", self.cat)
        self.assertEqual(self.db.youtube_usage.find_one()["list_units"], 1)
        self.assertEqual(http.session.get.call_count, 2)

    def test_retry_stops_before_reserved_capacity(self, http):
        self.db.youtube_usage.update_one({}, {"$set": {"list_units": 5499}})
        http.session.get.side_effect = requests.Timeout()
        with self.assertRaises(QuotaExhausted):
            youtube_page("videos", self.cat)
        self.assertEqual(http.session.get.call_count, 1)
        http.session.get.side_effect = None
        http.session.get.return_value.json.return_value = {"items": []}
        self.assertEqual(import_tracks("playlist", self.cat, "happy"), [])
        self.assertEqual(self.db.youtube_usage.find_one()["list_units"], 5501)

    def test_new_day_and_hard_limits(self, http):
        self.db.youtube_usage.update_one({}, {"$set": {"list_units": 9000, "count": 90}})
        for resource in ("playlists", "search"):
            with self.assertRaises(QuotaExhausted):
                youtube_page(resource, self.cat, background=False)
        http.session.get.assert_not_called()
        self.cat._quota_day = Mock(return_value="next-day")
        youtube_page("playlistItems", self.cat)
        self.assertEqual(self.cat.searches_today(), 0)
