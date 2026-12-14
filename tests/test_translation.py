"""Tests for batch translation with a fake AI (no internet needed) - daosub/translation/translator.py."""
import json
import re
import tempfile
import unittest
from pathlib import Path

from daosub.translation.translator import mostly_chinese, translate_cues


class FakeLLM:
    """Stands in for the real AI: answers every line with 'EN<id>'. Optionally skips one line in its first answer."""
    name, parallel = "fake", 1

    def __init__(self, skip_one_first=False):
        self.calls, self.skip_one_first = 0, skip_one_first

    def map(self, fn, items):
        return [fn(i) for i in items]

    def complete(self, system, user, max_tokens=None):
        self.calls += 1
        ids = re.findall(r"^(\d+)\|", user.split("TRANSLATE THESE")[1], re.M)
        if self.skip_one_first and self.calls == 1:
            ids = ids[:-1]
        return json.dumps({i: f"EN{i}" for i in ids})


def cues(n):
    return [{"id": i + 1, "start": i, "end": i + 0.9, "zh": f"第{i}句话"} for i in range(n)]


class Translate(unittest.TestCase):
    def test_every_line_gets_translated_in_batches(self):
        done, flagged, missing = translate_cues(FakeLLM(), cues(12), [], "", batch=5, overlap=1, quiet=True)
        self.assertEqual(done[1], "EN1")
        self.assertEqual(len(done), 12)
        self.assertEqual(missing, [])

    def test_a_skipped_line_is_retried(self):
        llm = FakeLLM(skip_one_first=True)
        done, _, missing = translate_cues(llm, cues(5), [], "", batch=5, overlap=1, quiet=True)
        self.assertEqual(missing, [])
        self.assertGreater(llm.calls, 1)

    def test_checkpoint_lets_a_second_run_skip_finished_lines(self):
        with tempfile.TemporaryDirectory() as d:
            ckpt = Path(d) / "progress.json"
            translate_cues(FakeLLM(), cues(6), [], "", batch=3, quiet=True, checkpoint=ckpt)
            second = FakeLLM()
            done, _, missing = translate_cues(second, cues(6), [], "", batch=3, quiet=True, checkpoint=ckpt)
            self.assertEqual(second.calls, 0)  # nothing left to ask the AI
            self.assertEqual(len(done), 6)

    def test_copied_chinese_is_not_a_translation(self):
        self.assertTrue(mostly_chinese("今日我要突破金丹境"))
        self.assertFalse(mostly_chinese("Today I will break through"))


if __name__ == "__main__":
    unittest.main()


class TestShiftGuards(unittest.TestCase):
    def test_adjacent_duplicate_answers_are_rejected(self):
        from daosub.translation.translator import suspicious_ids
        g = [{"id": 1, "zh": "保养得井井有条"}, {"id": 2, "zh": "甲冑更是日日擦拭"}]
        self.assertEqual(suspicious_ids(g, {1: "Kept in perfect order.", 2: "kept in perfect order"}), {1, 2})

    def test_sentence_pushed_onto_short_fragment_is_rejected(self):
        from daosub.translation.translator import suspicious_ids
        g = [{"id": 1, "zh": "进军"}, {"id": 2, "zh": "出列"}]
        long = "Today, let us show you the difference between the border army and our Imperial Guards."
        self.assertEqual(suspicious_ids(g, {1: long, 2: "Step forward."}), {1})

    def test_normal_answers_pass(self):
        from daosub.translation.translator import suspicious_ids
        g = [{"id": 1, "zh": "你们边军"}, {"id": 2, "zh": "不过是"}]
        self.assertEqual(suspicious_ids(g, {1: "You border troops", 2: "are merely"}), set())

    def test_ocr_variant_of_term_still_selects_glossary_entry(self):
        from daosub.llm.prompts import select_glossary
        gl = [{"zh": "吏部尚书", "en": "Minister of Personnel"}] + [{"zh": f"词{i}号", "en": "x"} for i in range(70)]
        got = select_glossary(gl, "我父亲是更部尚书")
        self.assertIn("吏部尚书", [g["zh"] for g in got])
