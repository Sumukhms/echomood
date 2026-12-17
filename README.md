---
title: EchoMood API
emoji: 🎵
colorFrom: blue
colorTo: purple
sdk: docker
pinned: false
---
# 🎵 EchoMood

EchoMood is an advanced, AI-powered music streaming and discovery platform. It goes beyond simple playlists by utilizing semantic multi-modal analysis (Voice, Text, and Facial emotion) to actively curate the perfect listening experience for your current mood. 

Built with a stunning, mobile-first glassmorphism design, EchoMood rivals premium streaming platforms by offering deeply interactive features like collaborative party queues, DJ crossfading, and a professional audio equalizer.

---

## ✨ Premium Features

*   **Intelligent Audio Engine:** 
    *   **5-Band EQ:** A built-in, fully interactive equalizer with presets (Bass Boost, Acoustic, Vocal, Flat).
    *   **Mood Mixer:** Seamless, gapless crossfading between tracks to keep the vibe uninterrupted.
*   **The AI DJ:** 
    *   **Multi-Modal Detection:** Analyzes your mood via WebCam (Facial Expression), Microphone (Semantic Voice Tone), or Text input.
    *   **Generative AI Voice:** A completely custom AI DJ that speaks to you, introduces tracks, and curates dynamic "Smart Radio" sessions.
*   **Social & Collaborative:** 
    *   **Party Mode:** Host live, synchronized listening sessions. Guests can join via a unique code, add songs to a collaborative queue, and upvote their favorite tracks.
    *   **Deep-Link Sharing:** Share native links to custom tracks or playlists directly to mobile apps like WhatsApp and Instagram using native OS sharing protocols.
*   **EchoWrapped:** 
    *   An interactive, highly animated "Year in Review" slideshow that highlights your top moods, listening minutes, and favorite tracks. (Unlocks automatically during Wrap season!).
*   **PWA Ready:** 
    *   Fully installable as a Progressive Web App (PWA) on iOS and Android for a seamless native app experience.

## 🛠️ Tech Stack

EchoMood was built from the ground up for speed, aesthetics, and scalable AI integration.

| Category      | Technology |
|---------------|------------|
| **Frontend** | React, Vite, Tailwind CSS, Web Audio API |
| **Backend** | Python (Flask), Werkzeug |
| **Database** | MongoDB (with PyMongo) |
| **AI / Audio** | TensorFlow, Keras, OpenCV, librosa, SpeechRecognition, gTTS |

## 🚀 Getting Started

### Prerequisites

*   Node.js (v18+)
*   Python 3.10+

### Local Setup

1.  **Clone the repository:**
    ```bash
    git clone https://github.com/spatikavarshini/echomood.git
    cd echomood
    ```

2.  **Setup the AI Backend:**
    ```bash
    cd ai-models
    python -m venv venv
    
    # On Windows:
    venv\Scripts\activate
    # On Mac/Linux:
    # source venv/bin/activate
    
    pip install -r requirements.txt
    # Set JWT_SECRET in ai-models/.env or your shell environment first.
    python ai_server.py
    ```
    *The backend runs on `http://127.0.0.1:5000`.*

3.  **Setup the React Frontend (in a new terminal):**
    ```bash
    cd frontend
    npm install
    npm run dev
    ```
    *The frontend runs on `http://localhost:5173`.*

---

*Designed and developed as a next-generation auditory experience.*

## Regional catalog and Mood Journey

Configure `MONGO_URI` and `YOUTUBE_API_KEY` on the backend. The running API checks for regional playlists at startup and hourly, rotating through 33 languages and then mood-specific searches. It shares a background search allowance with playback matching. Set `DISABLE_REGIONAL_CATALOG=1` to pause expansion or `DISABLE_YOUTUBE_PREFILL=1` to pause both background tasks.

Run `python ai-models/regional_catalog.py` for one batch or add `--channels` to find playlists from existing music channels. MongoDB stores rotation progress in `regional_progress` and video links and metadata in `discovery`. The importer checks public status, embedding permissions and availability in India. Availability can change after import.

Use **Library → Song catalog** to filter by language. **Home → Mood Journey** builds two or three stages of up to three songs each. The importer infers language from playlist titles and moods from track and playlist titles. Stages can use nearby moods when exact matches are scarce.

## Vault storage

Set `MONGO_URI` to a persistent MongoDB deployment before starting the backend. The database user needs read, write and index creation access in `echomood_db`. New uploads use GridFS collections `vault_audio.files` and `vault_audio.chunks`. Back up both together. The request limit is 50 MiB including form fields. Audio analysis uses a temporary file that is removed after the request.

A configured MongoDB outage stops startup so the server cannot silently switch account databases. Local development without MongoDB uses Mongita and disables uploads. Older uploads still require their original files on disk.

## Account security configuration

Generate a server-only signing secret with `python -c "import secrets; print(secrets.token_urlsafe(48))"`. Set `JWT_SECRET` in the backend environment. For local Python runs, use `ai-models/.env`. For Docker Compose, use the project-root `.env`. For Hugging Face Spaces, add it as a Space secret. Keep the same secret across API workers and restarts.

The auth rate limiter uses `RATELIMIT_STORAGE_URI` when set, then `MONGO_URI`, with in-memory counters for local development when neither is configured. Set `AUTH_TRUSTED_PROXY_HOPS` only to the verified number of reverse proxies that set `X-Forwarded-For` and cannot be bypassed. With the default of zero, limits use the direct peer address.

Users must sign in again after rollout. Existing accounts can generate a one-time recovery code from Profile after signing in with their password. New accounts see their code during registration. A password reset consumes the code and invalidates existing sessions. After resetting, users can generate a new code from Profile.

Regional languages below 500 entries get extra searches between normal rotation steps. Use `python ai-models/regional_catalog.py --publishers` to resume channel uploads from `publisher_progress` until the catalog reaches 50,000 matches. The scheduled playlist rotation continues past that target. Language labels can also come from channel names. Counts represent video IDs, so alternate versions may appear.

## Listening and discovery

Home includes a daily mix, artist and album browsing, recent releases from the India chart and the last 100 plays. MongoDB expires listening events after 90 days. Clearing history removes their associated mix ratings. The text DJ recognizes mood and language cues locally on the server and uses the previous request for follow-ups. Rate a DJ mix after five seconds of playback.

Install the backend requirements and `ai-models/requirements-test.txt` before running `python -m unittest discover -s ai-models`.

## YouTube budgets

The API and regional import commands share daily counters in MongoDB's `youtube_usage` collection. Days start at midnight in America/Los_Angeles. Searches stop at 90 calls, with background searches stopping at 55. Other supported list requests stop at 9,000 units and background reads stop at 5,500. Each page and retry reserves its own allowance before sending. The counters cannot include requests made outside this code or previous unmetered list requests. Check project usage before rolling out mid-day.

## Catalog maintenance, shared rooms and weekly insights

While the backend is running with YouTube prefill enabled, the maintenance worker checks up to 2,500 regional entries at startup and hourly, starting at age 25 days. The worker uses the background list budget. MongoDB expires regional records and lookup cache entries at 30 days, even when the app sleeps. Long outages or exhausted quota can therefore shrink the catalog. User playlists, Vault files and listening events have separate lifecycles.

The first startup backfills a word index for catalog search. Type two characters for suggestions. Close spelling matches use a bounded sample with the same first two characters. When YouTube provides a recognized audio language it takes priority over playlist labels. Otherwise language labels remain estimates.

Party rooms can be rejoined with the six-character code. The account that created the room retains host controls. Rooms expire after 24 hours without host sync, joins or room updates. History shows the last seven UTC dates and the previous seven for comparison. A play counts after five seconds.

Run backend tests with the test dependencies installed. For the browser integration test, run `node test-player.mjs` from frontend with Chrome installed (set CHROME_BIN if needed). It uses test data and simulated YouTube events.

## Operations and privacy

The Admin button is available after profile setup to accounts with a server-managed grant. A grant in `dashboard_admins` has the same MongoDB `_id` as an existing user and `enabled: true`. Use trusted database administration to set enabled to false for immediate API revocation. No client-side role field authorizes the overview endpoint.

The dashboard groups the last seven UTC dates and compares distinct accounts with the prior seven dates. First-play time starts at page navigation and ends on the first confirmed player start within an hour. Skips count manual Next actions before 30 seconds. Playing a song again via the same player instance may count only once. Mix ratings are counted per mix from listening history. Catalog change uses the first available snapshot in the window. Unavailable removals are confirmed refresh removals only. Quota figures measure app reservations for the Pacific day.

Client reports can be turned off in Profile and respect Global Privacy Control. Usage counts use a keyed pseudonymous identifier and expire after 35 days in MongoDB. Error reporting stores categories and counts, including server route names and 5xx status codes. It does not collect stack traces, raw exception messages or media. No third-party error service is required. This setting does not disable account history or server monitoring.

The CI workflow runs backend tests, the Chrome integration smoke test and builds on pushes and pull requests. The health workflow checks the public API every six hours and can also be dispatched manually. Scheduled checks depend on GitHub Actions availability and do not guarantee an always-on server. The signed-out app also requests health at startup. DeepFace and audio tagging load on first use.
