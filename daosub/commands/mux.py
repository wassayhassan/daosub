"""Command `mux`: attach the .srt to the video as a subtitle track without re-encoding.
"""

import subprocess
import sys
from pathlib import Path


# COMMAND 'mux': attaches the .srt to the video as a selectable subtitle track WITHOUT re-encoding the video
# (fast, no quality loss). 'Mux' means combining streams into one file.
def cmd_mux(a):
    """Add the SRT as a soft subtitle track (no re-encoding). .mp4 needs mov_text; .mkv keeps SRT."""
    codec = "mov_text" if Path(a.out).suffix.lower() in (".mp4", ".m4v", ".mov") else "srt"
    cmd = ["ffmpeg", "-y", "-i", a.video, "-i", a.srt, "-map", "0:v", "-map", "0:a?", "-map", "1",
           "-c", "copy", "-c:s", codec, "-metadata:s:s:0", "language=eng", a.out]
    print(" ".join(cmd))
    if subprocess.call(cmd):
        sys.exit(1)
