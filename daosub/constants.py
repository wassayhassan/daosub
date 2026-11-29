"""Shared constants used by several features (nothing here does any work).
  CJK        pattern matching one Chinese character (tells subtitles from OCR garbage)
  FLAG       pattern for the '[?]' marker the translator puts on lines it had to guess
  VIDEO_EXTS the video file types we recognise
  OPEN_HINT  advice printed when a video can't be opened
Change this file only for things that really are shared; feature-specific settings live next to their feature.
"""

import re


# A 'regular expression' (regex) is a pattern for finding text. This one matches any single Chinese character. It
# lets us tell real subtitles (which contain Chinese) from OCR garbage (which doesn't).
CJK = re.compile(r"[一-鿿]")   # a reading with no Chinese character is not a subtitle


# The translator is told to start a line with '[?] ' when it had to guess. This pattern finds that marker so we
# can remove it and remember that the line was a guess.
FLAG = re.compile(r"^\s*\[\?\]\s*")     # the translator marks lines it had to guess with "[?] "


# File types we recognise as video.
VIDEO_EXTS = ("mp4", "mkv", "webm", "mov", "m4v", "avi", "ts", "flv")


# Advice shown when a video can't be opened.
OPEN_HINT = ("If the file is HEVC/AV1 or an unusual format, convert it first:\n"
             "  ffmpeg -i input.ext -c:v libx264 -crf 18 -c:a copy output.mp4")
