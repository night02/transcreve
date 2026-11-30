#!/usr/bin/env python3
"""Worker de transcricao: um unico modelo processa um ou varios trechos de audio."""

import argparse
import json
import os
import sys
import time


def emit(payload):
    print(json.dumps(payload, ensure_ascii=False), flush=True)


def read_entries(args):
    """Manifest: [{"audio": caminho, "start": deslocamento_em_segundos}, ...]."""
    if args.manifest:
        with open(args.manifest, "r", encoding="utf-8") as handle:
            entries = json.load(handle)
        if not isinstance(entries, list) or not entries:
            raise RuntimeError("Manifest de transcricao vazio ou invalido.")
        return [(str(item["audio"]), float(item.get("start", 0))) for item in entries]
    return [(args.audio, 0.0)]


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--audio", default=None)
    parser.add_argument("--manifest", default=None)
    parser.add_argument("--output", required=True)
    parser.add_argument("--model", default="small")
    parser.add_argument("--language", default="pt")
    parser.add_argument("--models-dir", default=None)
    parser.add_argument("--device", default="auto")
    parser.add_argument("--compute-type", default="auto")
    parser.add_argument("--beam-size", type=int, default=2)
    args = parser.parse_args()

    try:
        entries = read_entries(args)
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
        try:
            cpu_threads = max(1, int(os.environ.get("WHISPER_THREADS", "0") or 0))
        except ValueError:
            cpu_threads = 0
        if cpu_threads:
            kwargs["cpu_threads"] = cpu_threads

        model = WhisperModel(
            args.model,
            device=args.device,
            compute_type=args.compute_type,
            **kwargs,
        )

        language = None if args.language == "auto" else args.language
        result = []
        duration = 0.0
        started = time.time()

        for index, (audio, offset) in enumerate(entries):
            emit(
                {
                    "type": "status",
                    "message": f"Transcrevendo audio {index + 1} de {len(entries)}...",
                }
            )
            segments, info = model.transcribe(
                audio,
                language=language,
                beam_size=max(1, args.beam_size),
                vad_filter=True,
                vad_parameters={"min_silence_duration_ms": 500},
                word_timestamps=False,
                condition_on_previous_text=False,
                initial_prompt=(
                    "Transcricao em portugues do Brasil."
                    if (args.language == "pt" or language == "pt")
                    else None
                ),
            )

            if language is None and info.language:
                language = info.language
            duration = max(duration, offset + float(info.duration or 0))

            for segment in segments:
                text = (segment.text or "").strip()
                if not text:
                    continue
                result.append(
                    {
                        "i": len(result),
                        "start": round(float(segment.start) + offset, 3),
                        "end": round(float(segment.end) + offset, 3),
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

            emit(
                {
                    "type": "entry",
                    "index": index + 1,
                    "total": len(entries),
                    "segments": len(result),
                }
            )

        with open(args.output, "w", encoding="utf-8") as handle:
            json.dump(
                {
                    "language": language or "",
                    "language_probability": round(float(info.language_probability or 0), 4),
                    "duration": round(duration, 3),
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
                "language": language or "",
                "duration": round(duration, 3),
                "elapsed": round(time.time() - started, 1),
            }
        )
    except Exception as exc:  # noqa: BLE001 - qualquer falha volta para a UI
        emit({"type": "error", "message": str(exc)})
        sys.exit(1)


if __name__ == "__main__":
    main()
