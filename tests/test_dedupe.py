"""Tests for joining split subtitles (daosub/subtitles/dedupe.py)."""
import unittest

from daosub.subtitles.dedupe import merge_repeated_text


def cue(i, start, end, zh=None):
    return {"id": i, "start": start, "end": end, "zh": zh or f"line{i}"}  # different Chinese by default (OCR variants)


class MergeRepeatedText(unittest.TestCase):
    def test_touching_cues_with_same_text_become_one(self):
        cues = [cue(1, 0.0, 1.0), cue(2, 1.0, 2.0)]
        out = merge_repeated_text(cues, {1: "Hello", 2: "Hello"})
        self.assertEqual(len(out), 1)
        self.assertEqual((out[0]["id"], out[0]["start"], out[0]["end"]), (1, 0.0, 2.0))

    def test_a_real_pause_keeps_a_repeated_line(self):
        cues = [cue(1, 0.0, 1.0), cue(2, 3.0, 4.0)]
        self.assertEqual(len(merge_repeated_text(cues, {1: "What?", 2: "What?"})), 2)

    def test_different_text_is_never_joined(self):
        cues = [cue(1, 0.0, 1.0), cue(2, 1.0, 2.0)]
        self.assertEqual(len(merge_repeated_text(cues, {1: "Hello", 2: "Goodbye"})), 2)

    def test_chain_of_three_pieces_becomes_one_and_input_is_untouched(self):
        cues = [cue(1, 0.0, 1.0), cue(2, 1.0, 2.0), cue(3, 2.2, 3.0)]
        out = merge_repeated_text(cues, {1: "A", 2: "A", 3: "A"})
        self.assertEqual([(c["start"], c["end"]) for c in out], [(0.0, 3.0)])
        self.assertEqual(cues[0]["end"], 1.0)

    def test_same_chinese_said_twice_is_kept(self):
        cues = [cue(1, 0.0, 1.0, "住手"), cue(2, 1.0, 2.0, "住手")]
        self.assertEqual(len(merge_repeated_text(cues, {1: "Stop!", 2: "Stop!"})), 2)

    def test_gap_zero_turns_it_off(self):
        cues = [cue(1, 0.0, 1.0), cue(2, 1.0, 2.0)]
        self.assertEqual(len(merge_repeated_text(cues, {1: "A", 2: "A"}, gap=0)), 2)


if __name__ == "__main__":
    unittest.main()
