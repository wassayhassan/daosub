"""Tests for turning OCR readings into cues (daosub/subtitles/cues.py)."""
import unittest

from daosub.subtitles.cues import build_cues, same_line


def reading(t, text):
    """One OCR reading in the samples format: [time, text, onset, cont, until]."""
    return [t, text, t, 1, t + 0.25]


class SameLine(unittest.TestCase):
    def test_small_ocr_mistake_is_the_same_line(self):
        self.assertTrue(same_line("今日我要突破金丹境", "今日我要突坡金丹境"))

    def test_different_lines_are_different(self):
        self.assertFalse(same_line("你好，师兄", "走吧，我们回去"))


class BuildCues(unittest.TestCase):
    def test_consecutive_readings_become_one_cue(self):
        samples = [reading(0.0, "你好师兄"), reading(0.25, "你好师兄"), reading(0.5, "你好师兄"),
                   reading(0.75, ""), reading(1.0, "")]
        cues = build_cues(samples, 0.25)
        self.assertEqual(len(cues), 1)
        self.assertEqual(cues[0]["zh"], "你好师兄")
        self.assertEqual(cues[0]["id"], 1)

    def test_text_seen_only_once_is_dropped_as_flicker(self):
        samples = [reading(0.0, "闪"), reading(0.25, ""), reading(0.5, "")]
        self.assertEqual(build_cues(samples, 0.25), [])

    def test_majority_reading_wins_over_ocr_noise(self):
        samples = [reading(0.0, "今日我要突破"), reading(0.25, "今日我要突坡"), reading(0.5, "今日我要突破"),
                   reading(0.75, "今日我要突破"), reading(1.0, "")]
        self.assertEqual(build_cues(samples, 0.25)[0]["zh"], "今日我要突破")


if __name__ == "__main__":
    unittest.main()
