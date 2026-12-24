"""Sequence regional music by energy and emotional tone."""
import random

POINTS = {
    "sad": (2, 1), "sleepy": (0, 4), "calm": (2, 6), "focused": (4, 5),
    "nostalgic": (4, 3), "romantic": (4, 7), "happy": (6, 9),
    "energetic": (9, 6), "party": (10, 9),
}


def distance(a, b):
    return sum((x-y)**2 for x, y in zip(a, b))


def nearby(mood):
    """Moods close enough to fill in when a language has few songs for this one, nearest first. Sad is only ever asked for."""
    gaps = {other: distance(POINTS[mood], point) for other, point in POINTS.items() if other not in (mood, "sad")}
    return sorted((other for other, gap in gaps.items() if gap <= 18), key=gaps.get)


def opposite(mood):
    return [other for other, point in POINTS.items() if distance(POINTS[mood], point) > 40]


def fit(mood, tags):
    """1 for the mood itself, 0.5 for one nearby, 0 when unknown, -0.5 for an opposite mood."""
    tags = set(tags or [])
    if mood in tags:
        return 1
    if mood not in POINTS or not tags:
        return 0
    if tags & set(opposite(mood)):
        return -0.5
    return 0.5 if tags & set(nearby(mood)) else 0


def journey_stages(start, end):
    midpoint = [(x+y)/2 for x, y in zip(POINTS[start], POINTS[end])]
    bridge = min((m for m in POINTS if m not in (start, end)),
                 key=lambda m: distance(POINTS[m], midpoint))
    if {start, end} == {"sad", "happy"}:
        bridge = "calm"
    if distance(POINTS[start], POINTS[end]) <= 10:
        return [start, end]
    return [start, bridge, end]


def build_journey(collection, start, end, languages, skipped):
    stages = journey_stages(start, end)
    criteria = {"matched": True, "mood_tags": {"$in": list(POINTS)}}
    if languages:
        criteria["languages"] = {"$in": languages}
    candidates = list(collection.aggregate([{"$match": criteria}, {"$sample": {"size": 500}}]))
    used = set()
    tracks = []
    for index, stage in enumerate(stages):
        pool = [t for t in candidates if t["video_id"] not in used
                and t["track_name"].casefold() not in skipped[stage]]
        # Keep enough tracks for the destination even in a small language catalog.
        stages_left = len(stages) - index
        stage_size = min(3, max(1, len(pool) // stages_left))
        random.shuffle(pool)
        pool.sort(key=lambda t: min(distance(POINTS[stage], POINTS[tag])
                                    for tag in t["mood_tags"] if tag in POINTS))
        selected = []
        artists = set()
        for track in pool:
            if track["artist_name"] not in artists:
                selected.append(track)
                artists.add(track["artist_name"])
            if len(selected) == stage_size:
                break
        selected.extend([t for t in pool if t not in selected][:stage_size-len(selected)])
        if not selected:
            return []
        for track in selected:
            used.add(track["video_id"])
            item = {k: track[k] for k in ("track_name", "artist_name", "cover_url", "file_url", "video_id", "mood_tags")}
            tracks.append({**item, "mood": stage, "journey_stage": stage})
    return tracks
