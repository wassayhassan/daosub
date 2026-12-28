# Architecture

How the code is organised, so you can change one feature without breaking the others.

## Map

```
subtrans.py              launcher: `python subtrans.py <command>` (same as `python -m daosub <command>`)
models.json              model profiles (provider URL, model name, batch size, ...)
daosub/                  the program
  cli.py                 the command-line menu: reads the options, runs the chosen command
  constants.py           shared constants (Chinese-character pattern, video file types)
  commands/              ONE FILE PER COMMAND; they only call the feature modules below
    run.py, run_support.py   everything for one video, in order (+ its helpers)
    ocr.py  clean.py  context.py  glossary.py  translate.py  bakeoff.py
    mux.py  download.py  preview.py  models.py  setup.py  web.py
  web/                   FastAPI backend for the web UI
    app.py                 FastAPI app factory + CORS
    config.py              work root, models path, OCR engine detection, BYOK key extraction
    jobs.py                async subprocess runner + live SSE log streaming + cancellation
    projects.py            work folder discovery, settings persistence, status summaries
    preview.py             frame extraction, live OCR preview, HTTP Range video streaming
    routes.py              REST & SSE endpoints under /api/*
web/                     Next.js (App Router, TypeScript, Tailwind) web studio frontend
  src/app/api/[...path]/ runtime streaming proxy to FastAPI backend (BACKEND_URL)
  src/components/        PipelineTab, CropPreviewTab, ContextTab, GlossaryTab, SubtitlesTab, BakeoffTab, SettingsView, JobConsole, NewProjectModal
  ocr/                   reading subtitles from the picture
    engines.py             OCR engines (Apple Vision, RapidOCR)
    video_reader.py        frames out of a video file (ffmpeg / OpenCV)
    subtitle_reader.py     the OCR loop: which frames to read, frame-exact timing
    segments.py            one stretch of the video (long videos run segments in parallel)
  cleaning/              removing burned-in ads
    ad_patterns.py         fixed ad knowledge (patterns)
    ad_model.py            learning one video's ads, cleaning a reading
    pipeline.py            the whole cleaning step
  subtitles/             subtitle data
    cues.py                OCR readings -> timed cues
    srt.py                 writing .srt files
  llm/                   everything about the AI service
    client.py              sending requests, retries, error handling
    profiles.py            models.json -> an LLM object
    prompts.py             ALL instructions and message building
    replies.py             cleaning up / parsing the AI's replies
    errors.py, usage.py    error types, request/token counting
  translation/
    translator.py          batch translation with context, resume and retries
  utils/
    files.py               reading/writing the files in a work folder
    timing.py              clock helpers and the per-step stopwatch
tests/                   automated tests (no internet or video needed)
```

## The flow of `run` (and what each step leaves in the work folder)

```
video --ocr--> samples.json --clean--> cues.json, cues.zh.srt
        --context--> series_context.txt   --glossary--> glossary.json
        --translate--> en.<model>.partial.json --> en.<model>.srt --mux--> final video
```

Every step saves its result, so a rerun continues instead of starting over (the glossary step saves only at the end).

## "I want to change ..." -> edit this

| Change | File |
| --- | --- |
| How the AI is told to translate (tone, rules) | `daosub/llm/prompts.py` |
| Add or switch an AI provider or model | `models.json` (no code needed for OpenAI-compatible services) |
| How requests are retried / which errors stop the run | `daosub/llm/client.py` |
| How lines are batched, retried or resumed | `daosub/translation/translator.py` |
| A new kind of ad to always remove | `daosub/cleaning/ad_patterns.py` |
| How a video's own ads are detected | `daosub/cleaning/ad_model.py` |
| How OCR readings are merged into subtitles / timing rules | `daosub/subtitles/cues.py` |
| Speed vs accuracy of the OCR step | `daosub/ocr/subtitle_reader.py` |
| Add another OCR engine | `daosub/ocr/engines.py` |
| How frames are decoded from the video | `daosub/ocr/video_reader.py` |
| Subtitle file format (wrapping, numbering) | `daosub/subtitles/srt.py` |
| What the time report shows | `daosub/utils/timing.py` |
| The options of a command (flags and defaults) | `daosub/cli.py` |
| What a command does | `daosub/commands/<command>.py` |

## Rules that keep the pieces separate

1. **Dependencies point downward**: `cli` -> `commands` -> feature packages (`ocr`, `cleaning`, `subtitles`, `llm`, `translation`) -> `utils` / `constants`. A feature package never imports a command.
2. **One exception, on purpose**: `commands/run.py` and `commands/run_support.py` call `main()` to run other commands, so they import it inside the function to avoid a circular import.
3. **Commands contain no real logic**: they read options, call the feature code and print results. Logic lives in the feature packages, where it can be tested.
4. **Prompts live only in `llm/prompts.py`.** Settings that belong to a model live only in `models.json`.
5. **Names starting with an underscore are private to their file.** If another file needs a function, make it public (no underscore).

## Adding things

- **A new command**: create `daosub/commands/<name>.py` with `cmd_<name>(a)` (`a` = the parsed options), then register it in `main()` in `daosub/cli.py` (copy an existing `sub.add_parser(...)` block).
- **A new OCR engine**: add a branch in `make_ocr()` in `ocr/engines.py` and its name to the `--engine` choices in `cli.py`.
- **A new feature module**: put it in the package that matches its job, give it a docstring saying what to change there, and add a test in `tests/`.

## Tests

```bash
python -m unittest discover -s tests -t .
```

Run them after any change. They cover cue building, ad cleaning, SRT writing, prompt building, reply parsing and batch translation (with a fake AI), so a change in one feature that breaks another shows up immediately.
