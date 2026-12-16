import unittest
from unittest import mock

from mongita import MongitaClientMemory

import playback_catalog
from playback_catalog import PlaybackCatalog, song_key


class FakeResp:
    def __init__(self, status, items):
        self.status_code, self._items = status, items

    def json(self):
        return {"items": self._items}

    def raise_for_status(self):
        pass


def video(vid):
    return [{"id": {"videoId": vid}, "snippet": {"title": vid}}]


class PlaybackCatalogTests(unittest.TestCase):
    def setUp(self):
        self.db = MongitaClientMemory()["echomood_test"]
        self.cat = PlaybackCatalog(self.db, lambda: "key", daily_limit=10, user_reserve=4, prefill_batch=3)
        self.calls = []
        self.answer = {}

        def fake_get(url, params=None, timeout=None):
            self.calls.append(params["q"])
            name = params["q"].split(" ")[0]
            if name == "Quota":
                return FakeResp(403, [])
            return FakeResp(200, video(self.answer[name]) if self.answer.get(name) else [])

        patcher = mock.patch.object(playback_catalog.requests, "get", side_effect=fake_get)
        patcher.start()
        self.addCleanup(patcher.stop)

    def test_resolve_caches_hits_and_misses(self):
        self.answer["Hit"] = "VID1"
        self.assertEqual(self.cat.resolve("Hit", "A")["video_id"], "VID1")
        self.assertTrue(self.cat.resolve("hit!", "a")["cached"])
        self.assertEqual(self.cat.resolve("Miss", "B")["reason"], "not_found")
        self.assertEqual(self.cat.resolve("Miss", "B")["reason"], "not_found")
        self.assertEqual(len(self.calls), 2)
        self.assertEqual(self.cat.searches_today(), 2)

    def test_player_prefetch_preserves_manual_searches(self):
        for i in range(6):
            self.cat.resolve(f"Prefetch{i}", "X", background=True)
        self.assertEqual(self.cat.resolve("Manual", "X", background=True)["reason"], "quota")
        self.answer["Manual"] = "VID2"
        self.assertEqual(self.cat.resolve("Manual", "X")["video_id"], "VID2")

    def test_daily_budget_stops_searches(self):
        for i in range(10):
            self.cat.resolve(f"Song{i}", "X")
        self.assertEqual(self.cat.resolve("Another", "X")["reason"], "quota")
        self.assertEqual(len(self.calls), 10)

    def test_quota_error_not_cached(self):
        self.assertEqual(self.cat.resolve("Quota", "X")["reason"], "quota")
        self.assertIsNone(self.cat._cached([song_key("Quota", "X")]).get(song_key("Quota", "X")))

    def test_prepare_orders_ready_first_and_drops_misses(self):
        self.answer["Ready"] = "VID2"
        self.cat.resolve("Ready", "A")
        self.cat.resolve("Gone", "B")
        tracks = [{"track_name": "New", "artist_name": "C"}, {"track_name": "Gone", "artist_name": "B"},
                  {"track_name": "Ready", "artist_name": "A"}]
        out = self.cat.prepare(tracks)
        self.assertEqual([t["track_name"] for t in out], ["Ready", "New"])
        self.assertTrue(out[0]["playable"])

    def test_prefill_uses_only_background_budget(self):
        tracks = [{"track_name": f"Shown{i}", "artist_name": "Z"} for i in range(20)]
        self.cat.prepare(tracks)
        for _ in range(10):
            self.cat.prefill_once()
        # 10/day with 4 reserved for live plays: background stops at 6
        self.assertEqual(self.cat.searches_today(), 6)
        self.assertEqual(self.cat.resolve("Live", "P")["reason"], "not_found")  # reserve still usable
        self.assertEqual(self.cat.searches_today(), 7)


if __name__ == "__main__":
    unittest.main()
