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

## Vault storage

Set `MONGO_URI` to a persistent MongoDB deployment before starting the backend. The database user needs read, write and index creation access in `echomood_db`. New uploads use GridFS collections `vault_audio.files` and `vault_audio.chunks`. Back up both together. The request limit is 50 MiB including form fields. Audio analysis uses a temporary file that is removed after the request.

A configured MongoDB outage stops startup so the server cannot silently switch account databases. Local development without MongoDB uses Mongita and disables uploads. Older uploads still require their original files on disk.

## Account security configuration

Generate a server-only signing secret with `python -c "import secrets; print(secrets.token_urlsafe(48))"`. Set `JWT_SECRET` in the backend environment. For local Python runs, use `ai-models/.env`. For Docker Compose, use the project-root `.env`. For Hugging Face Spaces, add it as a Space secret. Keep the same secret across API workers and restarts.

The auth rate limiter uses `RATELIMIT_STORAGE_URI` when set, then `MONGO_URI`, with in-memory counters for local development when neither is configured. Set `AUTH_TRUSTED_PROXY_HOPS` only to the verified number of reverse proxies that set `X-Forwarded-For` and cannot be bypassed. With the default of zero, limits use the direct peer address.

Users must sign in again after rollout. Existing accounts can generate a one-time recovery code from Profile after signing in with their password. New accounts see their code during registration. A password reset consumes the code and invalidates existing sessions. After resetting, users can generate a new code from Profile.
