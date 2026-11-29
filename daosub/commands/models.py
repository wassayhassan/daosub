"""Command `models`: list the model names your API key can use.
"""

import sys
from daosub.llm.profiles import get_llm


# COMMAND 'models': prints which model names your API key can use.
def cmd_models(a):
    """list the model IDs the API key of a profile can use"""
    llm = get_llm(a.model, a.models_file)
    try:
        ids = sorted(m.id for m in llm.client.models.list().data)
    except Exception as e:
        sys.exit(f"could not list models: {e}")
    print("\n".join(ids) or "(no models returned)")
