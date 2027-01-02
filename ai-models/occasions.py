"""Festival mixes, and devotional music people choose for themselves.

Every tradition is offered the same way to everyone. Nothing here looks at or records what a
person's religion might be, and mourning days (such as Muharram and Good Friday) are left out.
"""
import time
from collections import Counter
from datetime import date, datetime, timedelta
from random import shuffle

from flask import Blueprint, jsonify

ENOUGH = 8         # fewer songs than this and the mix isn't offered
CACHE_SECONDS = 600
INDIA = timedelta(hours=5, minutes=30)

# id: (name, emoji, title words, search used once to find playlists). In alphabetical order.
TRADITIONS = {
    "bhajan": ("Bhajans", "🪔", "bhajan bhajans aarti chalisa stotram suprabhatam devaranama", "bhajan aarti devotional songs"),
    "buddhist": ("Buddhist chants", "☸️", "buddhist buddham dhamma", "buddhist chants buddham saranam songs"),
    "christian": ("Christian worship", "✝️", "christian gospel hosanna yeshu yesu masih", "indian christian worship songs"),
    "gurbani": ("Gurbani", "🪯", "gurbani shabad waheguru", "gurbani shabad kirtan"),
    "jain": ("Jain stavans", "🙏", "navkar namokar stavan", "jain stavan bhajan"),
    "naat": ("Naat and qawwali", "☪️", "naat hamd qawwali nasheed", "naat hamd qawwali"),
}

# Dates: Government of India holiday list for 2027 (DoPT, 16 July 2026). Islamic dates depend on
# the moon and can move by a day, so every mix stays for a day after. Add 2028 when it is published.
FESTIVALS = [
    ("2026-12-25", "christmas", "Christmas", "🎄", "christmas xmas carol carols", "christmas songs indian carols"),
    ("2027-01-14", "sankranti", "Makar Sankranti and Magha Bihu", "🪁", "sankranti sankranthi makarsankranti uttarayan utrayan uttrayan bihu", "makar sankranti songs"),
    ("2027-01-15", "pongal", "Pongal", "🌾", "pongal", "pongal special songs tamil"),
    ("2027-01-15", "gurpurab", "Guru Gobind Singh Jayanti", "🪯", "gurbani shabad waheguru gurpurab", "guru gobind singh gurpurab shabad"),
    ("2027-03-06", "shivaratri", "Maha Shivaratri", "🔱", "shivaratri shivratri mahadev bholenath shambho", "maha shivratri songs"),
    ("2027-03-10", "eid", "Eid al-Fitr", "🌙", "eid", "eid mubarak songs"),
    ("2027-03-23", "holi", "Holi", "🎨", "holi", "holi songs"),
    ("2027-03-28", "easter", "Easter", "🐣", "easter hosanna gospel", "easter worship songs indian christian"),
    ("2027-04-07", "ugadi", "Ugadi and Gudi Padwa", "🥭", "ugadi padwa", "ugadi gudi padwa songs"),
    ("2027-04-14", "newyear", "Vaisakhi, Vishu and Puthandu", "🌼", "vaisakhi baisakhi vishu puthandu", "vaisakhi vishu festival songs"),
    ("2027-04-15", "bihu", "Bohag Bihu and Pohela Boishakh", "🥁", "bihu boishakh", "bohag bihu songs"),
    ("2027-04-15", "ramnavami", "Ram Navami", "🏹", "ramnavami navami raghupati", "ram navami bhajan"),
    ("2027-04-19", "mahavir", "Mahavir Jayanti", "🙏", "mahavir navkar namokar", "mahavir jayanti jain songs"),
    ("2027-05-17", "bakrid", "Eid al-Adha", "🌙", "eid", "eid mubarak songs"),
    ("2027-05-20", "buddha", "Buddha Purnima", "☸️", "buddha buddham", "buddha purnima songs"),
    ("2027-08-15", "independence", "Independence Day", "🇮🇳", "patriotic mataram independence", "indian patriotic songs"),
    ("2027-08-15", "milad", "Milad-un-Nabi", "🕌", "milad naat nabi", "milad un nabi naat"),
    ("2027-08-17", "rakhi", "Raksha Bandhan", "🧵", "rakhi rakshabandhan raksha", "raksha bandhan songs"),
    ("2027-08-25", "janmashtami", "Janmashtami", "🦚", "janmashtami kanha kanhaiya radhe", "janmashtami krishna bhajan"),
    ("2027-09-04", "ganesh", "Ganesh Chaturthi", "🐘", "ganpati ganapati vinayaka vinayagar", "ganesh chaturthi songs"),
    ("2027-09-12", "onam", "Onam", "🌸", "onam onappattu", "onam songs malayalam"),
    ("2027-10-09", "navratri", "Navratri and Dussehra", "🔥", "navratri navaratri garba dussehra durga", "navratri garba songs"),
    ("2027-10-29", "diwali", "Diwali", "🪔", "diwali deepavali deepawali", "diwali songs"),
    ("2027-11-04", "chhath", "Chhath Puja", "🌅", "chhath", "chhath puja songs"),
    ("2027-11-14", "nanak", "Guru Nanak Jayanti", "🪯", "nanak gurbani gurpurab waheguru", "guru nanak gurpurab shabad"),
    ("2027-12-25", "christmas", "Christmas", "🎄", "christmas xmas carol carols", "christmas songs indian carols"),
]
# Festivals with a different name or style in each region: one more search per language
REGIONAL_QUERIES = {
    "sankranti": {"Telugu": "sankranthi songs telugu", "Kannada": "sankranti songs kannada",
                  "Gujarati": "uttarayan songs gujarati", "Assamese": "magh bihu songs assamese"},
    "pongal": {"Tamil": "pongal songs tamil"},
}
LEAD_DAYS = {"navratri": 10}  # nine nights, so it starts earlier than the usual five days before


def today_in_india():
    return (datetime.utcnow() + INDIA).date()


def upcoming(today, lead=None):
    """Festivals near enough to offer (or, with `lead`, to start collecting songs for)."""
    rows = []
    for day, key, name, emoji, words, query in FESTIVALS:
        away = (date.fromisoformat(day) - today).days
        if -1 <= away <= (lead or LEAD_DAYS.get(key, 5)):
            rows.append({"id": key, "name": name, "emoji": emoji, "date": day, "words": words, "query": query})
    return rows


def words_for(key):
    if key in TRADITIONS:
        return TRADITIONS[key][2].split()
    return next((row[4].split() for row in FESTIVALS if row[1] == key), None)


def criteria(key):
    return {"matched": True, "$or": [{"occasions": key}, {"terms": {"$in": words_for(key)}}]}


def occasion_pages(manager, catalog):
    api = Blueprint("occasions", __name__)
    known = {}  # id -> (expires, enough songs?)

    def ready(key):
        hit = known.get(key)
        if not hit or hit[0] < time.monotonic():
            count = catalog.discovery.count_documents(criteria(key), limit=ENOUGH)
            hit = known[key] = (time.monotonic() + CACHE_SECONDS, count >= ENOUGH)
        return hit[1]

    @api.get("/api/occasions")
    def available():
        if catalog.discovery is None:
            return jsonify(festivals=[], traditions=[])
        return jsonify(
            festivals=[{k: row[k] for k in ("id", "name", "emoji", "date")} for row in upcoming(today_in_india()) if ready(row["id"])],
            traditions=[{"id": key, "name": row[0], "emoji": row[1]} for key, row in TRADITIONS.items() if ready(key)])

    def mix(key, languages, avoid=()):
        """Ten songs for a festival or tradition: the listener's languages first, then the rest."""
        if catalog.discovery is None or not isinstance(key, str) or not words_for(key):
            return []
        rows = list(catalog.discovery.aggregate([{"$match": criteria(key)}, {"$sample": {"size": 200}}]))
        shuffle(rows)
        rows.sort(key=lambda row: not set(row.get("languages") or []) & set(languages))
        name = TRADITIONS[key][0] if key in TRADITIONS else next(row[2] for row in FESTIVALS if row[1] == key)
        artists, seen, songs = Counter(), set(avoid), []
        for row in rows:
            if row["file_url"] in seen or artists[row["artist_name"]] >= 3:
                continue
            seen.add(row["file_url"])
            artists[row["artist_name"]] += 1
            songs.append({**{k: row.get(k) for k in ("track_name", "artist_name", "file_url", "cover_url", "video_id")},
                          "mood_tags": row.get("mood_tags") or [], "playable": True, "why": "From your " + name + " mix"})
            if len(songs) == 10:
                break
        return songs

    return api, mix


def gather(catalog, limit=2):
    """Find playlists for traditions and coming festivals that have few songs: one search each, at most once in two weeks."""
    from playback_catalog import clean
    from regional_catalog import index_playlist
    from youtube_import import youtube_page
    if not catalog.api_key_fn() or catalog.discovery is None:
        return
    progress = catalog.db["occasion_imports"]
    festivals = upcoming(today_in_india(), lead=21)
    wanted = [(row["id"], row["query"], None) for row in festivals]
    wanted += [(row["id"], query, language) for row in festivals
               for language, query in REGIONAL_QUERIES.get(row["id"], {}).items()]
    wanted += [(key, row[3], None) for key, row in TRADITIONS.items()]
    recent = datetime.utcnow() - timedelta(days=14)
    for key, query, language in wanted:
        if limit <= 0:
            return
        search, enough = (key + ":" + language, 30) if language else (key, 60)
        songs = {**criteria(key), **({"languages": language} if language else {})}
        if progress.find_one({"_id": search, "at": {"$gt": recent}}) or catalog.discovery.count_documents(songs, limit=enough) >= enough:
            continue
        limit -= 1
        found = youtube_page("search", catalog, part="snippet", type="playlist", regionCode="IN", q=query, safeSearch="moderate")
        progress.update_one({"_id": search}, {"$set": {"at": datetime.utcnow()}}, upsert=True)
        # The playlist title must name the occasion, so an unrelated playlist can't fill the mix
        matching = [item for item in found.get("items", [])
                    if set(words_for(key)) & set(clean(item["snippet"]["title"]).split())][:4]
        for item in matching:
            named = language and language.lower() in clean(item["snippet"]["title"]).split()
            index_playlist(catalog.discovery, catalog, language if named else None, item, pages=2, occasion=key)
