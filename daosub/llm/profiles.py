"""Model profiles (models.json).
  load_profiles()  read the profiles
  get_llm(name)    create the LLM object for a profile name such as 'sophea'
"""

import json
import sys
from pathlib import Path
from daosub.llm.client import LLM


# Reads models.json and returns the model settings (ignoring keys that start with _ such as _readme).
def load_profiles(path):
    p = Path(path)
    if not p.exists():
        sys.exit(f"models file not found: {p}")
    return {k: v for k, v in json.loads(p.read_text(encoding="utf-8")).items() if not k.startswith("_")}


# Looks up a profile by name (for example 'sophea') and creates the LLM object for it.
def get_llm(name, models_file):
    profiles = load_profiles(models_file)
    if name not in profiles:
        sys.exit(f"model '{name}' not in {models_file}. Available: {', '.join(profiles)}")
    return LLM(name, profiles[name])
