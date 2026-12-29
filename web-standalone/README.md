# daosub Studio — Standalone Browser Edition

A 100% standalone, zero-install Next.js web version of **daosub** where OCR, ad cleaning, cue building, glossary locking, and translation work **immediately on website load** — no Python, no ffmpeg, no macOS dependencies, and no server video uploads required.

## How It Works

- **Video & OCR on the user's PC:** Selecting a local video reads frames directly in the browser via `<video>` + `<canvas>` and runs Chinese OCR locally using **Tesseract.js WASM** (`chi_sim` / `chi_sim+chi_tra`, auto-cached in IndexedDB) with `daosub`'s pixel-change gating for speed.
- **Ad Cleaning & Cue Building in TypeScript:** Full browser port of `daosub`'s ad-banner learning (`ad_model`), fixed ad patterns, custom regex removal, majority-vote cue building, and `.srt` export.
- **BYOK Translation via Stateless Proxy:** API keys are stored only in the user's browser `localStorage` and forwarded through stateless `/api/llm/complete` and `/api/llm/models` routes (to bypass browser CORS cleanly — nothing is persisted on the server).
- **Auto-Resume in IndexedDB:** Every project's OCR samples, cues, series brief, glossary, translation checkpoints, and bakeoff tables are saved locally in IndexedDB.

## Run Locally

```bash
cd web-standalone
npm install
npm run dev
```

Open <http://localhost:3001>.

## Deploy to Vercel (Free / Zero Backend)

1. Import this repository in Vercel.
2. Set **Root Directory** to `web-standalone`.
3. Click **Deploy** — no environment variables or external backend required.
