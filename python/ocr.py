"""Lucia GPU OCR sidecar (RapidOCR on DirectML). One base64 image per stdin line, one JSON per stdout line.

Images stay in memory and are discarded after each read.
"""
import base64
import json
import sys
from time import perf_counter

import cv2
import numpy as np
from rapidocr import RapidOCR

engine = RapidOCR(params={
    "EngineConfig.onnxruntime.use_dml": True,
    "EngineConfig.onnxruntime.intra_op_num_threads": 2,
    "Global.use_cls": False,
    "Global.log_level": "error",
    "Det.limit_type": "max",
    "Det.limit_side_len": 1600,
})


def split_line(box, text, words):
    """Splits one detected line into cells where the gap between words is a column gap.

    The detector often merges a whole table row ("Team 3000/min $99") into one box. Word boxes
    from the recogniser put ordinary spaces at ~0 px and column gaps at half a line height or more.
    """
    y = int(box[:, 1].min())
    height = int(box[:, 1].max() - y)
    whole = [dict(x=int(box[:, 0].min()), y=y, width=int(box[:, 0].max() - box[:, 0].min()), height=height, text=text)]
    if not words:
        return whole
    spans = []
    for word in words:
        points = np.asarray(word[2])
        spans.append((str(word[0]), float(points[:, 0].min()), float(points[:, 0].max())))
    spans.sort(key=lambda w: w[1])
    cells, current = [], [spans[0]]
    for word in spans[1:]:
        if word[1] - current[-1][2] > max(8.0, 0.5 * height):
            cells.append(current)
            current = [word]
        else:
            current.append(word)
    cells.append(current)
    if len(cells) == 1:
        # Detector boxes are padded; the word boxes give the true horizontal extent of the text.
        left, right = spans[0][1], max(w[2] for w in spans)
        return [dict(whole[0], x=int(left), width=int(right - left))]
    return [dict(x=int(c[0][1]), y=y, width=int(c[-1][2] - c[0][1]), height=height, text=" ".join(w[0] for w in c)) for c in cells]


def read_image(image):
    start = perf_counter()
    try:
        result = engine(image, return_word_box=True)
        words = result.word_results or ()
    except Exception:  # older engines without word boxes: keep whole lines
        result = engine(image)
        words = ()
    lines = []
    if result.txts:
        for i, (box, text) in enumerate(zip(result.boxes, result.txts)):
            lines.extend(split_line(box, text, words[i] if i < len(words) else None))
    return dict(lines=lines, ms=round(1000 * (perf_counter() - start)))


def sample():
    image = np.full((420, 920, 3), 255, dtype=np.uint8)
    for i, line in enumerate(["Traceback (most recent call last)", 'File "cart.py", line 24', "KeyError: 'price'"]):
        cv2.putText(image, line, (40, 90 + 70 * i), cv2.FONT_HERSHEY_SIMPLEX, 1.1, (0, 0, 0), 2, cv2.LINE_AA)
    return image


if __name__ == "__main__":
    warm = read_image(sample())  # loads the models onto the GPU before the first real capture
    if "--check" in sys.argv:
        print(warm)
        print("repeat ms:", [read_image(sample())["ms"] for _ in range(3)])
        sys.exit(0 if warm["lines"] else 1)
    print("ready", flush=True)
    for data in sys.stdin.buffer:
        try:
            frame = cv2.imdecode(np.frombuffer(base64.b64decode(data), dtype=np.uint8), cv2.IMREAD_COLOR)
            print(json.dumps(read_image(frame)), flush=True)
            del frame
        except Exception:
            print("null", flush=True)
        del data
