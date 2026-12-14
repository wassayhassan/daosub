"""Tests for ad removal (daosub/cleaning/)."""
import unittest

from daosub.cleaning.ad_patterns import strip_ads, strip_ai_notice_en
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


class AiNotice(unittest.TestCase):
    def test_chinese_notice_is_removed_alone_and_beside_dialogue(self):
        self.assertEqual(strip_ads("AI生成，纯属虚构，请勿当真"), "")
        self.assertEqual(strip_ads("你死了吗？ AI生成。纯属虚构，请勿当真。"), "你死了吗？")
        self.assertEqual(strip_ads("Al生成 纯属虚构 请勿当真"), "")   # OCR read the I as an l

    def test_dialogue_is_untouched(self):
        self.assertEqual(strip_ads("请勿当真，师兄只是说笑"), "请勿当真，师兄只是说笑")

    def test_english_notice_variants(self):
        for notice in ("AI-generated fiction. Don't take it as real.",
                       "AI-generated. Pure fiction—don't take it to heart.",
                       "AI- generated fiction. Please don't take it as real.",
                       "AI-generated. Purely fictional. Do not take it as real.",
                       "AI-generated fiction. For entertainment only.",
                       "AI-generated fiction."):
            self.assertEqual(strip_ai_notice_en(notice), "", notice)
            self.assertEqual(strip_ai_notice_en("Didn't I die? " + notice), "Didn't I die?", notice)
        self.assertEqual(strip_ai_notice_en("Since you're back, AI-generated fiction. Don't take it as real."),
                         "Since you're back")
        self.assertEqual(strip_ai_notice_en("Nothing to remove here."), "Nothing to remove here.")


if __name__ == "__main__":
    unittest.main()
