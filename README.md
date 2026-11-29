# daosub

Turn **hard-coded (burned-in) Chinese subtitles** into clean **English `.srt`** files. Built for long-running
cultivation (xianxia / xuanhuan) series, where names, techniques and realms must stay consistent across hundreds of episodes.

```
video ─► OCR (Apple Vision) ─► clean ads ─► glossary + series brief ─► translate (Gemini) ─► .srt ─► mux into .mkv
```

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

## Usage

### One command per season/episode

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

## Using Qwen4-Max through QwenCloud

A `qwen` profile is included in `models.json` (QwenCloud's OpenAI-compatible endpoint, model `qwen4-max`, thinking off).

```bash
# in the Terminal; the key is only read from the environment, never stored in a file
export DASHSCOPE_API_KEY="paste-your-qwen-key-here"
export SUBTRANS_MODEL=qwen          # optional: makes qwen the default so you can skip --model

python subtrans.py setup --model qwen
python subtrans.py run "<youtube url or video file>" --model qwen
```

- The key must be created for the same region as `base_url` (the profile uses Singapore). If your provider gives a
  different base URL or model id, edit the `qwen` entry in `models.json`.
- When a free quota runs out, the program stops with progress saved. Run the same command again, or switch `--model`,
  and it resumes where it stopped.
- Keep `enable_thinking` off for subtitles: thinking tokens count as output and use up a free allowance quickly.

### Will it handle a 10-hour video?

OCR runs locally, so only the glossary, series brief and translation steps use the API. Rough token budget:

```
requests    = ceil(cues / batch)
per request = fixed + (batch + 2*overlap) * t_in + batch * t_out
total       = requests * per request   (+ glossary and brief passes)
```

Each request sends fixed instructions (prompt, matching glossary terms, brief), the batch plus `overlap` context lines on
each side, and returns one line per cue; input and output tokens are billed. With ~12 cues/min, batch 60, overlap 8,
fixed ~3,000, t_in ~15 and t_out ~25 tokens: about 7,200 cues, 120 requests, ~5,600 tokens each, so ~0.7M tokens for
translation and ~0.9M with the glossary and brief passes. That is close to a 1M-token free allowance, so check your
provider's quota. The numbers are estimates; the program saves progress, so it can finish across several runs.

## Troubleshooting

- **`model '...' not found`**: the error lists the models your key can use; put one in `"model"` in `models.json`.
- **`daily free quota is used up`**: run the same command again after the quota resets; it resumes where it stopped.
- **`[untranslated] ...` lines**: usually garbled OCR, or a line Gemini's safety filter blocked.
- **`[?]` prefix**: the translator marked a line it had to guess.
- **Missing subtitles or ad text left in**: adjust `--crop-y`/`--crop-x` using `preview`, or add `--remove REGEX`.

## Notes

- Only use this on videos you have the right to download and subtitle.
- Your API key is read from the environment and is never stored in the repo.
