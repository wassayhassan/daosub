"""Command `setup`: check ffmpeg, Python packages and the API key, then run a small translation test.
"""

import importlib
import os
import shutil
import sys
import time
from daosub.llm.profiles import get_llm, load_profiles
from daosub.translation.translator import translate_cues


# COMMAND 'setup': checks that ffmpeg, the Python packages and your API key are present, then translates two test
# lines as a smoke test.
def cmd_setup(a):
    missing = False

    # Prints 'ok' or 'MISSING' for one requirement, with how to fix it.
    def check(label, ok, fix):
        nonlocal missing
        print(f"  {'ok     ' if ok else 'MISSING'} {label}" + ("" if ok else f"   -> {fix}"))
        missing = missing or not ok

    profiles = load_profiles(a.models_file)
    prof = profiles.get(a.model)
    if not prof:
        sys.exit(f"model '{a.model}' not in {a.models_file}. Available: {', '.join(profiles)}")
    print("Checking tools and Python packages...")
    check("ffmpeg", shutil.which("ffmpeg") is not None, "brew install ffmpeg")
    if shutil.which("deno") is None:
        print("  note    deno not found; yt-dlp may need a JS runtime for YouTube (brew install deno)")
    mods = [("cv2", "opencv-python"), ("numpy", "numpy"), ("Vision", "pyobjc-framework-Vision"),
            ("yt_dlp", "yt-dlp"), ("openai", "openai")]
    for m, pkg in mods:
        try:
            importlib.import_module(m)
            ok = True
        except Exception:
            ok = False
        check(f"python module {m}", ok, f"pip install {pkg}")
    key_env = prof.get("api_key_env")
    if key_env:
        check(f"API key in ${key_env}", bool(os.environ.get(key_env)),
              f"export {key_env}=\"your-key\"" + (f"  (key: {prof['key_help']})" if prof.get("key_help") else ""))
    if missing:
        sys.exit("Fix the missing items above, then rerun setup.")
    if not a.skip_test:
        print("\nSmoke test: translating two lines with a glossary...")
        llm = get_llm(a.model, a.models_file)
        cues = [{"id": 1, "start": 0, "end": 2, "zh": "他已经结成金丹了"},
                {"id": 2, "start": 2, "end": 4, "zh": "师兄，你的道心不稳"}]
        t0 = time.time()
        done, _, miss = translate_cues(llm, cues, [{"zh": "金丹", "en": "Golden Core"},
                                                   {"zh": "道心", "en": "Dao heart"}], "", quiet=True)
        for c in cues:
            print(f"  {c['zh']}  ->  {done.get(c['id'], '(missing)')}")
        passed = "golden core" in done.get(1, "").lower() and not miss
        print(f"  {'PASS' if passed else 'CHECK THE OUTPUT ABOVE'} ({time.time() - t0:.1f}s)")
    print("\nSetup complete. Try:  python subtrans.py run \"<youtube url or video file>\"")
