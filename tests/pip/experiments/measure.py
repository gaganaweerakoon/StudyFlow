"""Local CPU probes for the synthetic experiment. No download or persistence."""
import time

start = time.perf_counter()
import io
import json
from pathlib import Path
import resource
import statistics
import subprocess
import sys


def ocr():
    from PIL import Image, ImageDraw, ImageFont

    font = ImageFont.truetype("DejaVuSans.ttf", 32)
    samples = []
    for label in ("10⁻³ mg", "10³ mg", "up", "down"):
        image = Image.new("L", (400, 220), "white")
        draw = ImageDraw.Draw(image)
        if label in ("up", "down"):
            draw.text((10, 0), "velocity", font=font, fill=0)
            draw.line([(40, 45), (40, 190), (380, 190)], fill=0, width=3)
            ends = (170, 60) if label == "up" else (60, 170)
            draw.line([(50, ends[0]), (360, ends[1])], fill=0, width=4)
        else:
            draw.text((30, 75), label, font=font, fill=0)
        buf = io.BytesIO()
        image.save(buf, "PNG")
        before = time.perf_counter()
        result = subprocess.run(
            ["tesseract", "stdin", "stdout", "-l", "eng", "--psm", "6"],
            input=buf.getvalue(), capture_output=True, check=True, timeout=30,
        )
        samples.append([label, result.stdout.decode().strip(), 1000 * (time.perf_counter() - before)])
    print(json.dumps(dict(samples=samples, peakKiB=resource.getrusage(resource.RUSAGE_CHILDREN).ru_maxrss)))


def dense(folder):
    import numpy as np
    import onnxruntime as ort
    from tokenizers import Tokenizer

    data = json.load(sys.stdin)
    tokenizer = Tokenizer.from_file(str(folder / "tokenizer.json"))
    tokenizer.enable_truncation(max_length=512)
    options = ort.SessionOptions()
    options.intra_op_num_threads = 1
    session = ort.InferenceSession(str(folder / "model_quantized.onnx"), options,
                                   providers=["CPUExecutionProvider"])

    def embed(value):
        encoded = tokenizer.encode(value)
        feeds = {"input_ids": [encoded.ids], "attention_mask": [encoded.attention_mask],
                 "token_type_ids": [encoded.type_ids]}
        inputs = {x.name: np.asarray(feeds[x.name], dtype=np.int64) for x in session.get_inputs()}
        # No padding for single inputs. Mean-pool tokens and normalize.
        vector = session.run(None, inputs)[0][0].mean(axis=0)
        return vector / np.linalg.norm(vector)

    vectors = np.stack([embed("passage: " + p) for p in data["passages"]])
    indexed = time.perf_counter()
    ranks, times = [], []
    for query in data["queries"]:
        before = time.perf_counter()
        scores = vectors @ embed("query: " + query)
        ranks.append(np.argsort(-scores, kind="stable")[:3].tolist())
        times.append(1000 * (time.perf_counter() - before))
    usage = resource.getrusage(resource.RUSAGE_SELF)
    print(json.dumps(dict(ranks=ranks, coldIndexMs=1000 * (indexed - start),
                          p50Ms=statistics.median(times), p95Ms=float(np.percentile(times, 95)),
                          peakKiB=usage.ru_maxrss, cpuSeconds=usage.ru_utime + usage.ru_stime,
                          indexBytes=vectors.nbytes)))


if __name__ == "__main__":
    if sys.argv[1] == "--ocr":
        ocr()
    else:
        dense(Path(sys.argv[1]))
