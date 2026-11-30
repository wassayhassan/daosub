"""Talking to the AI service.
  LLM  one model profile: complete() sends a request and returns the text; it spaces requests apart,
       retries failures and turns each kind of API error into the right action.
Works with any service that copies OpenAI's API format (Gemini, Qwen, Sophea...), chosen in models.json.
"""

import os
import re
import sys
import time
from daosub.llm.errors import QuotaExhausted, error_text, retry_delay
from daosub.llm.usage import USAGE
from daosub.utils.timing import stamp


# LLM = large language model, the AI that translates. This class wraps one model setting (a 'profile' from
# models.json). complete() sends one request and returns the AI's text. It also handles pacing, retries and the
# different kinds of API errors.
class LLM:
    """One model profile. complete() is safe to call from several threads.
    parallel: how many requests may run at once (keep 1 on a free tier).
    min_interval: seconds between the starts of two requests, to stay under a requests-per-minute limit."""

    # Sets up the connection to the AI service.
    def __init__(self, name, profile):
        self.name, self.p = name, profile
        self.parallel = max(1, int(profile.get("parallel", 1)))
        if profile["provider"] != "openai":
            sys.exit(f"unknown provider '{profile['provider']}' for model profile '{name}'")
        # The 'openai' library is only a client. It can talk to ANY service that copies OpenAI's API format
        # (Gemini, Qwen, Sophea...) by changing base_url.
        from openai import OpenAI
        key_env = profile.get("api_key_env") or ""
        # The API key is read from an environment variable that you set in the terminal. It is never stored in a
        # file.
        key = os.environ.get(key_env, "") if key_env else "none"
        if not key:
            sys.exit(f"set the {key_env} environment variable for model profile '{name}'\n"
                     f"  e.g.  export {key_env}=\"your-key\"" + (f"   (get a key: {profile['key_help']})" if profile.get("key_help") else ""))
        # max_retries=0: we do our own retrying below so we can print what happens.
        # ${NAME} in base_url is replaced by that environment variable (Alibaba's address contains your workspace ID).
        base_url = os.path.expandvars(profile.get("base_url") or "")
        if "${" in base_url or "$" in base_url:
            sys.exit(f"base_url for '{name}' needs an environment variable that is not set: {profile.get('base_url')}\n"
                     f"  e.g.  export ALIBABA_WORKSPACE_ID=\"your-workspace-id\"")
        self.client = OpenAI(base_url=base_url or None, api_key=key,
                             timeout=profile.get("timeout", 600), max_retries=0)
        import threading
        self._lock, self._next = threading.Lock(), 0.0

    # Waits if needed so two requests never start closer than 'min_interval' seconds (avoids 'too many requests
    # per minute' errors). The lock keeps this safe when several threads call at once.
    def _throttle(self):
        gap = float(self.p.get("min_interval", 0))
        if gap <= 0:
            return
        with self._lock:
            now = time.time()
            wait = self._next - now
            self._next = max(now, self._next) + gap
        if wait > 5:
            print(f"[{stamp()}] [{self.name}] spacing requests: waiting {wait:.0f}s", file=sys.stderr)
        if wait > 0:
            time.sleep(wait)

    # When a model name is wrong, ask the service which models this key CAN use and show them.
    def _models_hint(self):
        try:
            ids = sorted(m.id.split("/")[-1] for m in self.client.models.list().data)
            hint = self.p.get("model_hint") or "flash"
            shown = [i for i in ids if hint in i.lower()] or ids
            return "\nModels this key can use include: " + ", ".join(shown[:25]) + "   (all: python subtrans.py models)"
        except Exception:
            return ""

    # Sends ONE request to the AI and returns its text. 'system' = standing instructions, 'user' = the actual
    # material to work on.
    # Failures are handled by their HTTP status code (a number the server sends back): 401/403 bad key -> stop
    # with advice; 402 no credit or used-up free quota -> stop cleanly with progress saved; 404 unknown model ->
    # show valid names; 429 too many requests -> wait and retry; 5xx or no connection -> wait longer each time (up
    # to 7 tries).
    def complete(self, system, user, max_tokens=None):
        last, attempt, limited, server_errors = None, 0, 0, 0
        # Try up to 7 times (and up to 10 rate-limit waits).
        while attempt < 7 and limited < 10:
            self._throttle()
            try:
                # Build the request settings: which model, how long a reply may be, how 'creative' (temperature),
                # and the two messages.
                kw = dict(model=self.p["model"],
                          # reasoning_budget: extra room for models whose thinking cannot be switched off and counts against max_tokens
                          max_tokens=(max_tokens or self.p.get("max_tokens", 8000)) + int(self.p.get("reasoning_budget", 0)),
                          temperature=self.p.get("temperature", 0.2), extra_body=self.p.get("extra_body"),
                          messages=[{"role": "system", "content": system}, {"role": "user", "content": user}])
                if self.p.get("reasoning_effort"):  # Gemini: thinking level (low = fast and cheap)
                    kw["reasoning_effort"] = self.p["reasoning_effort"]
                import threading
                with self._lock:
                    USAGE["requests"] += 1
                    n = USAGE["requests"]
                tag, t_req = f"[{self.name}] request #{n}", time.time()
                print(f"[{stamp()}] {tag}: sent {len(user):,} characters, waiting for the reply...", file=sys.stderr)
                done_evt = threading.Event()

                def beat():  # a sign of life while the model is thinking
                    while not done_evt.wait(30):
                        print(f"[{stamp()}] {tag}: still waiting ({time.time() - t_req:.0f}s)...", file=sys.stderr)

                threading.Thread(target=beat, daemon=True).start()
                try:
                    r = self.client.chat.completions.create(**kw)
                finally:
                    done_evt.set()
                u = getattr(r, "usage", None)
                if u:
                    with self._lock:
                        USAGE["in"] += getattr(u, "prompt_tokens", 0) or 0
                        USAGE["out"] += getattr(u, "completion_tokens", 0) or 0
                print(f"[{stamp()}] {tag}: reply received in {time.time() - t_req:.1f}s"
                      + (f" ({getattr(u, 'prompt_tokens', '?')} in / {getattr(u, 'completion_tokens', '?')} out tokens)" if u else ""),
                      file=sys.stderr)
                if not r.choices:  # e.g. the reply was blocked by a safety filter
                    return ""
                return r.choices[0].message.content or ""
            except Exception as e:
                # Remember the error, then decide what to do from its status code.
                last = e
                status = getattr(e, "status_code", None)
                if status == 402:  # e.g. Sophea: the organisation has no credit left
                    raise QuotaExhausted(f"no credit left (402): {error_text(e)}")
                if status == 403 and re.search(r"quota|FreeTierOnly|free tier|exhaust|insufficient", error_text(e), re.I):
                    raise QuotaExhausted(error_text(e))  # e.g. Qwen "Free quota only" switch: free tokens used up
                if status in (401, 403):
                    sys.exit(f"[{self.name}] the API refused the key ({status}): {e}\n"
                             f"Check {self.p.get('api_key_env')} (and that the key matches this base_url/region)"
                             + (f" - new key: {self.p['key_help']}" if self.p.get("key_help") else "") + ".")
                if status == 404:
                    sys.exit(f"[{self.name}] model '{self.p['model']}' not found (404). Fix \"model\" in models.json."
                             + self._models_hint())
                if status == 429:  # rate limit: per minute (wait and go on) or per day (stop, resume later)
                    msg = error_text(e)
                    if re.search(r"PerDay|per day|daily", msg, re.I):
                        raise QuotaExhausted(msg)
                    limited += 1
                    wait = retry_delay(e) or min(90, 10 * 2 ** (limited - 1))
                    print(f"  [{self.name}] rate limit; waiting {wait:.0f}s", file=sys.stderr)
                    time.sleep(wait + 1)
                    continue
                if status == 400:  # this request was rejected (e.g. too long); callers retry with smaller pieces
                    print(f"  [{self.name}] request rejected (400): {str(e)[:300]}", file=sys.stderr)
                    return ""
                # 5xx = Google's servers had a problem (often "overloaded" on the free tier); no status = the
                # connection dropped. Both usually clear up within a few minutes, so wait longer each time (~5 min).
                wait = min(90, 5 * 2 ** attempt)
                attempt += 1
                detail = re.sub(r"\s+", " ", error_text(e))[:200]
                print(f"  [{self.name}] API error ({e.__class__.__name__}{f' {status}' if status else ''}): {detail}\n"
                      f"    retry {attempt}/7 in {wait}s", file=sys.stderr)
                if status and status >= 500:
                    server_errors += 1
                    if server_errors == 2 and "reasoning_effort" in kw and not self.p.get("_no_effort"):
                        # some models reject the thinking setting with a 500 instead of a clear 400
                        print(f"  [{self.name}] trying without the reasoning_effort setting", file=sys.stderr)
                        self.p = dict(self.p, reasoning_effort=None, _no_effort=True)
                time.sleep(wait)
        raise RuntimeError(f"[{self.name}] the API kept failing ({last}). Your progress is saved; check your internet "
                           f"connection and https://aistudio.google.com/status, then run the same command again.")

    # Runs fn on each item. With parallel > 1 several run at once. Results keep their order.
    def map(self, fn, items):
        """fn over items, up to self.parallel at a time; results in order."""
        if self.parallel <= 1 or len(items) <= 1:
            return [fn(x) for x in items]
        from concurrent.futures import ThreadPoolExecutor
        with ThreadPoolExecutor(self.parallel) as pool:
            return list(pool.map(fn, items))
