"""Tests for ad removal (daosub/cleaning/)."""
import unittest

from daosub.cleaning.ad_patterns import strip_ads
from daosub.cleaning.pipeline import clean_samples


class CleaningPipeline(unittest.TestCase):
    def make_samples(self):
        """A long-lived banner ('21094.com ...') glued to some dialogue lines, 0.25 s apart."""
        lines = ["你好，师兄", "今日我要突破金丹境", "不可能，你怎么会有这样的修为", "天道无情，万物为刍狗"]
        samples, t = [], 0.0
        for k in range(300):
            line = lines[(k // 12) % len(lines)] if k % 12 < 9 else ""
            banner = " 21094.com 官方直营 成就你的赢家之路" if k % 3 else ""
            samples.append([round(t, 3), (line + banner).strip(), round(t, 3), 1, round(t + 0.25, 3)])
            t += 0.25
        return {"dt": 0.25, "sim": 0.75, "min_votes": 2, "samples": samples}

    def test_banner_is_learned_and_removed_but_dialogue_stays(self):
        raw, cues, model, report = clean_samples(self.make_samples())
        text = " ".join(c["zh"] for c in cues)
        self.assertNotIn("21094", text)
        self.assertNotIn("赢家", text)
        self.assertIn("今日我要突破金丹境", text)
        self.assertIn("21094.com", model["domains"])

    def test_video_without_ads_changes_nothing(self):
        samples = [[i * 0.25, "今日我要突破金丹境" if i < 8 else "", i * 0.25, 1, i * 0.25 + 0.25] for i in range(12)]
        raw, cues, model, report = clean_samples({"dt": 0.25, "sim": 0.75, "min_votes": 2, "samples": samples})
        self.assertEqual(raw, cues)
        self.assertEqual(model["learned"], [])


class StripAds(unittest.TestCase):
    def test_plain_text_is_untouched(self):
        self.assertEqual(strip_ads("你好，师兄"), "你好，师兄")


if __name__ == "__main__":
    unittest.main()
