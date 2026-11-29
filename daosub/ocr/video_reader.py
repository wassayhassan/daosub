"""Getting frames out of a video file.
  video_info()  frames per second, frame count, width, height
  crop_box()    pixel box of the subtitle strip from the --crop-x/--crop-y fractions
  iter_frames() hands out every frame (cropped, gray) with its exact timestamp (ffmpeg, OpenCV fallback)
Change this file if frames are read wrongly, or to support another way of decoding video.
"""

import re
import shutil
import subprocess
import sys
from pathlib import Path
from daosub.constants import OPEN_HINT


# Opens the video and returns (frames per second, number of frames, width, height) using OpenCV (cv2), a computer-
# vision library.
def video_info(path):
    import cv2
    cap = cv2.VideoCapture(path)
    if not cap.isOpened():
        sys.exit(f"cannot open {path}\n{OPEN_HINT}")
    info = (cap.get(cv2.CAP_PROP_FPS) or 25.0, int(cap.get(cv2.CAP_PROP_FRAME_COUNT) or 0),
            int(cap.get(cv2.CAP_PROP_FRAME_WIDTH)), int(cap.get(cv2.CAP_PROP_FRAME_HEIGHT)))
    cap.release()
    return info


# Subtitles live in a strip at the bottom of the picture. This turns the fractions you give (--crop-y 0.78 1.0
# means the bottom 22%) into pixel coordinates.
def crop_box(w, h, a):
    """Pixel box (x0, y0, x1, y1) of the subtitle strip from the --crop-x/--crop-y fractions.
    Rounded to even pixels: video is stored with half-resolution colour, and ffmpeg would round an odd crop."""
    def even(v):
        return int(v) // 2 * 2
    return even(w * a.crop_x[0]), even(h * a.crop_y[0]), even(w * a.crop_x[1]), even(h * a.crop_y[1])


# Hands out the video's frames one by one (a 'generator': it gives one frame at a time instead of loading the
# whole video into memory). Only the cropped subtitle strip, in gray, is passed on. It uses ffmpeg (fast, with
# hardware decoding on a Mac) and falls back to OpenCV if ffmpeg is missing.
def iter_frames(video, a, t_from=None, t_to=None):
    """Yield (time_sec, grayscale crop) for EVERY frame, with its real timestamp. Returns (generator, expected
    number of samples). Every frame is needed to time subtitles to the exact frame; only a few per second are OCR'd.
    Default reader: ffmpeg with hardware decoding (VideoToolbox on a Mac) sending just the cropped strip in gray.
    Fallback: OpenCV."""
    import numpy as np
    fps, nframes, w, h = video_info(video)
    x0, y0, x1, y1 = crop_box(w, h, a)
    t_from = t_from or 0.0
    expected = max(int(((t_to if t_to is not None else nframes / fps) - t_from) * a.sample_fps), 1)
    # Preferred path: let ffmpeg decode the video.
    if a.reader == "ffmpeg" and shutil.which("ffmpeg"):
        import queue
        import threading
        cw, ch = x1 - x0, y1 - y0
        # showinfo reports each frame's real timestamp on stderr; setpts then renumbers the frames so ffmpeg never
        # drops one for an irregular timestamp (that would put frames and timestamps out of step).
        # Build the ffmpeg command line as a list of words: decode with hardware help, crop to the subtitle strip,
        # and send raw gray pixels to stdout (the 'output pipe').
        cmd = ["ffmpeg", "-nostdin", "-hide_banner", "-hwaccel", "auto", "-copyts"]  # hw decoding; real timestamps
        if t_from:
            cmd += ["-ss", f"{t_from:.3f}"]
        cmd += ["-i", video, "-an", "-sn", "-vf", f"crop={cw}:{ch}:{x0}:{y0},showinfo,setpts=N",
                "-fps_mode", "passthrough", "-pix_fmt", "gray", "-f", "rawvideo", "-"]

        # gen() is the generator that yields (time, frame) pairs, ffmpeg version.
        def gen():
            log = open(Path(a.work) / f"ffmpeg-{int(t_from)}.log", "w")  # one log per segment
            # Start ffmpeg as a separate program and read its output through a pipe.
            proc = subprocess.Popen(cmd, stdout=subprocess.PIPE, stderr=subprocess.PIPE, bufsize=cw * ch * 8)
            times = queue.Queue()

            # ffmpeg reports each frame's exact timestamp on its error channel; this small helper (running in its
            # own thread) collects them.
            def read_stderr():  # frame timestamps in, everything else to ffmpeg.log
                for line in iter(proc.stderr.readline, b""):
                    m = re.search(rb"Parsed_showinfo.*? pts_time:\s*([-\d.e]+)", line)
                    if m:
                        times.put(float(m.group(1)))
                    elif b"Parsed_showinfo" not in line:
                        log.write(line.decode("utf-8", "replace"))
                times.put(None)

            threading.Thread(target=read_stderr, daemon=True).start()
            size = cw * ch
            try:
                while True:
                    buf = proc.stdout.read(size)
                    t = times.get() if len(buf) == size else None
                    if t is None or (t_to is not None and t > t_to):
                        break
                    yield t, np.frombuffer(buf, np.uint8).reshape(ch, cw)
            finally:
                proc.kill()
                proc.wait()
                log.close()

        return gen(), expected

    import cv2

    # Same generator, OpenCV version (slower fallback).
    def gen():
        cap = cv2.VideoCapture(video)
        i = 0
        if t_from:
            cap.set(cv2.CAP_PROP_POS_FRAMES, int(t_from * fps))
            i = int(cap.get(cv2.CAP_PROP_POS_FRAMES))  # where the seek really landed
        while True:
            ok, frame = cap.read()
            if not ok or (t_to is not None and i / fps > t_to):
                break
            yield i / fps, cv2.cvtColor(frame[y0:y1, x0:x1], cv2.COLOR_BGR2GRAY)
            i += 1
        cap.release()

    return gen(), expected
