# DaoSub

Turn **hard-coded (burned-in) Chinese subtitles** into clean **English `.srt`** files. Built for long-running
cultivation (xianxia / xuanhuan) series, where names, techniques and realms must stay consistent across hundreds of episodes.

**[Open DaoSub Studio](https://trans-studio.vercel.app)** to translate subtitles in your browser without installing DaoSub.

[Install](#install) · [First episode](#first-episode) · [Configuration](#configuration) · [Architecture](./docs/ARCHITECTURE.md)

| Stage | What to check |
| --- | --- |
| Read the frames | Preview the subtitle strip before running OCR. Check that the whole line fits. |
| Prepare the dialogue | Review the Chinese cues and the glossary for recurring names. |
| Translate and export | Open `en.gemini.srt` in a player or select the English track in `final.mkv`. |

- **OCR runs locally** on your Mac (Apple Vision, fast and accurate for Chinese). A cross-platform fallback (RapidOCR) is available.
- **Translation runs in the cloud** through any OpenAI-compatible API: Gemini free tier (default) or Qwen4-Max. No model download, no local server.
- **Glossary-locked:** a term glossary keeps character names and cultivation terms consistent. Each request only includes the
  terms that actually occur in that chunk, and terms that never appear are dropped automatically.
- **Context-aware:** an auto-written series brief (premise, characters, relationships) is passed to the translator.
- **Ad cleaning:** removes burned-in gambling banners and watermarks, learned per video.
- **Free-tier friendly:** requests are spaced out, per-minute limits are waited out, and when the daily quota runs out the
  program stops with progress saved. Run the same command again later and it resumes.

## Requirements

- macOS (for Apple Vision OCR; on other systems use `--engine rapid`)
- Python 3.9+
- [ffmpeg](https://ffmpeg.org/) (`brew install ffmpeg`)
- A free Gemini API key: <https://aistudio.google.com/apikey>

## Install

```bash
git clone https://github.com/wassayhassan/daosub.git
cd daosub

python3 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
brew install ffmpeg
```

Save your API key so every new Terminal has it (never put it in `models.json` or commit it):

```bash
echo 'export GEMINI_API_KEY="paste-your-key-here"' >> ~/.zshrc
source ~/.zshrc
```

Check everything (tools, key, and a small translation smoke test):

```bash
python subtrans.py setup
```

## Web Studio (Next.js + FastAPI)

`daosub` includes a full web interface for managing projects visually — end-to-end 6-step pipeline control with live
streaming logs, draggable subtitle crop preview with live OCR testing, in-browser glossary & series brief editors,
side-by-side subtitle review with synced video playback, model bakeoff comparison, and API key / profile management.

### Run locally on Mac (Apple Vision OCR + local files)

1. Install backend web dependencies (in your `.venv`):

```bash
pip install -r requirements-web.txt
python subtrans.py web
```

2. In a second terminal, start the Next.js frontend:

```bash
cd web
npm install
npm run dev
```

Open <http://localhost:3000>. API keys can come from your terminal environment or be entered directly in **Models & API Keys** (stored only in your browser's `localStorage`, never written to `models.json`).

### Deploy with Docker (Linux / Cloud with RapidOCR)

```bash
docker compose up --build
```

- Web UI runs on port `3000`, FastAPI backend on port `8000` with `ffmpeg` and `rapidocr-onnxruntime` pre-installed.
- Local filesystem path linking is disabled automatically (`--no-local-paths`); users upload videos or paste URLs and can supply their own API keys in the browser.

## Usage

### First episode

After setup, activate the environment and use a video with a visible subtitle at the one-minute mark. Replace `episode.mp4` with your local file.

```bash
source .venv/bin/activate
python subtrans.py preview episode.mp4 --at 60
```

Check the crop before processing the full episode. If it includes the complete subtitle, run the following command with the default Gemini configuration.

```bash
python subtrans.py run episode.mp4
```

Look in `work/` for the episode folder. If names need review, use `--pause-glossary` on your next run to edit the terms before translation.

### Reuse a glossary from an earlier season

```bash
source .venv/bin/activate
python subtrans.py run "<youtube url or video file>" --base-glossary glossary_s7_cleaned.json
```

`--base-glossary` is the previous season's cleaned glossary: its terms are kept and only new ones are added.
Output goes to `work/<video id or file name>/`, including `en.gemini.srt` and (unless `--no-mux`) `final.mkv` with the
English track attached as a soft subtitle.

Useful `run` options:

| Option | What it does |
| --- | --- |
| `--pause-glossary` | Pause after term discovery so you can edit `glossary.json` |
| `--glossary FILE` | Use this glossary as-is (skip term discovery) |
| `--context FILE` | Your own series brief instead of the auto-written one |
| `--facts FILE` | Known-true facts (who the protagonist is, relationships) used when writing the brief |
| `--crop-y TOP BOTTOM` | Subtitle strip as fractions of frame height (default `0.78 1.0`) |
| `--remove REGEX` | Extra ad/watermark pattern to strip (repeatable) |
| `--redo-ocr` | Read the subtitles again even if already done |
| `--no-mux` | Only write the SRT, no video file |
| `--cookies-from-browser safari` | For age/region-restricted YouTube videos |

### Step by step

```bash
python subtrans.py download "<url>"                 # fetch a video with yt-dlp
python subtrans.py preview video.mp4 --at 60        # check the subtitle crop at a timestamp
python subtrans.py ocr video.mp4                    # OCR -> samples.json, cues.json, cues.zh.srt
python subtrans.py clean                            # remove ad banners, rebuild cues
python subtrans.py glossary --base-glossary old.json  # bootstrap/extend glossary.json (edit it!)
python subtrans.py context                          # write a series brief
python subtrans.py translate                        # -> en.gemini.srt (resumes automatically)
python subtrans.py mux video.mp4 en.gemini.srt out.mkv
python subtrans.py bakeoff --models a,b             # compare models on the same slice
```

Run any command with `-h` for all options. Tune the crop with `preview` before a long OCR run.

### Work folder contents

| File | Purpose |
| --- | --- |
| `samples.json` | Every OCR reading (source of truth; `clean` rebuilds cues from it) |
| `cues.raw.json` | Cues before ad removal |
| `cues.json` / `cues.zh.srt` | Final Chinese cues |
| `glossary.json` | Terms the translation must use |
| `series_context.txt` | Series brief |
| `en.<model>.partial.json` | Translation progress (resumes automatically) |
| `en.<model>.srt` | English subtitles |

## What you'll see while it runs

Every API request is logged with a time stamp: `request #N: sent ... waiting for the reply`, a `still waiting (60s)...`
line every 30 s, then `reply received in 12.3s (tokens in / out)`. `run` prints `STEP 1/6 ... 6/6` banners, and at the end
the total requests and tokens used. Connection errors and rate limits print their own retry lines.

Each work folder also keeps a time log: at the end of every run (even one that stops early) `run` prints the time per step
for that run and the running total over all runs, and saves it to `timing.json` (cumulative) and `timing.log` (history).

## Project structure

The code is split into small files, one job each, so a feature can be changed without touching the others.
The launcher is still `python subtrans.py <command>`.

```
subtrans.py        launcher
models.json        model profiles
daosub/            the program: cli.py (menu), commands/ (one file per command), ocr/, cleaning/,
                   subtitles/, llm/ (client, prompts, replies), translation/, utils/
tests/             automated tests:  python -m unittest discover -s tests -t .
docs/ARCHITECTURE.md   the full map, "I want to change X -> edit this file" table, and the rules
```

## Configuration

Model profiles live in [`models.json`](models.json). The default profile is `gemini`
(Gemini's OpenAI-compatible endpoint). Key fields:

- `model`: Gemini model name
- `min_interval`: seconds between requests (keeps you under the free tier's per-minute limit)
- `batch`: subtitle lines per request
- `api_key_env`: environment variable holding the key (`GEMINI_API_KEY`)

Select another profile with `--model <name>` and a different file with `--models-file`.

## Using Sophea (Qwen4-Max)

A `sophea` profile (OpenAI-compatible, base URL `https://platform.sophea.ai/api/v1`) is included.

```bash
export SOPHEA_API_KEY="paste-your-key-here"     # from platform.sophea.ai > API keys
python subtrans.py models --model sophea        # list the model IDs your key can use
python subtrans.py setup --model sophea
python subtrans.py run "<youtube url or video file>" --model sophea
```

The `sophea` profile uses the free variant `qwen4-max:free` with thinking off (`reasoning_effort: none`, which keeps replies fast and
tokens low). `sophea-paid` is the same with the paid `qwen4-max`; switch to it with `--model sophea-paid` when the free
allowance ends. Sophea's quickstart says there is no free plan or trial balance, so check your account for the free limits.

Optional: `export SUBTRANS_MODEL=sophea` makes it the default so `--model` can be skipped.
A `402` (no credit left) stops the program with progress saved; add credit and run the same command again.

## Using One AI API Key (free models)

[oneaiapikey.com](https://oneaiapikey.com) is an independent gateway (not affiliated with the model makers) with an
OpenAI-compatible API. Profiles included: `oneai-kimi` (Kimi K3.1 Pro), `oneai-deepseek` (DeepSeek V4.1 Flash) and
`oneai-glm` (GLM 5.3), all free models (`:free` ids, $0 per token).

```bash
export ONEAIAPIKEY_API_KEY="paste-your-key-here"      # sign in with Google at oneaiapikey.com, copy the key from the console
python subtrans.py models --model oneai-kimi    # list the model IDs your key can use
python subtrans.py setup --model oneai-kimi
python subtrans.py run "<youtube url or video file>" --model oneai-kimi
```

Free limits: **100 requests and 3,000,000 tokens per day** for the whole account, one request at a time per key.
The request limit is the tight one: a long video needs hundreds of requests, so use larger batches (`batch` in
`models.json`, `--chunk` on `context`/`glossary`) or let it run over several days (progress is saved, run the same
command again after the daily reset at 00:00 UTC). Compare quality on a slice first with
`python subtrans.py bakeoff --models oneai-kimi,oneai-deepseek,oneai-glm`.

## Using Qwen4-Max through Vercel AI Gateway

The `vercel` profile calls `alibaba/qwen4-max` through [Vercel AI Gateway](https://vercel.com/ai-gateway) (OpenAI-compatible,
no markup on the provider price: $1.50 per 1M input tokens, $4.50 per 1M output tokens).

```bash
export AI_GATEWAY_API_KEY="paste-your-key-here"    # create it in the Vercel dashboard under AI Gateway > API Keys
python subtrans.py models --model vercel            # check that alibaba/qwen4-max is in the list
python subtrans.py setup --model vercel
python subtrans.py run "<youtube url or video file>" --model vercel
```

The profile sets `reasoning_effort: low` to keep thinking tokens (billed as output) small. If the gateway rejects it, remove that
line from the `vercel` entry in `models.json`; if you want no thinking at all, try `"none"`.

## Using Qwen4-Max directly from Alibaba (Model Studio)

Alibaba Cloud Model Studio serves `qwen4-max` through an OpenAI-compatible API. Two profiles are included:

- `qwen`: the workspace address from the current docs, `https://<WorkspaceId>.ap-southeast-1.maas.aliyuncs.com/compatible-mode/v1`
- `qwen-intl`: the older shared address `https://dashscope-intl.aliyuncs.com/compatible-mode/v1` (use it if your key doesn't work with the first)

```bash
export DASHSCOPE_API_KEY="paste-your-key-here"      # Model Studio console > API keys (Singapore region)
export ALIBABA_WORKSPACE_ID="your-workspace-id"     # only for the `qwen` profile; shown in the console
python subtrans.py models --model qwen              # check that qwen4-max is listed
python subtrans.py run "<youtube url or video file>" --model qwen
```

- New accounts get a free quota in the Singapore region. Turn on **Free quota only** on the model's page so the service
  stops when the quota is used up instead of billing you. Keys are region-specific.
- Both profiles send `enable_thinking: false` so thinking tokens don't use up the quota. If the API says thinking can't be
  turned off, remove `extra_body` from the profile.
- When the quota runs out the program stops with progress saved; run the same command again after topping up or switch `--model`.

### Several Alibaba models, one free quota each

In Model Studio every model has its **own** free quota (1M tokens each for new accounts, until the date shown in the console).
Profiles for the other models: `qwen-27b` (qwen3.8-27b), `qwen-plus` (qwen3.7-plus), `qwen-flash` (qwen3.7-flash) and
`qwen-deepseek` (deepseek-v4.1-flash). They use the same key and address as `qwen`.

- Turn on **Stop-on-Exhaust** for a model in the console *before* using it; otherwise billing can switch to pay-as-you-go
  once its free quota is gone.
- When one model's quota runs out, rerun the same command with the next profile, e.g. `--model qwen-27b`. The `translate`
  step starts from the lines the previous model already finished (it copies the latest `en.<model>.partial.json`), so only
  the missing lines are sent. Use `--fresh` to translate everything again instead.
- The series brief and glossary are shared by all models, so names stay consistent when you switch.

## Troubleshooting

- **`model '...' not found`**: the error lists the models your key can use; put one in `"model"` in `models.json`.
- **`daily free quota is used up`**: run the same command again after the quota resets; it resumes where it stopped.
- **`[untranslated] ...` lines**: usually garbled OCR, or a line Gemini's safety filter blocked.
- **`[?]` prefix**: the translator marked a line it had to guess.
- **Missing subtitles or ad text left in**: adjust `--crop-y`/`--crop-x` using `preview`, or add `--remove REGEX`.

## Notes

- Only use this on videos you have the right to download and subtitle.
- Your API key is read from the environment and is never stored in the repo.
