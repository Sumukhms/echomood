"""Conservative, CPU-only inference from music descriptors, never listener data."""
import re
import unicodedata
from collections import Counter
from datetime import datetime
from pymongo import UpdateOne

VERSION = "title-v1"
CUES = {
    "sad": "sad song|sad version|sad songs|heartbreak|heartbroken|break up|breakup|heart touching|tearful|bewafa|bewafai|dard bhare|dukhi song|viraha geethe|दर्द भरे|बेवफा|दुख भरे|ವಿರಹ ಗೀತೆ|சோக பாடல்|విరహ గీతం|বিরহের গান",
    "happy": "feel good|feelgood|upbeat|cheerful|peppy|happy version|happy song|khushi ke geet|खुशी के गीत|ಸಂತೋಷದ ಹಾಡು",
    "calm": "relaxing|relaxation|meditation|meditative|peaceful|soothing|chillout|chill out|unwind|ambient|soft melody|sukoon|शांत संगीत|ಧ್ಯಾನ ಸಂಗೀತ|தியான இசை",
    "focused": "study music|focus music|study beats|concentration|lofi beats|lo fi beats|instrumental|piano cover|flute cover|वाद्य संगीत",
    "sleepy": "lullaby|lullabies|sleep music|deep sleep|bedtime|lori song|thaalattu|thalattu|jogula|ಲಾಲಿ ಹಾಡು|ಲಾಲಿ ಗೀತೆ|लोरी|தாலாட்டு|జోలపాట|താരാട്ട്|ঘুম পাড়ানি",
    "romantic": "romantic|romance song|love song|love songs|love duet|romantic duet|pyar bhara|prem geet|kadhal song|प्रेम गीत|रोमांटिक|ಪ್ರೀತಿಯ ಹಾಡು|ಪ್ರೇಮ ಗೀತೆ|காதல் பாடல்|ప్రేమ గీతం|প্রেমের গান|പ്രണയ ഗാനം",
    "nostalgic": "evergreen|old is gold|golden oldies|retro hits|retro song|old songs|old song|classic hits|80s hits|90s hits|पुराने गाने|ಹಳೆಯ ಹಾಡು|பழைய பாடல்",
    "energetic": "workout|motivational|motivation song|gym music|gym song|high energy|power anthem|running music|pump up|hype song|जोश भरे",
    "party": "party song|party mix|dance hit|dance hits|dance song|club mix|dj mix|dj remix|remix|dancehall|garba|dandiya|bhangra|kuthu song|डांस गीत|डीजे रीमिक्स|ಭರ್ಜರಿ ಡ್ಯಾನ್ಸ್",
}
PATTERNS = {m: re.compile(r"(?:^| )(?:" + words + r")(?= |$)") for m, words in CUES.items()}
IGNORE = re.compile(r"\b(?:happy birthday|happy new year|happy singh|happy raikoti|sadhu|happy days|happy raj|happy anniversary)\b")


def infer(title):
    raw = unicodedata.normalize("NFC", title or "").casefold()
    # Preserve combining marks used by Indic scripts.
    text = " ".join("".join(c if c.isalnum() or unicodedata.category(c).startswith("M")
                            else " " for c in raw).split())
    text = IGNORE.sub(" ", text)
    matches = [m for m, pattern in PATTERNS.items() if pattern.search(text)]
    if len(matches) == 1:
        return matches
    if set(matches) in ({"calm", "sleepy"}, {"energetic", "party"}, {"calm", "focused"}):
        return matches
    return []


# Playlist tags also correlate with artists and film names. Only learn
# associations for vocabulary that actually describes music.
STYLE = {
    "party": "dance remix clubbing bhangra dancehall nightclub disco garba dandiya kuthu edm trance",
    "romantic": "romantic romance ballad duet",
    "sad": "heartbroken heartbreak breakup bewafa bewafai tearful sorrow melancholy",
    "nostalgic": "retro evergreen oldies nostalgic throwback goldenhits",
    "calm": "chill relaxing soothing calm peaceful ambient meditation chillout",
    "sleepy": "sleep lullaby lullabies bedtime sleepy",
    "focused": "lofi study instrumental piano focus",
    "energetic": "energetic workout motivational fitness",
    "happy": "peppy cheerful upbeat joyful",
}


def learn(rows):
    """Require support across publishers and an independent title holdout."""
    from playback_catalog import tokens
    import zlib
    from collections import defaultdict
    votes, publishers, support = defaultdict(Counter), defaultdict(set), Counter()
    holdout = []
    for row in rows:
        words = [w for w in tokens(row["track_name"]) if len(w) >= 4 and not w.isnumeric()]
        if not words:
            continue
        tags = set(row["mood_tags"]) & CUES.keys()
        if not tags:
            continue
        if zlib.crc32(row["track_name"].casefold().encode()) % 5 == 0:
            holdout.append((words, tags))
            continue
        for word in words:
            votes[word].update(tags)
            support[word] += 1
            publishers[word].add(row.get("channel_id"))
    rules = {}
    for word, counts in votes.items():
        mood, n = counts.most_common(1)[0]
        if word in STYLE[mood].split() and n >= 12 and n / support[word] >= .85 and len(publishers[word]) >= 4:
            rules[word] = mood
    checks = Counter()
    hits = Counter()
    for words, tags in holdout:
        for word in words:
            if word in rules:
                checks[word] += 1
                hits[word] += rules[word] in tags
    return {w: mood for w, mood in rules.items() if checks[w] >= 4 and hits[w]/checks[w] >= .8}


def predict(title, rules):
    from playback_catalog import tokens
    explicit = infer(title)
    if explicit:
        return explicit, VERSION
    if IGNORE.search(title.casefold()):
        return [], ""
    votes = {rules[w] for w in tokens(title) if w in rules}
    return (list(votes), "consensus-v1") if len(votes) == 1 else ([], "")


def classify(db, apply=False, limit=0, since=None):
    from regional_catalog import recent_filter
    songs = db.discovery
    query = {**recent_filter(), "key": {"$regex": "^yt:"}, "mood_tags.0": {"$exists": False},
             "not_moods.0": {"$exists": False}}  # listeners corrected these, so don't guess again
    if since:
        query["indexed_at"] = {"$gte": since}
    training = {**recent_filter(), "mood_tags.0": {"$exists": True}, "mood_source": {"$exists": False}}
    rules = learn(songs.find(training, {"track_name": 1, "channel_id": 1, "mood_tags": 1}).batch_size(1000))
    started = datetime.utcnow()
    stats = Counter(rules=len(rules), updated=0)
    ops = []

    def flush():
        if ops:
            stats["updated"] += songs.bulk_write(ops, ordered=False).modified_count
            ops.clear()

    cursor = songs.find(query, {"track_name": 1}).batch_size(1000).limit(limit)
    for row in cursor:
        stats["scanned"] += 1
        moods, source = predict(row["track_name"], rules)
        if not moods:
            stats["uncertain"] += 1
            continue
        stats["inferred"] += 1
        stats.update(moods)
        stats[source] += 1
        if apply:
            ops.append(UpdateOne({"_id": row["_id"], "track_name": row["track_name"],
                                  "matched": True, "mood_tags.0": {"$exists": False}},
                                 {"$set": {"mood_tags": moods, "mood_source": source}}))
            if len(ops) >= 400:
                flush()
    flush()
    if apply:
        db.regional_progress.update_one({"_id": "mood_scan"},
            {"$set": {"at": started, "version": VERSION, "stats": dict(stats)}}, upsert=True)
    return dict(stats), rules
