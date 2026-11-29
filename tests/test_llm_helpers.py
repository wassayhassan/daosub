"""Tests for reply parsing and prompt building (daosub/llm/)."""
import unittest

from daosub.llm.prompts import build_user, fmt_glossary, select_glossary
from daosub.llm.replies import parse_json, strip_think


class Replies(unittest.TestCase):
    def test_json_inside_code_fence(self):
        self.assertEqual(parse_json('```json\n{"1": "Hello"}\n```'), {"1": "Hello"})

    def test_broken_json_gives_empty_result_so_caller_retries(self):
        self.assertEqual(parse_json("sorry, no"), {})
        self.assertEqual(parse_json("nope", kind="array"), [])

    def test_reasoning_block_is_dropped(self):
        self.assertEqual(strip_think("<think>hmm</think>answer"), "answer")


class Prompts(unittest.TestCase):
    glossary = [{"zh": "金丹", "en": "Golden Core", "note": "realm"}]

    def test_glossary_line_format(self):
        self.assertEqual(fmt_glossary(self.glossary), "金丹 = Golden Core  (realm)")

    def test_small_glossary_is_sent_whole(self):
        self.assertEqual(select_glossary(self.glossary, "无关的文字"), self.glossary)

    def test_request_contains_ids_glossary_and_context(self):
        chunk = [{"id": 7, "zh": "突破金丹"}]
        msg = build_user(chunk, [{"id": 6, "zh": "前一句"}], [{"id": 8, "zh": "后一句"}], self.glossary, "A brief.", {})
        for part in ("SERIES CONTEXT", "A brief.", "金丹 = Golden Core", "7|突破金丹", '"7"'):
            self.assertIn(part, msg)


if __name__ == "__main__":
    unittest.main()
