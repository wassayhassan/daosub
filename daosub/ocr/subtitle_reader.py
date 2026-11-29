"""The core OCR loop: decide which frames to read, and time each subtitle to the exact frame.
  read_subtitles()  cheap check on every frame, real OCR only when the text pixels changed (the 'gate').
Change this file to tune speed vs. accuracy of the OCR step or the frame-exact timing.
"""

import sys
import time
from collections import deque


# The heart of the OCR step. For EVERY frame we do a very cheap check: are there bright, text-coloured pixels in
# the strip? Only about 4 frames per second are really sent to the (slow) OCR, and only if the text pixels changed
# since the last OCR. This 'gate' makes it fast. We also record the exact frame where each subtitle appeared and
# disappeared.
def read_subtitles(frames, ocr, a, expected):
    """Read the subtitles: OCR a few frames per second, and time each change to the exact frame.

    Every frame gets a cheap check: which pixels are bright enough to be subtitle text (at half resolution).
    Only the frames on the sampling grid (a.sample_fps per second) are OCR'd, and of those only the ones whose text
    pixels changed since the last OCR, re-read at least every ~0.5 s anyway so fades and bright scenes cannot
    freeze a stale reading. OCR calls run in parallel threads.

    For each sample we also record
      onset: the first frame since the previous sample that already looked like this sample,
      cont:  whether it shows the same picture as the previous sample (not judged on bright backgrounds), and
      until: the first frame after it that no longer looks like it (when this picture ended).
    A subtitle then starts at the onset of its first sample and ends at the 'until' of its last one, i.e. on the
    frames where the Chinese appeared and disappeared, even when a short gap between two lines falls between
    samples. 'cont' lets a cue start at the first frame of its picture when OCR could not read that frame yet
    (a fade-in), and keeps one failed OCR reading from splitting a line in two."""
    from concurrent.futures import ThreadPoolExecutor
    import numpy as np

    # How much of the text pixels changed between two frames (0 = identical, 1 = completely different).
    def differs(m1, m2):  # share of the text pixels that changed; robust for short lines as well as long ones
        union = np.count_nonzero(m1 | m2)
        return union > 0 and np.count_nonzero(m1 ^ m2) / union > a.change_thresh

    # Does this frame show the same subtitle picture as a reference frame?
    def like(m, mr, ref, rr):
        """Does frame mask m (text-pixel share mr) show the same picture as ref (share rr)? Also true for a part
        of it: text still fading in or already fading out has its bright pixels almost all inside the finished
        subtitle's."""
        if rr < a.min_text_ratio:
            return mr < a.min_text_ratio
        if mr < a.min_text_ratio:
            return False
        if not differs(m, ref):
            return True
        return rr < 0.25 and np.count_nonzero(m & ~ref) <= 0.1 * mr * m.size

    # Time between OCR samples (4 per second means 0.25 s).
    dt = 1.0 / a.sample_fps
    force_every = max(1, round(a.sample_fps / 2))
    slots, jobs, pending = [], [], deque()  # slots: (time, onset, cont, index of the OCR job whose text, or -1)
    between = []  # (time, text mask, text-pixel share) of the frames since the last sample
    ref_mask, prev_mask, prev_ratio, since, next_tick, t0 = None, None, 0.0, 0, None, time.time()
    untils = []  # per sample: when its picture ended
    # A thread pool lets several OCR calls run at the same time.
    with ThreadPoolExecutor(max_workers=max(1, a.ocr_workers)) as pool:
        for t, gray in frames:
            # Make a black-and-white mask at half resolution: white wherever the pixel is bright enough to be
            # subtitle text.
            mask = gray[::2, ::2] > a.text_thresh
            # The share of the strip that is text-coloured.
            ratio = np.count_nonzero(mask) / mask.size
            if next_tick is None:
                next_tick = t
            # Not on a sampling tick yet: just remember this frame (for exact timing) and move on.
            if t < next_tick - 1e-6:
                between.append((t, mask, ratio))
                continue
            while next_tick <= t + 1e-6:
                next_tick += dt
            empty = ratio < a.min_text_ratio

            if prev_mask is not None:  # when did the previous sample's picture end?
                untils.append(next((tf for tf, mf, rf in between if not like(mf, rf, prev_mask, prev_ratio)), t))
            onset = t
            for tf, mf, rf in reversed(between):
                if not like(mf, rf, mask, ratio):
                    break
                onset = tf
            between = []
            cont = bool(not empty and prev_mask is not None and ratio < 0.25 and prev_ratio >= a.min_text_ratio
                        and (like(prev_mask, prev_ratio, mask, ratio) or like(mask, ratio, prev_mask, prev_ratio)))
            prev_mask, prev_ratio = mask, ratio
            # Gate case 1: almost no bright pixels, so there is no subtitle. Skip OCR.
            if not a.no_gate and empty:
                slots.append((t, onset, cont, -1))  # (almost) no bright pixels: no subtitle
                ref_mask = None
            # Gate case 2: looks the same as the last frame we OCR'd, so reuse that reading. Skip OCR.
            elif not a.no_gate and ref_mask is not None and since < force_every and not differs(mask, ref_mask):
                slots.append((t, onset, cont, len(jobs) - 1))  # same picture as the last frame read
                since += 1
            else:
                # Gate case 3: the picture changed, so send this frame to OCR (it runs in the background).
                jobs.append(pool.submit(ocr, gray))
                slots.append((t, onset, cont, len(jobs) - 1))
                ref_mask, since = mask, 1
                pending.append(jobs[-1])
                while len(pending) > 4 * a.ocr_workers:  # keep memory bounded
                    pending.popleft().result()
            n = len(slots)
            # Every 400 samples print progress and an estimated time left (ETA).
            if n % 400 == 0 and not getattr(a, "quiet", False):
                el = time.time() - t0
                print(f"  {n}/{expected} samples, {len(jobs)} OCR calls, "
                      f"ETA {el / n * max(expected - n, 0) / 60:.1f} min", file=sys.stderr)
        # Wait for all background OCR calls to finish and collect their text.
        texts = [j.result() for j in jobs]
    if slots:
        untils.append(next((tf for tf, mf, rf in between if not like(mf, rf, prev_mask, prev_ratio)),
                           slots[-1][0] + dt))
    return ([[round(t, 3), texts[j] if j >= 0 else "", round(on, 3), int(c), round(u, 3)]
             for (t, on, c, j), u in zip(slots, untils)], len(jobs), dt)
