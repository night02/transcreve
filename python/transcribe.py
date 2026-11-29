#!/usr/bin/env python3
"""Worker de transcricao: recebe um audio e emite eventos JSON linha a linha."""

import argparse
import json
import os
import sys
import time


def emit(payload):
    print(json.dumps(payload, ensure_ascii=False), flush=True)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--audio", required=True)
    parser.add_argument("--output", required=True)
    parser.add_argument("--model", default="small")
    parser.add_argument("--language", default="pt")
    parser.add_argument("--models-dir", default=None)
    parser.add_argument("--device", default="auto")
    parser.add_argument("--compute-type", default="auto")
    args = parser.parse_args()

    try:
        emit({"type": "status", "message": "Preparando modelo Whisper..."})

        try:
            from faster_whisper import WhisperModel
        except ImportError as exc:
            raise RuntimeError(
                "faster-whisper nao esta instalado. Rode: .venv\\Scripts\\python.exe -m pip install faster-whisper"
            ) from exc

        kwargs = {}
        if args.models_dir:
            os.makedirs(args.models_dir, exist_ok=True)
            kwargs["download_root"] = args.models_dir

        model = WhisperModel(
            args.model,
            device=args.device,
            compute_type=args.compute_type,
            **kwargs,
        )

        language = None if args.language == "auto" else args.language
        emit({"type": "status", "message": "Transcrevendo o audio..."})

        started = time.time()
        segments, info = model.transcribe(
            args.audio,
            language=language,
            beam_size=5,
            vad_filter=True,
            vad_parameters={"min_silence_duration_ms": 500},
            word_timestamps=False,
            condition_on_previous_text=False,
            initial_prompt=(
                "Transcricao em portugues do Brasil."
                if args.language == "pt" else None
            ),
        )

        result = []
        for segment in segments:
            text = (segment.text or "").strip()
            if not text:
                continue
            result.append(
                {
                    "i": len(result),
                    "start": round(float(segment.start), 3),
                    "end": round(float(segment.end), 3),
                    "text": text,
                }
            )
            if len(result) % 10 == 0:
                emit(
                    {
                        "type": "progress",
                        "segments": len(result),
                        "elapsed": round(time.time() - started, 1),
                    }
                )

        with open(args.output, "w", encoding="utf-8") as handle:
            json.dump(
                {
                    "language": info.language,
                    "language_probability": round(float(info.language_probability or 0), 4),
                    "duration": round(float(info.duration), 3),
                    "segments": result,
                },
                handle,
                ensure_ascii=False,
                indent=2,
            )

        emit(
            {
                "type": "done",
                "segments": len(result),
                "language": info.language,
                "duration": round(float(info.duration), 3),
                "elapsed": round(time.time() - started, 1),
            }
        )
    except Exception as exc:  # noqa: BLE001 - qualquer falha volta para a UI
        emit({"type": "error", "message": str(exc)})
        sys.exit(1)


if __name__ == "__main__":
    main()
