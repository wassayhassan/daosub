"""Tests for the FastAPI web backend (daosub/web/)."""

import json
import shutil
import tempfile
import unittest
from pathlib import Path

try:
    from fastapi.testclient import TestClient
    from daosub.web.app import create_app
    HAS_WEB_DEPS = True
except ImportError:
    HAS_WEB_DEPS = False


@unittest.skipUnless(HAS_WEB_DEPS, "fastapi/httpx not installed")
class WebApiTests(unittest.TestCase):
    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp(prefix="daosub_web_test_"))
        self.work_root = self.tmp / "work"
        self.work_root.mkdir()
        self.models_file = self.tmp / "models.json"
        self.models_file.write_text(json.dumps({
            "_readme": "test models",
            "gemini": {
                "provider": "openai",
                "base_url": "https://generativelanguage.googleapis.com/v1beta/openai/",
                "api_key_env": "GEMINI_API_KEY",
                "model": "gemini-3.8-flash",
                "temperature": 0.3,
                "max_tokens": 8000,
                "batch": 80,
                "parallel": 1,
                "min_interval": 7,
                "timeout": 300,
            },
        }), encoding="utf-8")

        # Seed one sample project with cues, glossary, context, translations, bakeoff
        self.proj = self.work_root / "ep01"
        self.proj.mkdir()
        (self.proj / "cues.json").write_text(json.dumps([
            {"id": 1, "start": 1.0, "end": 3.5, "zh": "他已经结成金丹了"},
            {"id": 2, "start": 4.0, "end": 14.0, "zh": "师兄，你的道心不稳"},
        ], ensure_ascii=False), encoding="utf-8")
        (self.proj / "en.gemini.json").write_text(json.dumps({
            "1": "He has already formed his Golden Core.",
            "2": "[?] Senior Brother, your Dao heart is unstable.",
        }), encoding="utf-8")
        (self.proj / "en.gemini.srt").write_text(
            "1\n00:00:01,000 --> 00:00:03,500\nHe has already formed his Golden Core.\n\n",
            encoding="utf-8",
        )
        (self.proj / "glossary.json").write_text(json.dumps([
            {"zh": "金丹", "en": "Golden Core", "count": 4},
            {"zh": "道心", "en": "Dao heart", "count": 2, "new": True},
        ], ensure_ascii=False), encoding="utf-8")
        (self.proj / "series_context.txt").write_text("A cultivation drama.\n", encoding="utf-8")
        (self.proj / "bakeoff.md").write_text(
            "# Bakeoff: cues 1-2\n\n"
            "| model | time (s) | missing | flagged [?] | glossary hits |\n"
            "|---|---|---|---|---|\n"
            "| gemini | 4 | 0 | 1 | 2/2 (100%) |\n"
            "| sophea | 3 | 0 | 0 | 2/2 (100%) |\n\n"
            "## Side by side\n\n"
            "| id | zh | gemini | sophea |\n"
            "|---|---|---|---|\n"
            "| 1 | 他已经结成金丹了 | Golden Core | Formed Golden Core |\n",
            encoding="utf-8",
        )

        self.app = create_app(work_root=self.work_root, models_file=self.models_file)
        self.client = TestClient(self.app)

    def tearDown(self):
        shutil.rmtree(self.tmp, ignore_errors=True)

    def test_health_and_system(self):
        r = self.client.get("/api/health")
        self.assertEqual(r.status_code, 200)
        self.assertEqual(r.json()["status"], "ok")

        s = self.client.get("/api/system")
        self.assertEqual(s.status_code, 200)
        body = s.json()
        self.assertIn("default_engine", body)
        self.assertIn("available_engines", body)

    def test_profiles_byok_detection_and_upsert(self):
        r = self.client.get("/api/profiles", headers={"X-Daosub-Keys": json.dumps({"GEMINI_API_KEY": "test-key"})})
        self.assertEqual(r.status_code, 200)
        prof = r.json()["profiles"][0]
        self.assertEqual(prof["name"], "gemini")
        self.assertTrue(prof["ready"])

        # Add a custom profile and confirm it persists without storing secrets
        up = self.client.put("/api/profiles/custom-test", json={
            "provider": "openai",
            "base_url": "https://example.com/v1",
            "api_key_env": "CUSTOM_KEY",
            "model": "custom-model",
            "batch": 50,
            "min_interval": 1,
        })
        self.assertEqual(up.status_code, 200)
        saved = json.loads(self.models_file.read_text(encoding="utf-8"))
        self.assertIn("custom-test", saved)
        self.assertIn("_readme", saved)

        dl = self.client.delete("/api/profiles/custom-test")
        self.assertEqual(dl.status_code, 200)

    def test_projects_list_and_detail(self):
        r = self.client.get("/api/projects")
        self.assertEqual(r.status_code, 200)
        projs = r.json()["projects"]
        self.assertEqual(len(projs), 1)
        self.assertEqual(projs[0]["id"], "ep01")
        self.assertEqual(projs[0]["stats"]["cue_count"], 2)
        self.assertEqual(projs[0]["stats"]["glossary_new_count"], 1)

        d = self.client.get("/api/projects/ep01")
        self.assertEqual(d.status_code, 200)
        self.assertTrue(d.json()["steps"]["brief"])
        self.assertTrue(d.json()["steps"]["glossary"])

        # Path traversal protection
        bad = self.client.get("/api/projects/..%2F..%2Fetc")
        self.assertIn(bad.status_code, (400, 404))

    def test_glossary_and_context_roundtrip(self):
        g = self.client.get("/api/projects/ep01/glossary")
        self.assertEqual(g.status_code, 200)
        self.assertEqual(len(g.json()["items"]), 2)

        upd = self.client.put("/api/projects/ep01/glossary", json={
            "items": [
                {"zh": "金丹", "en": "Golden Core", "count": 4},
                {"zh": "元婴", "en": "Nascent Soul", "note": "realm"},
            ]
        })
        self.assertEqual(upd.status_code, 200)
        self.assertEqual(upd.json()["count"], 2)

        c = self.client.put("/api/projects/ep01/context", json={
            "series_context": "Updated brief.",
            "facts": "Protagonist is Han Li.",
        })
        self.assertEqual(c.status_code, 200)
        c_get = self.client.get("/api/projects/ep01/context").json()
        self.assertIn("Updated brief.", c_get["series_context"])
        self.assertIn("Han Li", c_get["facts"])

    def test_subtitles_edit_and_srt_regeneration(self):
        r = self.client.get("/api/projects/ep01/subtitles?model=gemini")
        self.assertEqual(r.status_code, 200)
        body = r.json()
        self.assertEqual(body["summary"]["total"], 2)
        self.assertEqual(body["summary"]["flagged"], 1)
        self.assertEqual(body["summary"]["long"], 1)

        ed = self.client.put("/api/projects/ep01/subtitles", json={
            "model": "gemini",
            "edits": [
                {"id": 2, "en": "Senior Brother, your Dao heart is wavering."},
            ],
        })
        self.assertEqual(ed.status_code, 200)
        self.assertTrue(ed.json()["en_updated"])
        srt_text = (self.proj / "en.gemini.srt").read_text(encoding="utf-8")
        self.assertIn("your Dao heart is wavering.", " ".join(srt_text.split()))

    def test_bakeoff_and_download(self):
        b = self.client.get("/api/projects/ep01/bakeoff")
        self.assertEqual(b.status_code, 200)
        data = b.json()
        self.assertTrue(data["exists"])
        self.assertEqual(data["models"], ["gemini", "sophea"])
        self.assertEqual(len(data["stats"]), 2)
        self.assertEqual(data["rows"][0]["translations"]["sophea"], "Formed Golden Core")

        dl = self.client.get("/api/projects/ep01/download/en.gemini.srt")
        self.assertEqual(dl.status_code, 200)
        self.assertIn("Golden Core", dl.text)


if __name__ == "__main__":
    unittest.main()
