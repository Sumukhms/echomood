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


def learned_stages(start, end, records):
    """Count one completed, rated transition per mix, for this listener only."""
    default = journey_stages(start, end)
    if len(default) != 3:
        return default, ""
    scores, seen = {}, set()
    for row in records:
        track = row.get("track", {})
        path = track.get("journey_path") or []
        key = track.get("mix_id")
        if (not key or key in seen or len(path) != 3 or path[0] != start or path[-1] != end
                or track.get("mood") != end or path[1] not in POINTS or path[1] in (start, end, "sad")):
            continue
        seen.add(key)
        scores[path[1]] = scores.get(path[1], 0) + {"better": 1, "worse": -1}.get(row.get("rating"), 0)
    if not scores:
        return default, ""
    best = max(scores, key=scores.get)
    if scores[best] > 0:
        return [start, best, end], "A transition you rated better before."
    if scores.get(default[1], 0) < 0:
        alternatives = [m for m in POINTS if m not in default and m != "sad" and scores.get(m, 0) >= 0]
        if alternatives:
            best = min(alternatives, key=lambda m: distance(POINTS[m], POINTS[start]) + distance(POINTS[m], POINTS[end]))
            return [start, best, end], "Trying a different middle stage after your last ratings."
    return default, ""


def build_journey(collection, start, end, languages, skipped, stages=None):
    stages = stages or journey_stages(start, end)
    criteria = {"matched": True, "mood_tags": {"$in": list(POINTS)}}
    if languages:
        criteria["languages"] = {"$in": languages}
    candidates = list(collection.aggregate([{"$match": criteria}, {"$sample": {"size": 500}}]))
    used = set()
    tracks = []
    for index, stage in enumerate(stages):
        pool = [t for t in candidates if t["video_id"] not in used
                and t["track_name"].casefold() not in skipped[stage] and stage not in (t.get("not_moods") or [])]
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
