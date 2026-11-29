subtrans - Gemini free-tier version
===================================

What changed
- Translation, glossary and series brief now run on the Gemini API (free tier) instead of a
  local Qwen model. No model download, no local server, no memory limits.
- Each glossary request only includes the known terms that occur in that chunk (the full
  glossary made requests huge and caused made-up terms). Terms that never occur in the
  subtitles are dropped automatically.
- Free-tier limits are handled: requests are spaced 7 s apart, a per-minute limit waits as long
  as Gemini asks, and when the daily quota runs out the program stops with progress saved.
  Run the same command again later and it resumes.
- OCR, ad cleaning, download and mux are unchanged.

One-time setup (Terminal, in this folder)
1. Get a free API key: https://aistudio.google.com/apikey
2. Save it so every new Terminal has it:
     echo 'export GEMINI_API_KEY="paste-your-key-here"' >> ~/.zshrc
     source ~/.zshrc
3. Python packages (skip any you already have from before):
     python3 -m venv .venv
     source .venv/bin/activate
     pip install -U opencv-python numpy pyobjc-framework-Vision yt-dlp openai
     brew install ffmpeg
4. Check everything:
     python subtrans.py setup

Each season
     source .venv/bin/activate
     python subtrans.py run "<youtube url or video file>" --base-glossary glossary_s7_cleaned.json

(--base-glossary = last season's cleaned glossary; its terms are kept, new ones added.)

If something goes wrong
- "model 'gemini-3.8-flash' not found": the error lists the models your key can use;
  put one of them in "model" in models.json.
- "daily free quota is used up": run the same command again tomorrow; it resumes.
- "[untranslated] ..." lines: usually garbled OCR, or a line Gemini's safety filter blocked.
