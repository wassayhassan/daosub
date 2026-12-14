"""Fixed knowledge about burned-in ads (gambling banners), as patterns.
  AD_PATTERNS / DOMAIN / AD_WORDS / SUSPECT   what ads look like
  strip_ads()      removes known ad phrases from a text
  strip_ai_notice_en()  removes the translated "AI-generated, pure fiction" notice from English text
  looks_like_ad()  is this text ad-like?
Change this file to teach the program a NEW KIND of ad that it should always remove.
"""

import functools
import re


# Some uploads burn gambling-ad banners into the picture next to the subtitles. OCR reads them as if they were
# subtitles, so they must be removed. This list holds ad phrases already seen (as regex patterns).
AD_PATTERNS = (
    r"(?:投注|官方|官网|网址)\s*[:：]?\s*\S*?\.(?:com|net|cn|cc|vip|top|xyz)\S*",       # "官方网址：xxx.com"
    r"[A-Za-z0-9-]*\d{3,}[A-Za-z0-9-]*\.(?:com|net|cn|cc|vip|top|xyz)\b[A-Za-z0-9/._-]*",  # 21094.com
    r"彩票棋牌百家乐", r"篮球足球世界杯", r"合法合规博彩平台", r"值得信赖姚记娱乐",
    # The "AI-generated, pure fiction, don't take it to heart" notice some uploads burn into the picture. OCR can
    # misread the Latin letters (AI -> Al), so a few look-alikes are accepted. The notice is removed as a whole.
    r"(?:本?内容?由?\s*)?[AＡ][IlＩ1|]\s*生成[，,。.、\s]*(?:内容)?[，,。.、\s]*(?:纯属虚[构拟]|仅供娱乐)?[，,。.、\s]*"
    r"(?:请?勿当真|切勿当真|请?不要当真)?[，,。.、\s]*",
    r"纯属虚[构拟][，,。.、\s]*(?:请?勿当真|切勿当真|请?不要当真)?[，,。.、\s]*",
)


# Finds web addresses with 3 or more digits, like '21094.com' (typical of ad banners).
DOMAIN = re.compile(r"[A-Za-z0-9-]*\d{3,}[A-Za-z0-9-]*\.(?:com|net|cn|cc|vip|top|xyz)\b")


# Gambling-ad vocabulary. A cue containing one of these is NOT removed for that alone (dialogue can be about
# gambling); these words only help decide whether a phrase that keeps coming back is a banner.
# Gambling vocabulary. Seeing one of these alone does NOT delete a line (real dialogue can mention gambling). It
# only helps decide whether a phrase that keeps coming back is a banner.
AD_WORDS = re.compile(r"博彩|百家乐|彩票|棋牌|投注|下注|赢家之路|赞助播出|姚记|直营|电竞|小赌怡情|提现|注册即送|立即注册")


# Used for the final "does anything still look like an ad?" warning.
# Used at the end for a warning: 'something here still looks like an ad'.
SUSPECT = re.compile(r"\.(?:com|net|cn|cc|vip|top|xyz)\b|www\.|博彩|彩票|百家乐|棋牌|公众号|微信|订阅")


# lru_cache remembers results, so this (slow) regex is built only once per set of extra patterns.
@functools.lru_cache(maxsize=16)
def _ad_regex(extra):
    return re.compile("|".join(f"(?:{p})" for p in AD_PATTERNS + tuple(extra)))


# Deletes the known ad phrases (plus any you passed with --remove) from a text and tidies the spaces.
def strip_ads(text, extra=()):
    """Remove the fixed ad phrases plus any --remove regexes, and tidy the spaces."""
    return re.sub(r"\s+", " ", _ad_regex(tuple(extra or ())).sub(" ", text)).strip()


# True if the text contains gambling words or an ad-style web address.
def looks_like_ad(s):
    return bool(AD_WORDS.search(s) or DOMAIN.search(s))


# The English form of the same notice. The translator normally never sees it (it is removed from the Chinese first),
# but if OCR damaged it so that it slipped through, the model translates it, and it comes out worded differently
# each time ("AI-generated fiction. Don't take it as real.", "AI-generated. Pure fiction—don't take it to heart."...).
AI_NOTICE_EN = re.compile(
    r"""\s*AI[-\s]*generated
        (?:\s+fiction)?\.?
        (?:\s*Pure(?:ly)?\s+fiction(?:al)?[.\s—–-]*)?
        (?:\s*(?:Please\s+)?(?:do\s+not|don['’]t)\s+take\s+it\s+(?:as\s+real|to\s+heart)\.?)?
        (?:\s*For\s+entertainment\s+only\.?)?""",
    re.I | re.X,
)


# Deletes that notice from a translated line. Returns '' when nothing else is left (write_srt skips empty lines).
def strip_ai_notice_en(text):
    """Remove the translated AI-generated notice from an English subtitle; '' if only the notice was there."""
    out = re.sub(r"\s+", " ", AI_NOTICE_EN.sub("", text)).strip()
    return out.rstrip(", ") if out.endswith(",") else out
