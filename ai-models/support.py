"""Recognise when someone may be thinking of ending their life, so EchoMood offers a
helpline instead of a playlist. Nothing about these messages is stored, logged or counted.

The phrases are a first list and need review by native speakers and someone qualified.
They are deliberately specific: "dying of laughter" or a film title must not match.
"""
import re

PHRASES = re.compile("|".join([
    # English
    r"\bkill(ing)? my ?self\b", r"\bend(ing)? (my|this) life\b", r"\btak(e|ing) my (own )?life\b",
    r"\b(want|wanna|going|ready|plan(ning)?) (to )?die\b", r"\bwish i (was|were) dead\b", r"\bbetter off dead\b",
    r"\b(don'?t|do not|dont) (want to|wanna) (live|be alive|exist)\b", r"\bno reason to live\b",
    r"\bsuicidal\b", r"\b(commit(ting)?|thinking (of|about)) suicide\b",
    r"\b(hurt|harm|cut)(ing|ting)? my ?self\b", r"\bself[ -]?harm\b",
    # Hindi, in Latin letters and Devanagari
    r"\bmarna chaht[aie]\b", r"\bmar jana chaht[aie]\b", r"\b(khudkh?ushi|aa?tma ?hatya)\b",
    r"\bjeena nahi+n? chaht[aie]\b", r"\bjeene ka (mann?|dil) nahi+n?\b",
    "मरना चाहत", "मर जाना चाहत", "आत्महत्या", "ख़?ुदकुशी", "जीना नहीं चाहत", "जीने का मन नहीं",
    # Kannada
    r"\bsaa?ya ?beku\b", "ಸಾಯಬೇಕು", "ಸಾಯಲು ಬಯಸ", "ಆತ್ಮಹತ್ಯೆ", "ಬದುಕಲು ಇಷ್ಟವಿಲ್ಲ",
    # Tamil
    r"\bsaa?ga(num| vendum)\b", r"\bthar?kolai\b", "சாக வேண்டும்", "சாகணும்", "தற்கொலை", "வாழ விருப்பமில்லை",
    # Telugu
    r"\bchani ?pova?a?li\b", "చనిపోవాలని", "చావాలని", "ఆత్మహత్య", "బతకాలని లేదు",
    # Malayalam
    r"\b(marikkanam|chavanam|aa?tmahathya)\b", "മരിക്കണം", "ചാവണം", "ആത്മഹത്യ", "ജീവിക്കാൻ തോന്നുന്നില്ല",
    # Punjabi
    r"\bmarna chaund[aie]\b", "ਮਰਨਾ ਚਾਹੁੰਦ", "ਖੁਦਕੁਸ਼ੀ", "ਖ਼ੁਦਕੁਸ਼ੀ", "ਆਤਮਹੱਤਿਆ",
]), re.IGNORECASE)

MESSAGE = ("That sounds really heavy, and you don't have to carry it alone. You can talk to a trained "
           "counsellor now: Tele-MANAS is free, open day and night, and speaks many Indian languages. "
           "Call 14416. If you are in danger right now, call 112.")


def needs_support(text):
    return bool(PHRASES.search((text or "").replace("’", "'")))
