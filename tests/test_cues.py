"""Tests for turning OCR readings into cues (daosub/subtitles/cues.py)."""
import unittest

from daosub.subtitles.cues import build_cues, merge_neighbours, same_line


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


class SplitLineRegressions(unittest.TestCase):
    """One on-screen line must stay ONE cue even when the OCR reads it a little differently (the repeat bug)."""

    def test_partial_reading_while_fading_in_is_the_same_line(self):
        self.assertTrue(same_line("我娶了", "我娶了老李的女儿"))

    def test_banner_only_reading_is_still_not_the_same_as_a_line_with_the_banner(self):
        self.assertFalse(same_line("21094.com 官方直营", "你好师兄 21094.com 官方直营"))

    def test_short_line_with_one_wrong_character_is_the_same_line(self):
        self.assertTrue(same_line("你好吗", "你好马"))
        self.assertTrue(same_line("什么？", "什么?"))

    def test_punctuation_only_difference_is_the_same_line(self):
        self.assertTrue(same_line("什么？", "什么"))

    def test_finished_short_cues_that_differ_by_a_character_are_not_glued(self):
        for a, b in (("不可能", "不可以"), ("我不信", "我不服")):
            cues = [{"id": 1, "start": 0.0, "end": 1.0, "zh": a}, {"id": 2, "start": 1.2, "end": 2.0, "zh": b}]
            self.assertEqual(len(merge_neighbours(cues)), 2, (a, b))

    def test_sustained_change_to_a_similar_short_line_makes_a_new_cue(self):
        samples = [reading(0.0, "不可能"), reading(0.25, "不可能"), reading(0.5, "不可能"),
                   reading(0.75, "不可以"), reading(1.0, "不可以"), reading(1.25, "不可以"), reading(1.5, "")]
        self.assertEqual([c["zh"] for c in build_cues(samples, 0.25)], ["不可能", "不可以"])

    def test_different_short_lines_stay_different(self):
        self.assertFalse(same_line("好的", "走吧"))
        self.assertFalse(same_line("你好吗", "我走了"))

    def test_fade_in_partial_first_reading_does_not_split_the_cue(self):
        samples = [reading(0.0, "我娶了"), reading(0.25, "我娶了"), reading(0.5, "我娶了老李的女儿"),
                   reading(0.75, "我娶了老李的女儿"), reading(1.0, "我娶了老李的女儿"), reading(1.25, "")]
        cues = build_cues(samples, 0.25)
        self.assertEqual([c["zh"] for c in cues], ["我娶了老李的女儿"])

    def test_short_line_flipping_between_two_readings_stays_one_cue(self):
        samples = [reading(0.0, "什么？"), reading(0.25, "什么?"), reading(0.5, "什么？"),
                   reading(0.75, "什么?"), reading(1.0, "什么？"), reading(1.25, "")]
        self.assertEqual(len(build_cues(samples, 0.25)), 1)

    def test_two_really_different_lines_still_become_two_cues(self):
        samples = [reading(0.0, "你好师兄"), reading(0.25, "你好师兄"), reading(0.5, "今日我要突破"),
                   reading(0.75, "今日我要突破"), reading(1.0, "")]
        self.assertEqual(len(build_cues(samples, 0.25)), 2)

    def test_neighbour_pieces_close_together_are_glued_and_the_complete_reading_is_kept(self):
        cues = [{"id": 1, "start": 0.0, "end": 1.0, "zh": "我娶了"},
                {"id": 2, "start": 1.2, "end": 2.0, "zh": "我娶了老李的女儿"}]
        out = merge_neighbours(cues)
        self.assertEqual(len(out), 1)
        self.assertEqual((out[0]["start"], out[0]["end"], out[0]["zh"]), (0.0, 2.0, "我娶了老李的女儿"))

    def test_same_line_repeated_after_a_real_pause_stays_two_cues(self):
        cues = [{"id": 1, "start": 0.0, "end": 1.0, "zh": "快跑"}, {"id": 2, "start": 3.0, "end": 4.0, "zh": "快跑"}]
        self.assertEqual(len(merge_neighbours(cues)), 2)


if __name__ == "__main__":
    unittest.main()
