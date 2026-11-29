"""Command `download`: fetch a video with yt-dlp (and save its title/description as context).
"""

from pathlib import Path
from daosub.utils.files import find_video


# Saves the video's title and description as extra context for the translator.
def write_meta(work, info):
    """Keep the video's title/description as a first piece of context."""
    work = Path(work)
    work.mkdir(parents=True, exist_ok=True)
    (work / "context.txt").write_text(
        f"Video title: {info.get('title', '')}\nChannel: {info.get('uploader', '')}\n"
        f"Description: {(info.get('description') or '')[:800]}\n", encoding="utf-8")


# Settings for yt-dlp, the downloader.
def ydl_opts(a, **extra):
    opts = {"noplaylist": True}
    if getattr(a, "cookies_from_browser", None):
        opts["cookiesfrombrowser"] = (a.cookies_from_browser,)
    opts.update(extra)
    return opts


# COMMAND 'download': downloads a video with yt-dlp, preferring H.264 which every Mac can decode in hardware.
def cmd_download(a):
    import yt_dlp
    work = Path(a.work)
    work.mkdir(parents=True, exist_ok=True)
    if find_video(work) and not a.force:
        print(f"video already downloaded: {find_video(work)}")
        return
    h = a.max_height
    fmt = (f"bv*[height<={h}][vcodec^=avc1]+ba[ext=m4a]/bv*[height<={h}][vcodec^=avc1]+ba/"
           f"bv*[height<={h}]+ba/b[height<={h}]/b")  # H.264 first: decodes everywhere, also in hardware
    with yt_dlp.YoutubeDL(ydl_opts(a, format=fmt, merge_output_format="mp4",
                                    outtmpl=str(work / "video.%(ext)s"))) as ydl:
        info = ydl.extract_info(a.url, download=True)
    write_meta(work, info)
    print(f"downloaded: {find_video(work)}")
