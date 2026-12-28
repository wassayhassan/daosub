"""Video frame extraction, interactive OCR crop preview, and HTTP Range video streaming."""

import base64
import mimetypes
import time
from pathlib import Path
from types import SimpleNamespace
from typing import Any, Dict, Tuple

from fastapi import HTTPException, Request
from fastapi.responses import StreamingResponse

from daosub.ocr.engines import make_ocr
from daosub.ocr.video_reader import crop_box


def extract_frame_bgr(video_path: Path, at: float) -> Tuple[Any, Dict[str, Any]]:
    """Decode one video frame near timestamp `at` (seconds) using OpenCV."""
    import cv2

    cap = cv2.VideoCapture(str(video_path))
    if not cap.isOpened():
        raise HTTPException(status_code=500, detail=f"Cannot open video: {video_path.name}")
    try:
        fps = cap.get(cv2.CAP_PROP_FPS) or 25.0
        nframes = int(cap.get(cv2.CAP_PROP_FRAME_COUNT) or 0)
        duration = (nframes / fps) if (fps and nframes) else 0.0
        target = max(0.0, min(at, max(duration - 0.1, 0.0))) if duration > 0 else max(0.0, at)
        cap.set(cv2.CAP_PROP_POS_MSEC, target * 1000.0)
        ok, frame = cap.read()
        if not ok or frame is None:
            # Fallback to frame 0 if seek overshot
            cap.set(cv2.CAP_PROP_POS_MSEC, 0.0)
            ok, frame = cap.read()
            if not ok or frame is None:
                raise HTTPException(status_code=422, detail="Could not read video frame at that timestamp")
            target = 0.0
        h, w = frame.shape[:2]
        meta = {
            "at": round(target, 3),
            "width": int(w),
            "height": int(h),
            "fps": round(float(fps), 3),
            "duration": round(float(duration), 3),
        }
        return frame, meta
    finally:
        cap.release()


def encode_frame_jpeg(video_path: Path, at: float, max_width: int = 1280) -> Tuple[bytes, Dict[str, Any]]:
    """Extract a frame as JPEG bytes (downscaled only if wider than max_width) with full original dimensions in meta."""
    import cv2

    frame, meta = extract_frame_bgr(video_path, at)
    h, w = frame.shape[:2]
    if max_width and w > max_width:
        scale = max_width / float(w)
        resized = cv2.resize(frame, (int(w * scale), int(h * scale)), interpolation=cv2.INTER_AREA)
    else:
        resized = frame
    ok, buf = cv2.imencode(".jpg", resized, [int(cv2.IMWRITE_JPEG_QUALITY), 85])
    if not ok:
        raise HTTPException(status_code=500, detail="Failed to encode video frame")
    return buf.tobytes(), meta


def run_ocr_preview(
    video_path: Path,
    at: float,
    crop_x: Tuple[float, float],
    crop_y: Tuple[float, float],
    engine: str,
    min_conf: float = 0.3,
) -> Dict[str, Any]:
    """Crop the frame at `at` and run OCR, returning text, pixel coordinates, and PNG preview."""
    import cv2

    t0 = time.time()
    frame, meta = extract_frame_bgr(video_path, at)
    h, w = frame.shape[:2]
    cx0 = max(0.0, min(1.0, float(crop_x[0])))
    cx1 = max(cx0 + 0.01, min(1.0, float(crop_x[1])))
    cy0 = max(0.0, min(1.0, float(crop_y[0])))
    cy1 = max(cy0 + 0.01, min(1.0, float(crop_y[1])))
    args_like = SimpleNamespace(crop_x=[cx0, cx1], crop_y=[cy0, cy1])
    x0, y0, x1, y1 = crop_box(w, h, args_like)
    x1 = max(x0 + 2, min(w, x1))
    y1 = max(y0 + 2, min(h, y1))
    crop = frame[y0:y1, x0:x1]

    ocr_fn = make_ocr(engine, float(min_conf))
    text = ocr_fn(crop) or ""
    elapsed_ms = int(round((time.time() - t0) * 1000))

    ok, buf = cv2.imencode(".png", crop)
    crop_b64 = base64.b64encode(buf.tobytes()).decode("ascii") if ok else ""

    return {
        "text": text,
        "elapsed_ms": elapsed_ms,
        "engine": engine,
        "at": meta["at"],
        "frame_size": {"width": w, "height": h},
        "crop_px": {"x0": x0, "y0": y0, "x1": x1, "y1": y1, "width": x1 - x0, "height": y1 - y0},
        "crop_image_data_url": f"data:image/png;base64,{crop_b64}" if crop_b64 else "",
    }


def stream_video_range(video_path: Path, request: Request) -> StreamingResponse:
    """Serve a video file with HTTP 206 Range support for smooth browser playback and seeking."""
    if not video_path.exists():
        raise HTTPException(status_code=404, detail="Video file not found")

    file_size = video_path.stat().st_size
    content_type = mimetypes.guess_type(str(video_path))[0] or "video/mp4"
    range_header = request.headers.get("range")
    chunk_size = 1024 * 512

    if not range_header:
        def iter_full():
            with open(video_path, "rb") as f:
                while True:
                    data = f.read(chunk_size)
                    if not data:
                        break
                    yield data

        return StreamingResponse(
            iter_full(),
            media_type=content_type,
            headers={
                "Accept-Ranges": "bytes",
                "Content-Length": str(file_size),
            },
        )

    try:
        units, _, rng = range_header.partition("=")
        if units.strip().lower() != "bytes":
            raise ValueError("Unsupported range unit")
        start_s, _, end_s = rng.split(",")[0].partition("-")
        if start_s == "":
            length = int(end_s)
            start = max(0, file_size - length)
            end = file_size - 1
        else:
            start = int(start_s)
            end = int(end_s) if end_s else file_size - 1
        if start >= file_size or start > end:
            raise HTTPException(status_code=416, detail="Requested range not satisfiable")
        end = min(end, file_size - 1)
    except HTTPException:
        raise
    except Exception:
        raise HTTPException(status_code=416, detail="Malformed Range header")

    content_length = end - start + 1

    def iter_range():
        with open(video_path, "rb") as f:
            f.seek(start)
            remaining = content_length
            while remaining > 0:
                data = f.read(min(chunk_size, remaining))
                if not data:
                    break
                remaining -= len(data)
                yield data

    return StreamingResponse(
        iter_range(),
        status_code=206,
        media_type=content_type,
        headers={
            "Accept-Ranges": "bytes",
            "Content-Range": f"bytes {start}-{end}/{file_size}",
            "Content-Length": str(content_length),
        },
    )
