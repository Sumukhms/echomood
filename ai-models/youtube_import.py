"""Import playlist references through the YouTube Data API."""
import re
from urllib.parse import parse_qs, urlsplit

import requests
import threading
from playback_catalog import QuotaExhausted


_http = threading.local()


def playlist_id(value):
    try:
        url = urlsplit(value.strip())
    except ValueError:
        return None
    if url.scheme != "https" or url.hostname not in {
        "youtube.com", "www.youtube.com", "m.youtube.com", "music.youtube.com", "youtu.be",
    }:
        return None
    identifier = parse_qs(url.query).get("list", [""])[0]
    return identifier if re.fullmatch(r"[A-Za-z0-9_-]{10,100}", identifier) else None


def youtube_page(resource, catalog, *, background=True, **params):
    if resource not in {"search", "channels", "playlists", "playlistItems", "videos"}:
        raise ValueError("Unbudgeted YouTube resource")
    key = catalog.api_key_fn()
    if not key:
        raise ValueError("Missing YouTube key")
    reserve = catalog.reserve_search if resource == "search" else catalog.reserve_list
    if not hasattr(_http, "session"):
        _http.session = requests.Session()
    for attempt in range(3):
        if not reserve(background=background):
            raise QuotaExhausted(resource)
        try:
            response = _http.session.get(
                f"https://www.googleapis.com/youtube/v3/{resource}",
                params={"key": key, "maxResults": 50, **params}, timeout=(5, 15),
            )
            break
        except (requests.Timeout, requests.ConnectionError):
            if attempt == 2 or resource == "search":
                raise
    response.raise_for_status()
    return response.json()


def import_tracks(identifier, catalog, mood):
    tracks = []
    seen = set()
    page_token = None
    for _ in range(4):
        page = youtube_page("playlistItems", catalog, background=False, part="contentDetails",
                            playlistId=identifier, pageToken=page_token)
        ids = []
        for item in page.get("items", []):
            video = item.get("contentDetails", {}).get("videoId")
            if video and video not in seen:
                ids.append(video)
                seen.add(video)
        if ids:
            videos = youtube_page("videos", catalog, background=False, part="snippet,status", id=",".join(ids))
            by_id = {video["id"]: video for video in videos.get("items", [])}
            for video_id in ids:
                video = by_id.get(video_id, {})
                status = video.get("status", {})
                if not status.get("embeddable") or status.get("privacyStatus") != "public":
                    continue
                snippet = video["snippet"]
                images = snippet.get("thumbnails", {})
                image = images.get("medium") or images.get("default") or {}
                tracks.append({
                    "track_name": snippet["title"],
                    "artist_name": snippet.get("channelTitle", "YouTube"),
                    "file_url": f"https://www.youtube.com/watch?v={video_id}",
                    "cover_url": image.get("url", ""),
                    "mood_tags": [mood] if mood else [],
                })
        page_token = page.get("nextPageToken")
        if not page_token:
            break
    return tracks
