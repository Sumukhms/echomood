"""Provider metadata for album, artist and recent release views."""
from datetime import datetime, timedelta, timezone

import requests
from flask import Blueprint, jsonify, request
from pymongo import MongoClient


def cover(row):
    return row.get("artworkUrl100", "").replace("100x100bb", "600x600bb")


def album(row):
    return {"id": row["collectionId"], "name": row["collectionName"],
            "artist": row["artistName"], "artistId": row.get("artistId"),
            "date": row.get("releaseDate", "")[:10], "cover": cover(row)}


def songs(rows):
    tracks = []
    for row in rows:
        if not row.get("trackName") or not row.get("trackId"):
            continue
        url = row.get("previewUrl") or row.get("trackViewUrl")
        if url:
            tracks.append({"track_name": row["trackName"], "artist_name": row["artistName"],
                           "artist_id": row.get("artistId"), "album_id": row.get("collectionId"),
                           "cover_url": cover(row), "file_url": url, "source": "iTunes",
                           "disc": row.get("discNumber", 1), "number": row.get("trackNumber", 0)})
    return tracks


def pages(manager):
    api = Blueprint("music_pages", __name__, url_prefix="/api/music")
    cache = manager.db["music_metadata"] if isinstance(manager.client, MongoClient) else None
    if cache is not None:
        cache.create_index("expires", expireAfterSeconds=0)

    def fetch(key, url, **params):
        now = datetime.now(timezone.utc)
        if cache is not None:
            hit = cache.find_one({"_id": key, "expires": {"$gt": now}})
            if hit:
                return hit["data"]
        response = requests.get(url, params=params, timeout=(8, 15))
        response.raise_for_status()
        data = response.json()
        if cache is not None:
            cache.replace_one({"_id": key}, {"_id": key, "data": data,
                              "expires": now + timedelta(hours=6)}, upsert=True)
        return data

    def lookup(identifier, entity):
        return fetch(f"{identifier}:{entity}", "https://itunes.apple.com/lookup",
                     id=identifier, entity=entity, country="IN", limit=200)["results"]

    @api.errorhandler(requests.RequestException)
    def failed(_):
        return jsonify(message="Music details are temporarily unavailable."), 503

    @api.get("/releases")
    def releases():
        try:
            data = fetch("india-albums", "https://rss.marketingtools.apple.com/api/v2/in/music/most-played/50/albums.json")
        except requests.RequestException:
            feed = fetch("india-backup", "https://itunes.apple.com/in/rss/topalbums/limit=50/json")
            results = [{"id": item["id"]["attributes"]["im:id"], "name": item["im:name"]["label"],
                        "artist": item["im:artist"]["label"], "date": item["im:releaseDate"]["label"][:10],
                        "cover": item["im:image"][-1]["label"]}
                       for item in feed["feed"]["entry"]]
            return jsonify(albums=sorted(results, key=lambda a: a["date"], reverse=True))
        results = [{"name": a["name"], "id": a["id"], "artist": a["artistName"],
                    "artistId": a.get("artistId"), "date": a["releaseDate"], "cover": cover(a)}
                   for a in data["feed"]["results"] if a.get("releaseDate")]
        return jsonify(albums=sorted(results, key=lambda a: a["date"], reverse=True))

    @api.get("/album/<int:identifier>")
    def album_page(identifier):
        rows = lookup(identifier, "song")
        if not rows or not rows[0].get("collectionId"):
            return jsonify(message="Album unavailable in this region."), 404
        tracks = sorted(songs(rows), key=lambda t: (t["disc"], t["number"]))
        return jsonify(**album(rows[0]), tracks=tracks)

    @api.get("/artist")
    def artist_page():
        identifier = request.args.get("id", type=int)
        if not identifier:
            name = request.args.get("name", "").strip()[:100]
            if not name:
                return jsonify(message="Choose an artist."), 400
            rows = fetch("artist:" + name.casefold(), "https://itunes.apple.com/search",
                         term=name, entity="musicArtist", country="IN", limit=8)["results"]
            if not rows:
                return jsonify(message="Artist unavailable in this region."), 404
            match = next((a for a in rows if a["artistName"].casefold() == name.casefold()), rows[0])
            identifier = match["artistId"]
        rows = lookup(identifier, "album")
        if not rows:
            return jsonify(message="Artist unavailable in this region."), 404
        albums = [album(a) for a in rows if a.get("collectionId")]
        tracks = songs(lookup(identifier, "song"))[:20]
        return jsonify(id=identifier, name=rows[0]["artistName"], tracks=tracks,
                       albums=sorted(albums, key=lambda a: a["date"], reverse=True))
    return api
