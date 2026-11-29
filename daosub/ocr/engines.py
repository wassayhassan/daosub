"""The OCR engines: picture in, text out.
  make_ocr(engine, min_conf) returns a function that reads one image. Engines: Apple Vision (Mac, fast)
  or RapidOCR (any computer). To add another OCR engine, add a branch here and nothing else.
"""

import os
import sys


# The OCR engine returns many small text boxes. This function puts boxes that are on the same row side by side
# (left to right) and joins different rows with a space, so we get one string per picture.
def _group_rows(items):
    """items: (y_top 0..1, x, text) per detected text box. Boxes on the same row are joined left to right
    without a space; separate rows are joined with a space (so 'clean' can tell a banner row apart)."""
    # rows maps a (rounded) vertical position to the boxes found on that row.
    rows = {}
    for y, x, t in items:
        # Put each box under its row. y*20 rounded gives about 20 possible row positions.
        rows.setdefault(round(y * 20), []).append((x, t))
    return " ".join("".join(t for _, t in sorted(rows[k])) for k in sorted(rows))


# Builds the OCR function. 'engine' picks Apple Vision (Mac only, fast) or RapidOCR (works on any computer).
# 'min_conf' (0 to 1) throws away readings the engine is not confident about. It returns a function: give it an
# image, get the text back.
def make_ocr(engine, min_conf):
    import cv2
    # Test hook for developers: lets a test swap in a fake OCR. You can ignore this.
    if os.environ.get("SUBTRANS_TEST_OCR"):  # only for the test suite: a stand-in OCR engine from a file
        import runpy
        return runpy.run_path(os.environ["SUBTRANS_TEST_OCR"])["make_ocr"](engine, min_conf)
    # --- Option 1: Apple Vision, built into macOS and fast (uses the Neural Engine chip) ---
    if engine == "vision":  # Apple Vision: fast, accurate for Chinese, runs on the Neural Engine
        import objc
        import Vision
        from Foundation import NSData

        # run(crop) takes one image and returns the text found in it.
        def run(crop):
            # Turn the image into PNG bytes in memory, because Vision wants an encoded image.
            ok, buf = cv2.imencode(".png", crop)
            if not ok:
                return ""
            raw = buf.tobytes()
            # Apple's frameworks are written in Objective-C. This 'pool' makes sure the memory used by each call
            # is released afterwards.
            with objc.autorelease_pool():  # each call (and thread) frees its own Objective-C objects
                data = NSData.dataWithBytes_length_(raw, len(raw))
                handler = Vision.VNImageRequestHandler.alloc().initWithData_options_(data, {})
                req = Vision.VNRecognizeTextRequest.alloc().init()
                req.setRecognitionLevel_(Vision.VNRequestTextRecognitionLevelAccurate)
                # Look for Simplified and Traditional Chinese.
                req.setRecognitionLanguages_(["zh-Hans", "zh-Hant"])
                req.setUsesLanguageCorrection_(False)  # correction "fixes" names into common words
                handler.performRequests_error_([req], None)
                items = []
                # Each 'observation' is one box of text the engine found.
                for obs in req.results() or []:
                    cands = obs.topCandidates_(1)
                    if not cands or cands[0].confidence() < min_conf:
                        continue
                    box = obs.boundingBox()  # normalized, origin bottom-left
                    items.append((1.0 - (box.origin.y + box.size.height), box.origin.x, str(cands[0].string())))
            return _group_rows(items)

        return run

    # --- Option 2: RapidOCR, a free OCR that runs anywhere (slower than Vision) ---
    if engine == "rapid":  # cross-platform fallback (pip install rapidocr-onnxruntime)
        from rapidocr_onnxruntime import RapidOCR
        eng = RapidOCR()

        # Same job as the Vision version above, using RapidOCR.
        def run(crop):
            res, _ = eng(cv2.cvtColor(crop, cv2.COLOR_GRAY2BGR) if crop.ndim == 2 else crop)
            h = max(crop.shape[0], 1)
            return _group_rows([(box[0][1] / h, box[0][0], txt) for box, txt, score in (res or [])
                                if float(score) >= min_conf])

        return run

    # Neither engine name matched: stop with a clear message.
    sys.exit(f"unknown OCR engine: {engine}")
