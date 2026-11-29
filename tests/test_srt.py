"""Tests for subtitle-file writing (daosub/subtitles/srt.py)."""
import tempfile
import unittest
from pathlib import Path

from daosub.subtitles.srt import ts, write_srt


class TimeFormat(unittest.TestCase):
    def test_hours_minutes_seconds_millis(self):
        self.assertEqual(ts(3725.5), "01:02:05,500")

    def test_negative_time_is_clamped_to_zero(self):
        self.assertEqual(ts(-3), "00:00:00,000")


class WriteSrt(unittest.TestCase):
    def test_writes_numbered_blocks_and_skips_empty_text(self):
        cues = [{"id": 1, "start": 0.0, "end": 1.5, "zh": "你好"},
                {"id": 2, "start": 2.0, "end": 3.0, "zh": "再见"}]
        with tempfile.TemporaryDirectory() as d:
            out = Path(d) / "a.srt"
            write_srt(out, cues, {1: "Hello"}, wrap=0)  # cue 2 has no translation -> skipped
            self.assertEqual(out.read_text(encoding="utf-8"), "1\n00:00:00,000 --> 00:00:01,500\nHello\n")


if __name__ == "__main__":
    unittest.main()
