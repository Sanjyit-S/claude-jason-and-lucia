"""Lucia's own offline voice (Kokoro-82M, Apache-2.0). No cloud, no subscription.

stdin  : {"op": "say", "text": "...", "voice": "Lucía", "speed": 1.0} | {"op": "stop"}
stdout : ready | {"event": "speaking"} | {"event": "done"} | {"event": "failed", "error": "..."}

Sentences are synthesized one ahead of playback and streamed through a single OutputStream
with trailing silence so Windows WASAPI / Bluetooth drivers never clip the final words.
"""
import json
import re
import sys
import threading
from pathlib import Path
from queue import Empty, Queue

import numpy as np
import onnxruntime as ort
import sounddevice as sd
from kokoro_onnx import Kokoro

MODELS = Path(__file__).resolve().parent.parent / "models"
options = ort.SessionOptions()
options.intra_op_num_threads = 4
session = ort.InferenceSession(str(MODELS / "kokoro.onnx"), sess_options=options, providers=["CPUExecutionProvider"])
engine = Kokoro.from_session(session, str(MODELS / "voices.bin"))
style = engine.get_voice_style

# Three female voices. Lucía is her signature voice: warm American English with a touch of
# Kokoro's Spanish speaker, because Lucía is Puerto Rican.
VOICES = {
    "Lucía": style("af_heart") * 0.50 + style("af_bella") * 0.30 + style("ef_dora") * 0.20,
    "Isabel": style("af_bella") * 0.75 + style("af_nicole") * 0.25,
    "Elena": style("bf_emma") * 0.80 + style("bf_isabella") * 0.20,
}

# Puerto Rican Spanish pronounces her name [lu.ˈsi.a] (seseo: an "s", never "th"; stress on the í).
# English phonemizers say "LOO-shuh", so the name is spliced in as fixed phonemes.
NAME = re.compile(r"\bluc[ií]a\b", re.IGNORECASE)
NAME_PHONEMES = "lusˈiːa"
MAX_CHUNK_CHARS = 220
MAX_PHONEMES = 450


def phonemes(text):
    parts = NAME.split(text)
    spoken = [engine.tokenizer.phonemize(part, "en-us") if part.strip() else "" for part in parts]
    joined = ""
    for i, piece in enumerate(spoken):
        if i:
            joined += " " + NAME_PHONEMES + " "
        joined += piece
    return re.sub(r"\s+", " ", joined).strip()


def clean(text):
    text = re.sub(r"```.*?```", " ", str(text or ""), flags=re.S)  # never read code blocks aloud
    text = re.sub(r"https?://\S+", "", text)
    text = re.sub(r"(?m)^\s*(?:[•\-*]+|\d+[.)])\s+(?:\[[ xX]\]\s*)?", "", text)
    text = re.sub(r"[*_#>`|\[\]]", "", text)
    lines = [re.sub(r"\s+", " ", ln).strip() for ln in re.split(r"[\r\n]+", text)]
    lines = [ln for ln in lines if ln]
    out = []
    for ln in lines:
        out.append(ln if re.search(r"[.!?…:]$", ln) else ln + ".")
    return " ".join(out).strip()


def split_long(chunk, limit=MAX_CHUNK_CHARS):
    if len(chunk) <= limit:
        return [chunk]
    parts = []
    rest = chunk.strip()
    while len(rest) > limit:
        window = rest[:limit]
        cut = max(window.rfind(", "), window.rfind("; "), window.rfind(": "), window.rfind(" — "))
        if cut < limit // 3:
            cut = window.rfind(" ")
        if cut <= 0:
            cut = limit
        parts.append(rest[:cut + 1].strip())
        rest = rest[cut + 1:].strip()
    if rest:
        parts.append(rest)
    return parts


def sentences(text):
    cleaned = clean(text)
    if not cleaned:
        return []
    raw_chunks = []
    for piece in re.split(r"(?<=[.!?…])\s+", cleaned):
        if piece.strip():
            raw_chunks.extend(split_long(piece.strip()))
    merged = []
    for chunk in raw_chunks:
        if merged and len(merged[-1]) < 40 and len(merged[-1]) + 1 + len(chunk) <= MAX_CHUNK_CHARS:
            merged[-1] += " " + chunk
        elif chunk:
            merged.append(chunk)
    return merged[:24]


def split_phonemes(ph, limit=MAX_PHONEMES):
    if len(ph) <= limit:
        return [ph] if ph else []
    parts = []
    rest = ph
    while len(rest) > limit:
        cut = rest.rfind(" ", 0, limit)
        if cut <= 0:
            cut = limit
        parts.append(rest[:cut].strip())
        rest = rest[cut:].strip()
    if rest:
        parts.append(rest)
    return [p for p in parts if p]


synth_lock = threading.Lock()
play_lock = threading.Lock()
generation = 0
lock = threading.Lock()
out = threading.Lock()


def synthesize(text, voice="Lucía", speed=1.0):
    with synth_lock:
        ph = phonemes(text)
        if not ph:
            return np.zeros(0, dtype=np.float32), 24000
        style_vec = VOICES.get(voice, VOICES["Lucía"])
        spd = max(0.5, min(2.0, float(speed)))
        chunks = []
        rate = 24000
        for part in split_phonemes(ph):
            samples, rate = engine.create(part, voice=style_vec, speed=spd, is_phonemes=True)
            arr = np.asarray(samples, dtype=np.float32).reshape(-1)
            if len(arr):
                chunks.append(arr)
        if not chunks:
            return np.zeros(0, dtype=np.float32), rate
        return np.concatenate(chunks), rate


def wav_bytes(samples, rate):
    import io
    import wave
    buffer = io.BytesIO()
    with wave.open(buffer, "wb") as wav:
        wav.setnchannels(1)
        wav.setsampwidth(2)
        wav.setframerate(rate)
        wav.writeframes((np.clip(samples, -1, 1) * 32767).astype("<i2").tobytes())
    return buffer.getvalue()


def emit(event, **extra):
    with out:
        print(json.dumps({"event": event, **extra}), flush=True)


def write_interruptible(stream, samples, rate, ticket):
    # Write in ~60 ms slices so stop/new speech interrupts cleanly without racing global sd.stop()
    step = max(256, int(rate * 0.06))
    for i in range(0, len(samples), step):
        if ticket != generation:
            return False
        stream.write(samples[i:i + step])
    return ticket == generation


def speak(ticket, request):
    chunks = sentences(request.get("text", ""))
    if not chunks:
        return
    audio = Queue(maxsize=3)
    voice_name = request.get("voice", "Lucía")
    speed = request.get("speed", 1.0)

    def produce():
        produced = False
        try:
            for sentence in chunks:
                if ticket != generation:
                    break
                try:
                    samples, rate = synthesize(sentence, voice_name, speed)
                except Exception as error:
                    emit("failed", error=str(error))
                    continue
                if ticket != generation:
                    break
                if len(samples):
                    audio.put((samples, rate))
                    produced = True
        finally:
            audio.put(None)
        if not produced and ticket == generation:
            emit("done")

    threading.Thread(target=produce, daemon=True).start()

    with play_lock:
        if ticket != generation:
            return
        started = False
        stream = None
        stream_rate = None
        try:
            while True:
                try:
                    item = audio.get(timeout=30)
                except Empty:
                    break
                if item is None or ticket != generation:
                    break
                samples, rate = item
                if not len(samples):
                    continue
                if stream is None or stream_rate != rate:
                    if stream is not None:
                        try:
                            stream.stop()
                            stream.close()
                        except Exception:
                            pass
                    stream = sd.OutputStream(samplerate=rate, channels=1, dtype="float32")
                    stream.start()
                    stream_rate = rate
                if not started:
                    emit("speaking")
                    started = True
                    # Brief 40 ms lead-in so Windows audio / Bluetooth wakes before the first syllable
                    lead = np.zeros(int(rate * 0.04), dtype=np.float32)
                    if not write_interruptible(stream, lead, rate, ticket):
                        break
                else:
                    # Brief natural pause between sentences inside the same open stream
                    gap = np.zeros(int(rate * 0.09), dtype=np.float32)
                    if not write_interruptible(stream, gap, rate, ticket):
                        break
                if not write_interruptible(stream, samples, rate, ticket):
                    break
            if stream is not None and started and ticket == generation:
                # Pad 320 ms of trailing silence before closing so WASAPI / Bluetooth never clips the end
                tail = np.zeros(int(stream_rate * 0.32), dtype=np.float32)
                write_interruptible(stream, tail, stream_rate, ticket)
        except Exception as error:
            emit("failed", error=str(error))
        finally:
            if stream is not None:
                try:
                    if ticket != generation:
                        stream.abort()
                    else:
                        stream.stop()
                    stream.close()
                except Exception:
                    pass
        if ticket == generation and started:
            emit("done")


def main():
    global generation
    synthesize("Ready.", "Lucía")  # warm the model so the first reply is quick
    print("ready", flush=True)
    for line in sys.stdin:
        try:
            request = json.loads(line)
        except ValueError:
            continue
        with lock:
            generation += 1
            ticket = generation
        if request.get("op") == "say" and request.get("text"):
            threading.Thread(target=speak, args=(ticket, request), daemon=True).start()


if __name__ == "__main__":
    if "--check" in sys.argv:
        assert phonemes("LUCIA") == phonemes("Lucía") == NAME_PHONEMES, phonemes("Lucía")
        for name in VOICES:
            samples, rate = synthesize("Hi, I'm Lucía. Your reply is ready.", name)
            assert len(samples) > rate, name
            print(name, f"{len(samples) / rate:.2f}s")
        if "--wav" in sys.argv:
            target = sys.argv[sys.argv.index("--wav") + 1]
            text = sys.argv[sys.argv.index("--wav") + 2]
            voice = sys.argv[sys.argv.index("--wav") + 3] if len(sys.argv) > sys.argv.index("--wav") + 3 else "Lucía"
            Path(target).write_bytes(wav_bytes(*synthesize(text, voice)))
        sys.exit(0)
    main()
