"""Home feed transport, timing and bounded caches of public provider data."""
import gzip
import time
from concurrent.futures import Future
from threading import Lock

from flask import g, request


class SharedReads:
    """Share overlapping public reads. Never use this for a user's feed."""
    def __init__(self, capacity=256):
        self.lock = Lock()
        self.values = {}
        self.pending = {}
        self.capacity = capacity

    def read(self, key, fetch, ttl=1800):
        with self.lock:
            hit = self.values.get(key)
            if hit and hit[0] > time.monotonic():
                return hit[1]
            owner = key not in self.pending
            future = self.pending.setdefault(key, Future())
        if not owner:
            return future.result()
        try:
            value = fetch()
            with self.lock:
                self.values.pop(key, None)
                if len(self.values) >= self.capacity:
                    self.values.pop(next(iter(self.values)))
                self.values[key] = (time.monotonic() + (ttl if value else 15), value)
            future.set_result(value)
            return value
        except Exception as exc:
            future.set_exception(exc)
            raise
        finally:
            with self.lock:
                self.pending.pop(key, None)


def measure(name, fn, *args, **kwargs):
    start = time.perf_counter()
    try:
        return fn(*args, **kwargs)
    finally:
        g.setdefault("timings", {})[name] = (time.perf_counter() - start) * 1000


def transport(app):
    @app.before_request
    def start():
        g.started = time.perf_counter()

    @app.after_request
    def finish(response):
        if request.method != "GET" or request.path not in {
            "/api/health", "/api/profile", "/api/library/home", "/api/music/releases",
            "/api/listening/daily", "/api/library/discover"
        } or response.status_code != 200:
            return response
        # Resource Timing is visible only to the production web origin.
        response.headers["Timing-Allow-Origin"] = "https://echomood-app.vercel.app"
        response.cache_control.no_store = True
        response.vary.add("Accept-Encoding")
        if (request.accept_encodings["gzip"] > 0 and not response.headers.get("Content-Encoding")
                and response.content_length and response.content_length > 1024):
            response.set_data(gzip.compress(response.get_data(), compresslevel=3))
            response.headers["Content-Encoding"] = "gzip"
        metrics = g.get("timings", {})
        metrics["total"] = (time.perf_counter() - g.started) * 1000
        response.headers["Server-Timing"] = ", ".join(f"{k};dur={v:.1f}" for k,v in metrics.items())
        return response


def compact(library):
    # Deduplicate repeated tracks across shelves and reconstruct canonical
    # YouTube links from their IDs on the client.
    indexes, tracks, shelves = {}, [], {}
    for name, rows in library.items():
        ids = []
        for row in rows:
            key = (row.get("file_url"), row.get("track_name"), row.get("artist_name"))
            if key not in indexes:
                slim = dict(row)
                vid = slim.get("video_id")
                if vid and slim.get("file_url") == "https://www.youtube.com/watch?v=" + vid:
                    slim.pop("file_url")
                    if slim.get("cover_url") == "https://i.ytimg.com/vi/" + vid + "/mqdefault.jpg":
                        slim.pop("cover_url")
                if slim.get("preview_url") == slim.get("file_url"):
                    slim.pop("preview_url", None)
                indexes[key] = len(tracks)
                tracks.append(slim)
            ids.append(indexes[key])
        shelves[name] = ids
    return {"songs": tracks, "shelves": shelves}
