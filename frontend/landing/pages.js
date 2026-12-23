// Public pages for search engines and new visitors, one per menu language, built into plain HTML.
// Translations need review by a native speaker.
const SITE = "https://echomood-app.vercel.app";
const PAGES = [
  { file: "about.html", code: "en", name: "English", songs: "",
    title: "EchoMood: music for how you feel, in your language",
    about: "Tap a mood and hear an endless mix in Hindi, Kannada, Tamil, Telugu and more. Free, no account needed.",
    h1: "Music for how you feel, in your language",
    intro: "Tell EchoMood your mood and it plays an endless mix to match. It is free, and you can start without an account.",
    cta: "Start listening",
    howTitle: "How it works",
    how: ["Pick the languages you want to hear.", "Tap a mood, or sign up and say it in your own words.", "Listen. Change the mood whenever you like."],
    moreTitle: "What you get with a free account",
    more: ["A private journal of your moods, with your own notes and a monthly recap.", "Mood Match: you and a friend each pick a mood and get one mix between the two.", "Rooms where friends listen together.", "Mixes for commuting, studying, the gym and winding down."],
    qTitle: "Common questions",
    questions: [["Where do the songs come from?", "They play through YouTube's own player."], ["Is my journal private?", "Yes. Nobody else can see it, and you can download or delete it at any time."], ["Is EchoMood medical advice?", "No. It guesses a mood to pick music, and it can be wrong."]],
    privacy: "Privacy", terms: "Terms" },
  { file: "hindi.html", code: "hi", name: "हिन्दी", songs: "Hindi",
    title: "EchoMood: आपके मूड के हिन्दी गाने",
    about: "मूड चुनें और उससे मेल खाते हिन्दी गाने लगातार सुनें। मुफ़्त, अकाउंट की ज़रूरत नहीं।",
    h1: "आपके मूड के गाने, आपकी भाषा में",
    intro: "EchoMood को अपना मूड बताइए और उससे मेल खाते गाने लगातार सुनिए। यह मुफ़्त है और बिना अकाउंट के शुरू हो जाता है।",
    cta: "सुनना शुरू करें",
    howTitle: "यह कैसे काम करता है",
    how: ["गानों की भाषा चुनें।", "मूड चुनें, या अकाउंट बनाकर अपने शब्दों में लिखें।", "सुनें, और जब चाहें मूड बदलें।"],
    moreTitle: "मुफ़्त अकाउंट में क्या मिलता है",
    more: ["आपके मूड की निजी डायरी, आपके नोट और हर महीने की झलक।", "Mood Match: आप और आपका दोस्त अपना-अपना मूड चुनें और दोनों के बीच का एक मिक्स पाएँ।", "दोस्तों के साथ एक साथ सुनने के लिए रूम।", "सफ़र, पढ़ाई, जिम और आराम के लिए मिक्स।"],
    qTitle: "आम सवाल",
    questions: [["गाने कहाँ से आते हैं?", "गाने YouTube के अपने प्लेयर में बजते हैं।"], ["क्या मेरी डायरी निजी है?", "हाँ। इसे कोई और नहीं देख सकता, और आप इसे कभी भी डाउनलोड या डिलीट कर सकते हैं।"], ["क्या यह डॉक्टरी सलाह है?", "नहीं। यह गाने चुनने के लिए मूड का अंदाज़ा लगाता है, जो ग़लत भी हो सकता है।"]],
    privacy: "निजता (English)", terms: "शर्तें (English)" },
  { file: "kannada.html", code: "kn", name: "ಕನ್ನಡ", songs: "Kannada",
    title: "EchoMood: ನಿಮ್ಮ ಮೂಡ್‌ಗೆ ಕನ್ನಡ ಹಾಡುಗಳು",
    about: "ಮೂಡ್ ಆರಿಸಿ, ಅದಕ್ಕೆ ಹೊಂದುವ ಕನ್ನಡ ಹಾಡುಗಳನ್ನು ನಿರಂತರವಾಗಿ ಕೇಳಿ. ಉಚಿತ, ಖಾತೆ ಬೇಕಿಲ್ಲ.",
    h1: "ನಿಮ್ಮ ಮನಸ್ಥಿತಿಗೆ ಹೊಂದುವ ಹಾಡುಗಳು, ನಿಮ್ಮ ಭಾಷೆಯಲ್ಲಿ",
    intro: "ನಿಮಗೆ ಹೇಗನಿಸುತ್ತಿದೆ ಎಂದು EchoMoodಗೆ ಹೇಳಿ, ಅದಕ್ಕೆ ಹೊಂದುವ ಹಾಡುಗಳನ್ನು ನಿರಂತರವಾಗಿ ಕೇಳಿ. ಇದು ಉಚಿತ, ಖಾತೆ ಇಲ್ಲದೆಯೇ ಆರಂಭಿಸಬಹುದು.",
    cta: "ಕೇಳಲು ಆರಂಭಿಸಿ",
    howTitle: "ಇದು ಹೇಗೆ ಕೆಲಸ ಮಾಡುತ್ತದೆ",
    how: ["ಹಾಡುಗಳ ಭಾಷೆ ಆರಿಸಿ.", "ಮೂಡ್ ಆರಿಸಿ, ಅಥವಾ ಖಾತೆ ತೆರೆದು ನಿಮ್ಮದೇ ಮಾತಿನಲ್ಲಿ ಬರೆಯಿರಿ.", "ಕೇಳಿ, ಬೇಕೆಂದಾಗ ಮೂಡ್ ಬದಲಿಸಿ."],
    moreTitle: "ಉಚಿತ ಖಾತೆಯಲ್ಲಿ ಏನು ಸಿಗುತ್ತದೆ",
    more: ["ನಿಮ್ಮ ಮೂಡ್‌ಗಳ ಖಾಸಗಿ ಡೈರಿ, ನಿಮ್ಮ ಟಿಪ್ಪಣಿಗಳು ಮತ್ತು ತಿಂಗಳ ನೋಟ.", "Mood Match: ನೀವು ಮತ್ತು ಸ್ನೇಹಿತರು ತಮ್ಮ ಮೂಡ್ ಆರಿಸಿದರೆ, ಎರಡರ ನಡುವಿನ ಒಂದು ಮಿಕ್ಸ್ ಸಿಗುತ್ತದೆ.", "ಸ್ನೇಹಿತರೊಂದಿಗೆ ಒಟ್ಟಿಗೆ ಕೇಳಲು ರೂಮ್‌ಗಳು.", "ಪ್ರಯಾಣ, ಓದು, ಜಿಮ್ ಮತ್ತು ವಿಶ್ರಾಂತಿಗೆ ಮಿಕ್ಸ್‌ಗಳು."],
    qTitle: "ಸಾಮಾನ್ಯ ಪ್ರಶ್ನೆಗಳು",
    questions: [["ಹಾಡುಗಳು ಎಲ್ಲಿಂದ ಬರುತ್ತವೆ?", "ಅವು YouTubeನ ಸ್ವಂತ ಪ್ಲೇಯರ್‌ನಲ್ಲಿ ನುಡಿಯುತ್ತವೆ."], ["ನನ್ನ ಡೈರಿ ಖಾಸಗಿಯೇ?", "ಹೌದು. ಬೇರೆ ಯಾರೂ ನೋಡಲಾರರು, ನೀವು ಯಾವಾಗ ಬೇಕಾದರೂ ಡೌನ್‌ಲೋಡ್ ಅಥವಾ ಅಳಿಸಬಹುದು."], ["ಇದು ವೈದ್ಯಕೀಯ ಸಲಹೆಯೇ?", "ಅಲ್ಲ. ಹಾಡು ಆರಿಸಲು ಮೂಡ್ ಊಹಿಸುತ್ತದೆ, ಅದು ತಪ್ಪಾಗಬಹುದು."]],
    privacy: "ಗೌಪ್ಯತೆ (English)", terms: "ನಿಯಮಗಳು (English)" },
  { file: "tamil.html", code: "ta", name: "தமிழ்", songs: "Tamil",
    title: "EchoMood: உங்கள் மனநிலைக்கு ஏற்ற தமிழ்ப் பாடல்கள்",
    about: "மனநிலையைத் தேர்ந்து, அதற்கேற்ற தமிழ்ப் பாடல்களைத் தொடர்ந்து கேளுங்கள். இலவசம், கணக்கு தேவையில்லை.",
    h1: "உங்கள் மனநிலைக்கு ஏற்ற பாடல்கள், உங்கள் மொழியில்",
    intro: "நீங்கள் எப்படி உணர்கிறீர்கள் என்று EchoMood-இடம் சொல்லுங்கள், அதற்கேற்ற பாடல்களைத் தொடர்ந்து கேளுங்கள். இது இலவசம், கணக்கு இல்லாமலே தொடங்கலாம்.",
    cta: "கேட்கத் தொடங்குங்கள்",
    howTitle: "இது எப்படி வேலை செய்கிறது",
    how: ["பாடல்களின் மொழியைத் தேர்ந்தெடுங்கள்.", "மனநிலையைத் தேர்ந்தெடுங்கள், அல்லது கணக்கு தொடங்கி உங்கள் சொற்களில் எழுதுங்கள்.", "கேளுங்கள், வேண்டும்போது மனநிலையை மாற்றுங்கள்."],
    moreTitle: "இலவசக் கணக்கில் கிடைப்பவை",
    more: ["உங்கள் மனநிலைகளின் தனிப்பட்ட நாட்குறிப்பு, உங்கள் குறிப்புகள், மாதச் சுருக்கம்.", "Mood Match: நீங்களும் நண்பரும் மனநிலையைத் தேர்ந்தால், இரண்டுக்கும் இடைப்பட்ட ஒரு மிக்ஸ் கிடைக்கும்.", "நண்பர்களுடன் சேர்ந்து கேட்க அறைகள்.", "பயணம், படிப்பு, ஜிம், ஓய்வுக்கான மிக்ஸ்கள்."],
    qTitle: "பொதுவான கேள்விகள்",
    questions: [["பாடல்கள் எங்கிருந்து வருகின்றன?", "அவை YouTube-இன் சொந்த பிளேயரில் ஒலிக்கின்றன."], ["என் நாட்குறிப்பு தனிப்பட்டதா?", "ஆம். வேறு யாரும் பார்க்க முடியாது; எப்போது வேண்டுமானாலும் பதிவிறக்கலாம் அல்லது நீக்கலாம்."], ["இது மருத்துவ ஆலோசனையா?", "இல்லை. பாடலைத் தேர்வதற்காக மனநிலையை யூகிக்கிறது, அது தவறாகவும் இருக்கலாம்."]],
    privacy: "தனியுரிமை (English)", terms: "விதிமுறைகள் (English)" },
  { file: "telugu.html", code: "te", name: "తెలుగు", songs: "Telugu",
    title: "EchoMood: మీ మూడ్‌కు తగిన తెలుగు పాటలు",
    about: "మూడ్ ఎంచుకుని, దానికి తగిన తెలుగు పాటలు ఆగకుండా వినండి. ఉచితం, ఖాతా అవసరం లేదు.",
    h1: "మీ మూడ్‌కు తగిన పాటలు, మీ భాషలో",
    intro: "మీకు ఎలా అనిపిస్తోందో EchoMoodకు చెప్పండి, దానికి తగిన పాటలు ఆగకుండా వినండి. ఇది ఉచితం, ఖాతా లేకుండానే మొదలుపెట్టవచ్చు.",
    cta: "వినడం మొదలుపెట్టండి",
    howTitle: "ఇది ఎలా పనిచేస్తుంది",
    how: ["పాటల భాష ఎంచుకోండి.", "మూడ్ ఎంచుకోండి, లేదా ఖాతా తెరిచి మీ మాటల్లో రాయండి.", "వినండి, కావాలనుకున్నప్పుడు మూడ్ మార్చండి."],
    moreTitle: "ఉచిత ఖాతాతో లభించేవి",
    more: ["మీ మూడ్‌ల ప్రైవేట్ డైరీ, మీ గమనికలు, నెలవారీ సారాంశం.", "Mood Match: మీరు, మీ స్నేహితులు మూడ్ ఎంచుకుంటే, రెండింటి మధ్య ఒక మిక్స్ వస్తుంది.", "స్నేహితులతో కలిసి వినడానికి రూమ్‌లు.", "ప్రయాణం, చదువు, జిమ్, విశ్రాంతి కోసం మిక్స్‌లు."],
    qTitle: "సాధారణ ప్రశ్నలు",
    questions: [["పాటలు ఎక్కడి నుండి వస్తాయి?", "అవి YouTube సొంత ప్లేయర్‌లో ప్లే అవుతాయి."], ["నా డైరీ ప్రైవేట్‌గా ఉంటుందా?", "అవును. ఇంకెవరూ చూడలేరు, మీరు ఎప్పుడైనా డౌన్‌లోడ్ చేయవచ్చు లేదా తొలగించవచ్చు."], ["ఇది వైద్య సలహానా?", "కాదు. పాటలు ఎంచుకోవడానికి మూడ్‌ను ఊహిస్తుంది, అది తప్పు కావచ్చు."]],
    privacy: "గోప్యత (English)", terms: "నిబంధనలు (English)" },
];

const list = (tag, items) => `<${tag}>${items.map((item) => `<li>${item}</li>`).join("")}</${tag}>`;

function render(page) {
  const url = `${SITE}/${page.file}`;
  const start = `/?lang=${page.code}${page.songs ? `&amp;songs=${page.songs}` : ""}`;
  return `<!doctype html>
<html lang="${page.code}">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>${page.title}</title>
<meta name="description" content="${page.about}" />
<link rel="canonical" href="${url}" />
${PAGES.map((p) => `<link rel="alternate" hreflang="${p.code}" href="${SITE}/${p.file}" />`).join("\n")}
<link rel="alternate" hreflang="x-default" href="${SITE}/about.html" />
<meta property="og:type" content="website" />
<meta property="og:site_name" content="EchoMood" />
<meta property="og:title" content="${page.title}" />
<meta property="og:description" content="${page.about}" />
<meta property="og:url" content="${url}" />
<meta property="og:image" content="${SITE}/share.jpg" />
<meta name="twitter:card" content="summary_large_image" />
<link rel="icon" href="/favicon.ico" />
<style>
body { margin: 0; background: #09090b; color: #d4d4d8; font: 17px/1.7 system-ui, sans-serif; }
header, main, footer { max-width: 44rem; margin: 0 auto; padding: 1.25rem; }
nav { display: flex; flex-wrap: wrap; gap: .25rem 1rem; }
h1 { color: #fff; font-size: clamp(1.9rem, 6vw, 2.9rem); line-height: 1.25; margin: 1.5rem 0 1rem; }
h2 { color: #fff; font-size: 1.3rem; margin-top: 2.5rem; } h3 { color: #fff; font-size: 1rem; margin-bottom: 0; }
h3 + p { margin-top: .25rem; } li { margin: .4rem 0; } a { color: #e3c25f; }
.start { display: inline-block; margin: .75rem 0; padding: .8rem 1.6rem; border-radius: 99px; background: #d4af37; color: #000; font-weight: 700; text-decoration: none; }
footer { border-top: 1px solid #27272a; margin-top: 3rem; font-size: .95rem; }
</style>
</head>
<body>
<header><nav>${PAGES.map((p) => (p === page ? `<strong lang="${p.code}">${p.name}</strong>` : `<a href="/${p.file}" lang="${p.code}">${p.name}</a>`)).join("")}</nav></header>
<main>
<h1>${page.h1}</h1>
<p>${page.intro}</p>
<p><a class="start" href="${start}">${page.cta}</a></p>
<h2>${page.howTitle}</h2>
${list("ol", page.how)}
<h2>${page.moreTitle}</h2>
${list("ul", page.more)}
<h2>${page.qTitle}</h2>
${page.questions.map(([q, a]) => `<h3>${q}</h3><p>${a}</p>`).join("\n")}
</main>
<footer><a href="/privacy.html">${page.privacy}</a> · <a href="/terms.html">${page.terms}</a></footer>
</body>
</html>
`;
}

export function landingFiles() {
  const paths = ["", ...PAGES.map((page) => page.file), "privacy.html", "terms.html"];
  return {
    ...Object.fromEntries(PAGES.map((page) => [page.file, render(page)])),
    "sitemap.xml": '<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n'
      + paths.map((path) => `  <url><loc>${SITE}/${path}</loc></url>\n`).join("") + "</urlset>\n",
  };
}
