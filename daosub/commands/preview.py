"""Command `preview`: save the subtitle strip of one frame and show what OCR reads (check the crop first).
"""

import sys
from pathlib import Path
from daosub.constants import OPEN_HINT
from daosub.ocr.engines import make_ocr
from daosub.ocr.video_reader import crop_box


# COMMAND 'preview': saves the cropped subtitle strip of one frame as an image and shows what OCR reads there. Use
# it to check the crop BEFORE a long OCR run.
def cmd_preview(a):
    """Save the subtitle crop at one timestamp and show what OCR reads there."""
    import cv2
    cap = cv2.VideoCapture(a.video)
    if not cap.isOpened():
        sys.exit(f"cannot open {a.video}\n{OPEN_HINT}")
    cap.set(cv2.CAP_PROP_POS_MSEC, a.at * 1000)
    ok, frame = cap.read()
    if not ok:
        sys.exit("could not read a frame at that time")
    x0, y0, x1, y1 = crop_box(frame.shape[1], frame.shape[0], a)
    crop = frame[y0:y1, x0:x1]
    work = Path(a.work)
    work.mkdir(parents=True, exist_ok=True)
    out = work / "preview_crop.png"
    cv2.imwrite(str(out), crop)
    print(f"saved crop: {out}  (size {crop.shape[1]}x{crop.shape[0]})")
    print("OCR:", make_ocr(a.engine, a.min_conf)(crop) or "(nothing found)")
