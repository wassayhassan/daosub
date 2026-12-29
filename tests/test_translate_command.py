"""Test that `translate` continues from another model's saved progress (switching models when a quota runs out)."""
import json
import re
import tempfile
import unittest
from argparse import Namespace
from pathlib import Path
from unittest import mock

from daosub.commands.translate import cmd_translate
from tests.test_translation import FakeLLM, cues


class SwitchModel(unittest.TestCase):
    def test_second_model_only_translates_what_the_first_did_not(self):
        with tempfile.TemporaryDirectory() as d:
            work = Path(d)
            all_cues = cues(10)
            (work / "cues.json").write_text(json.dumps(all_cues), encoding="utf-8")
            # model A finished the first 6 lines before its quota ran out
            from daosub.translation.translator import translate_cues
            translate_cues(FakeLLM(), all_cues, [], "", batch=3, quiet=True, start=0, end=6,
                           checkpoint=work / "en.model-a.partial.json")

            asked = []

            class RecordingLLM(FakeLLM):
                p = {}

                def complete(self, system, user, max_tokens=None):
                    asked.extend(re.findall(r"^(\d+)\|", user.split("TRANSLATE THESE")[1], re.M))
                    return super().complete(system, user, max_tokens)

            args = Namespace(work=str(work), context=None, model="model-b", models_file="x", fresh=False,
                             batch=5, overlap=1, lead=0.0)
            with mock.patch("daosub.commands.translate.get_llm", return_value=RecordingLLM()):
                cmd_translate(args)

            self.assertTrue(set(asked) <= {"7", "8", "9", "10"}, asked)  # never re-sends lines 1-6
            self.assertTrue((work / "en.model-b.srt").exists())


if __name__ == "__main__":
    unittest.main()
