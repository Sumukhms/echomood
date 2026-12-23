"""Turn mood words in six Indian languages, and "not happy", into the plain English mood
words the rest of EchoMood reads. Works in each language's script and in English letters.

A first list: it needs checking by native speakers.
"""
import re
import unicodedata

# mood: (words in English letters, words in Indian scripts). Script words match inside longer
# ones, because these languages add endings ("ಸಂತೋಷವಾಗಿದೆ").
WORDS = {
    "happy": (r"khush\w*|santh?osh\w*|sandhosh\w*|magizhchi\w*|aa?nandam\w*",
              "खुश ख़ुश अच्छा+लग हैप्पी ಖುಷಿ ಸಂತೋಷ சந்தோஷ மகிழ்ச்சி సంతోష ఆనందం സന്തോഷ ਖੁਸ਼"),
    "sad": (r"dukhi|dukh|duh?kha\w*|uda+s\w*|akel[aei]|tanha\w*|dil too?t\w*|besara\w*|beja+r\w*|sogam\w*|sokam\w*"
            r"|varuth?tham\w*|ba+dha(ga)?|edupu\w*|digulu\w*|sankadam\w*|vishamam\w*",
            "दुखी दुःख उदास अकेला अकेली रोना+आ सैड ದುಃಖ ಬೇಸರ ಬೇಜಾರ சோகம் சோகமா வருத்த துக்க బాధగా బాధ దుఃఖ ఏడుపు దిగులు "
            "സങ്കട വിഷമ ദുഃഖ ਉਦਾਸ ਦੁਖੀ"),
    "angry": (r"guss[ae]|kopa\w*|sittu|ko[vb]am\w*|deshyam\w*|deshyatt\w*",
              "गुस्सा ग़ुस्सा गुस्से ಕೋಪ ಸಿಟ್ಟು கோபம் கோபமா కోపం కోపంగా ദേഷ്യ ਗੁੱਸਾ ਗੁੱਸੇ"),
    "calm": (r"sha+nt(i|hi|h)?|suk(oo|u)n|sakoon|nemmadi\w*|nimmadh?i\w*|amaidh?i\w*|pras?h?a+nth?\w*|samadhanam\w*",
             "शांत शांति सुकून रिलैक्स ನೆಮ್ಮದಿ ಶಾಂತ அமைதி நிம்மதி ప్రశాంత സമാധാന ശാന്ത ਸਕੂਨ ਸ਼ਾਂਤ"),
    "sleepy": (r"neend|thak (gay[aie]|raha|rahi)|thak[aie]|nidd[eh]\w*|nidr[ae]\w*|sust[ha]\w*|thookk?am\w*|alasi\w*"
               r"|urakkam\w*|ksheenam\w*",
               "नींद थका थकी थक+ग ನಿದ್ದೆ ನಿದ್ರೆ ಸುಸ್ತ தூக்க களைப்ப சோர்வ నిద్ర అలసి ഉറക്ക ക്ഷീണ ਨੀਂਦ ਥੱਕ"),
    "romantic": (r"pyaa?r|ishq|mohabbat|preeth?i\w*|ka+dh?al|premam?|pranayam\w*",
                 "प्यार इश्क़ इश्क मोहब्बत ಪ್ರೀತಿ காதல் ప్రేమ പ്രണയ പ്രേമ ਪਿਆਰ ਇਸ਼ਕ"),
    "nostalgic": (r"ya+dein|purani ya+d\w*|bachpan|nenapu\w*|ninaivugal\w*|gnapaka\w*|ormakal\w*",
                  "यादें पुरानी+याद बचपन ನೆನಪು பழைய+நினைவு நினைவுகள் జ్ఞాపకా ఓర్మ ഓർമ്മ ഓർമ ਯਾਦਾਂ"),
    "energetic": (r"josh|utsaha?\w*|urchaa?gam\w*|a+vesham\w*|ulsaham\w*",
                  "जोश ಉತ್ಸಾಹ உற்சாக ఉత్సాహ ആവേശ ഉത്സാഹ ਜੋਸ਼"),
    "party": (r"na+chna|na+ch|masti", "नाचना पार्टी ಪಾರ್ಟಿ ಕುಣಿ பார்ட்டி పార్టీ പാർട്ടി ਪਾਰਟੀ ਨੱਚ"),
    "focused": (r"padh?ai|padhna|odbeku|odabeku|padikk[ae]\w*|chad[au]v\w*",
                "पढ़ाई पढ़ना ಓದಬೇಕು ಓದಲು படிக்க చదవ చదువు പഠിക്ക ਪੜ੍ਹਾਈ"),
}
LANGUAGE_NAMES = {"ಕನ್ನಡ": "Kannada", "हिंदी": "Hindi", "हिन्दी": "Hindi", "தமிழ்": "Tamil", "తెలుగు": "Telugu",
                  "മലയാളം": "Malayalam", "ਪੰਜਾਬੀ": "Punjabi"}
# "no" comes after the word in these languages, sometimes joined to it ("ಸಂತೋಷವಿಲ್ಲ")
AFTER = re.compile(unicodedata.normalize("NFC", r"(nahi+n?|nahin|nai|illai|illa|illya|ledu|lenu|beda|vendam|vaddu|venda)\b"
                   "|नहीं|नही|मत|ಇಲ್ಲ|ಿಲ್ಲ|ಬೇಡ|இல்ல|ில்ல|வேண்டாம்|లేదు|లేను|వద్దు|ഇല്ല|ില്ല|വേണ്ട|ਨਹੀਂ"))
# What "not <mood>" says about how someone feels. Other moods are simply dropped.
OPPOSITE = {"happy": "sad", "energetic": "sleepy", "sleepy": "sleepy"}  # "neend nahi aa rahi": can't sleep

FILLER = r"(?:feel|feeling|felt|want|need|like|really|very|so|that|too|in|a|an|the|any|much|mood|for|to|be|at|all|play)"
ENGLISH_NOT = re.compile(
    r"(?<!why )\b(?:not|no|never|without|(?:do|does|did|is|are|am|was|ca|wo|ai)n'?t|cannot)\s+(?:" + FILLER + r"\s+){0,4}"
    r"(?:(?P<good>happy|good|great|well|okay|ok|fine|cheerful|joyful|excited)|(?P<energy>energy|energetic)|(?P<sleep>sleep)"
    r"|sad|down|depressed|lonely|angry|mad|calm|relaxed|sleepy|tired|love|romantic|romance|nostalgic|party|dance|workout"
    r"|focused|focus|study)\b")


def _any(mood):
    latin, script = WORDS[mood]
    scripts = "|".join(re.escape(word).replace(r"\+", r"\s*") for word in script.split())
    return re.compile(unicodedata.normalize("NFC", rf"\b(?:{latin})\b|(?:{scripts})"))


PATTERNS = {mood: _any(mood) for mood in WORDS}


def _english_not(match):
    if match["good"]:
        return "sad"
    return "sleepy" if match["energy"] or match["sleep"] else ""


def translate(text):
    """The text in lower case with those words replaced by English mood words."""
    text = unicodedata.normalize("NFC", text or "").replace("’", "'").casefold()
    text = ENGLISH_NOT.sub(_english_not, text)
    for name, english in LANGUAGE_NAMES.items():
        text = text.replace(unicodedata.normalize("NFC", name), f" {english.lower()} ")
    for mood, pattern in PATTERNS.items():
        def swap(match, mood=mood):
            # The rest of this word and the next two, up to any punctuation
            rest = re.match(r"[^\s,.!?;।]*(?:\s+[^\s,.!?;।]+){0,2}", match.string[match.end():])[0]
            negative = AFTER.search(match[0]) or AFTER.search(rest)
            return f" {OPPOSITE.get(mood, '') if negative else mood} "
        text = pattern.sub(swap, text)
    return re.sub(r"\s+", " ", text).strip()
