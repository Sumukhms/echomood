import gzip
import unittest
from concurrent.futures import ThreadPoolExecutor
from threading import Event
from unittest.mock import Mock
from flask import Flask
from home_speed import SharedReads, compact, transport


class HomeSpeedTests(unittest.TestCase):
    def test_shared_reads(self):
        cache = SharedReads(1)
        started, release = Event(), Event()

        def fetch():
            started.set()
            self.assertTrue(release.wait(3))
            return [1]

        loader = Mock(side_effect=fetch)
        with ThreadPoolExecutor(2) as pool:
            first = pool.submit(cache.read, "a", loader)
            self.assertTrue(started.wait(2))
            second = pool.submit(cache.read, "a", loader)
            release.set()
            self.assertEqual(first.result(), second.result())
        loader.assert_called_once()
        cache.read("b", lambda: [2])
        self.assertEqual(cache.read("a", lambda: [3], ttl=-1), [3])
        self.assertEqual(cache.read("a", lambda: [4]), [4])

    def test_retry_failed_read(self):
        cache = SharedReads()
        with self.assertRaises(ValueError):
            cache.read("a", Mock(side_effect=ValueError))
        self.assertEqual(cache.read("a", lambda: [1]), [1])

    def test_transport(self):
        app = Flask(__name__)
        transport(app)
        path = "/api/library/home"
        app.add_url_rule(path, "home", lambda: "x"*3000)
        client = app.test_client()
        plain = client.get(path, headers={"Accept-Encoding": "gzip;q=0"})
        compressed = client.get(path, headers={"Accept-Encoding": "gzip"})
        self.assertEqual(gzip.decompress(compressed.data), plain.data)
        self.assertIn("Accept-Encoding", compressed.vary)
        self.assertEqual(compressed.headers["Timing-Allow-Origin"], "https://echomood-app.vercel.app")
        self.assertTrue(compressed.cache_control.no_store)
        self.assertIn("total;dur=", compressed.headers["Server-Timing"])

    def test_compact_keeps_original_intact(self):
        track = dict(video_id="123", file_url="https://www.youtube.com/watch?v=123")
        data = compact({"one": [track], "two": [track]})
        self.assertEqual(data["songs"], [{"video_id": "123"}])
        self.assertEqual(data["shelves"], {"one": [0], "two": [0]})
        self.assertIn("file_url", track)
