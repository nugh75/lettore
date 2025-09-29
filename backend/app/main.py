from __future__ import annotations

import asyncio
import base64
import json
from dataclasses import dataclass
from datetime import datetime
from typing import Annotated

from fastapi import Depends, FastAPI, File, Form, HTTPException, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, StreamingResponse

from .config import settings
from .file_utils import SUPPORTED_EXTENSIONS, chunk_text, detect_language, extract_text
from .job_store import JOB_STORE
from .tts_clients import (
    EDGE_TTS_MODELS,
    EDGE_TTS_VOICES,
    OPENAI_TTS_MODELS,
    OPENAI_TTS_VOICES,
    fetch_elevenlabs_voices,
    synthesize_text,
)

app = FastAPI(title="Lettore TTS", version="0.1.0")

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.get("/health")
async def health_check() -> dict[str, str]:
    return {"status": "ok"}


@app.get("/providers/elevenlabs/voices")
async def elevenlabs_voices() -> dict[str, object]:
    voices = await fetch_elevenlabs_voices()

    default_voice_id: str | None = None
    if settings.elevenlabs_voice_id:
        target = settings.elevenlabs_voice_id.strip().lower()
        for voice in voices:
            if target in {voice.voice_id.lower(), voice.name.lower()}:
                default_voice_id = voice.voice_id
                break

    return {
        "count": len(voices),
        "default_voice_id": default_voice_id,
        "voices": [
            {
                "voice_id": voice.voice_id,
                "name": voice.name,
                "category": voice.category,
                "labels": voice.labels or {},
            }
            for voice in voices
        ],
    }


@app.get("/providers/metadata")
async def providers_metadata() -> dict[str, object]:
    providers: dict[str, object] = {
        "openai": {
            "label": "OpenAI TTS",
            "available": bool(settings.openai_api_key),
            "description": "Sintesi neurale con modello GPT-4o mini TTS e voci premium.",
            "voices": OPENAI_TTS_VOICES,
            "models": OPENAI_TTS_MODELS,
            "default_voice": OPENAI_TTS_VOICES[0]["id"] if OPENAI_TTS_VOICES else None,
            "default_model": settings.openai_tts_model,
            "docs_url": "https://platform.openai.com/docs/guides/text-to-speech",
        },
        "elevenlabs": {
            "label": "ElevenLabs",
            "available": bool(settings.elevenlabs_api_key),
            "description": "Voce sintetica ultra-realistica con ampio catalogo di timbri.",
            "voices": [],
            "models": [
                {"id": "eleven_multilingual_v2", "name": "Eleven Multilingual v2"},
                {"id": "eleven_monolingual_v1", "name": "Eleven Monolingual v1"},
                {"id": "eleven_multilingual_v1", "name": "Eleven Multilingual v1 (legacy)"},
                {"id": "eleven_turbo_v2_5", "name": "Eleven Turbo v2.5"},
                {"id": "eleven_turbo_v2", "name": "Eleven Turbo v2"},
            ],
            "default_voice": None,
            "default_model": "eleven_multilingual_v2",
            "docs_url": "https://docs.elevenlabs.io/",
        },
        "edge-tts": {
            "label": "Microsoft Edge TTS",
            "available": True,
            "description": "Voci neural Microsoft con ampia copertura linguistica (utilizza edge-tts).",
            "voices": EDGE_TTS_VOICES,
            "models": EDGE_TTS_MODELS,
            "default_voice": settings.edge_voice,
            "default_model": None,
            "docs_url": "https://learn.microsoft.com/azure/ai-services/speech-service/",
        },
    }

    try:
        voices = await fetch_elevenlabs_voices()
    except HTTPException as exc:
        providers["elevenlabs"].update(
            {
                "available": False,
                "error": exc.detail,
                "voices": [],
            }
        )
    else:
        default_voice_id: str | None = None
        if settings.elevenlabs_voice_id:
            target = settings.elevenlabs_voice_id.strip().lower()
            for voice in voices:
                if target in {voice.voice_id.lower(), voice.name.lower()}:
                    default_voice_id = voice.voice_id
                    break

        providers["elevenlabs"].update(
            {
                "available": True,
                "voices": [
                    {
                        "id": voice.voice_id,
                        "name": voice.name,
                        "category": voice.category,
                        "labels": voice.labels or {},
                    }
                    for voice in voices
                ],
                "default_voice": default_voice_id,
            }
        )

    return {"providers": providers}


@app.get("/prompts/templates")
async def prompt_templates() -> dict[str, object]:
    templates = [
        {"name": name, "prompt": data.get("prompt", "")}
        for name, data in settings.tts_presets.items()
    ]
    return {"templates": templates}


@app.on_event("startup")
async def startup_event() -> None:
    await JOB_STORE.init()


@dataclass
class ExtractedContent:
    text: str
    source_filename: str | None = None
    source_kind: str = "text"


@app.get("/prompts/templates")
async def prompt_templates() -> dict[str, object]:
    templates = [
        {"name": name, "prompt": data.get("prompt", "")}
        for name, data in settings.tts_presets.items()
    ]
    return {"templates": templates}


def _prepare_chunk_plan(text: str) -> tuple[int, list[str], list[str], bool]:
    max_chars = settings.tts_max_chunk_chars
    all_chunks = chunk_text(text, max_chars=max_chars, max_chunks=None)
    if not all_chunks:
        raise HTTPException(status_code=400, detail="Impossibile suddividere il testo estratto")

    max_chunks = settings.tts_max_chunks
    chunks_to_process = all_chunks if max_chunks is None else all_chunks[:max_chunks]
    truncated = max_chunks is not None and len(all_chunks) > len(chunks_to_process)
    return max_chars, all_chunks, chunks_to_process, truncated


async def _extract_text(
    text: Annotated[str | None, Form()] = None,
    file: Annotated[UploadFile | None, File()] = None,
) -> ExtractedContent:
    if text and text.strip():
        return ExtractedContent(text=text.strip(), source_kind="text")

    if file:
        extracted = await extract_text(file)
        return ExtractedContent(text=extracted, source_filename=file.filename, source_kind="file")

    raise HTTPException(status_code=400, detail="Fornire del testo oppure caricare un file supportato")


@app.post("/synthesize")
async def synthesize(
    provider: Annotated[str, Form(...)],
    voice: Annotated[str | None, Form()] = None,
    model: Annotated[str | None, Form()] = None,
    prompt: Annotated[str | None, Form()] = None,
    content: ExtractedContent = Depends(_extract_text),
) -> dict[str, object]:
    sanitized_text = content.text.strip()
    if not sanitized_text:
        raise HTTPException(status_code=400, detail="Il testo fornito è vuoto")

    max_chars, all_chunks, chunks_to_process, truncated = _prepare_chunk_plan(sanitized_text)
    overall_preview = sanitized_text[:500] + ("…" if len(sanitized_text) > 500 else "")

    language = detect_language(sanitized_text)

    job_metadata = {
        "provider": provider,
        "voice": voice,
        "model": model,
        "prompt": prompt,
        "text_preview": overall_preview,
        "character_count": len(sanitized_text),
        "total_segments": len(all_chunks),
        "processing_segments": len(chunks_to_process),
        "truncated": truncated,
        "source_filename": content.source_filename,
        "source_kind": content.source_kind,
        "language": language,
    }
    job_id = await JOB_STORE.begin_job(job_metadata)

    segments: list[dict[str, object]] = []
    try:
        for index, chunk in enumerate(chunks_to_process, start=1):
            tts_result = await synthesize_text(
                provider=provider,
                text=chunk,
                voice=voice,
                model=model,
                prompt=prompt,
                language=language,
            )
            filename = f"segmento-{index:03d}.{tts_result.file_extension}"
            preview = chunk[:200] + ("…" if len(chunk) > 200 else "")
            await JOB_STORE.append_segment(
                job_id=job_id,
                segment_index=index,
                filename=filename,
                content_type=tts_result.content_type,
                character_count=len(chunk),
                text_preview=preview,
                audio_bytes=tts_result.audio,
            )
            audio_b64 = base64.b64encode(tts_result.audio).decode("ascii")
            segments.append(
                {
                    "index": index,
                    "text": chunk,
                    "text_preview": preview,
                    "character_count": len(chunk),
                    "audio_base64": audio_b64,
                    "content_type": tts_result.content_type,
                    "file_extension": tts_result.file_extension,
                    "filename": filename,
                    "download_path": f"/jobs/{job_id}/segments/{filename}",
                }
            )
    except Exception:
        await JOB_STORE.abort_job(job_id)
        raise

    job_meta = await JOB_STORE.finalize_job(
        job_id,
        {
            "text_preview": overall_preview,
            "character_count": len(sanitized_text),
            "total_segments": len(all_chunks),
            "processing_segments": len(chunks_to_process),
            "truncated": truncated,
            "prompt": prompt,
        },
    )
    combined_download = None
    if job_meta:
        combined_download = job_meta.as_dict().get("combined_download_path")

    return {
        "job_id": job_id,
        "provider": provider,
        "voice": voice,
        "model": model,
        "segment_count": len(segments),
        "total_segments": len(all_chunks),
        "truncated": truncated,
        "max_chunk_chars": max_chars,
        "supported_extensions": sorted(SUPPORTED_EXTENSIONS),
        "text_preview": overall_preview,
        "segments": segments,
        "prompt": prompt,
        "source_filename": content.source_filename,
        "language": language,
        "combined_download_path": combined_download,
    }


@app.post("/synthesize/stream")
async def synthesize_stream(
    provider: Annotated[str, Form(...)],
    voice: Annotated[str | None, Form()] = None,
    model: Annotated[str | None, Form()] = None,
    prompt: Annotated[str | None, Form()] = None,
    content: ExtractedContent = Depends(_extract_text),
) -> StreamingResponse:
    sanitized_text = content.text.strip()
    if not sanitized_text:
        raise HTTPException(status_code=400, detail="Il testo fornito è vuoto")

    max_chars, all_chunks, chunks_to_process, truncated = _prepare_chunk_plan(sanitized_text)
    total_segments = len(all_chunks)
    processing_segments = len(chunks_to_process)
    language = detect_language(sanitized_text)

    overall_preview = sanitized_text[:500] + ("…" if len(sanitized_text) > 500 else "")
    job_metadata = {
        "provider": provider,
        "voice": voice,
        "model": model,
        "prompt": prompt,
        "text_preview": overall_preview,
        "character_count": len(sanitized_text),
        "total_segments": len(all_chunks),
        "processing_segments": len(chunks_to_process),
        "truncated": truncated,
        "source_filename": content.source_filename,
        "source_kind": content.source_kind,
        "language": language,
    }
    job_id = await JOB_STORE.begin_job(job_metadata)

    async def event_stream() -> Annotated[str, None]:
        try:
            metadata_event = {
                "type": "metadata",
                "provider": provider,
                "voice": voice,
                "model": model,
            "max_chunk_chars": max_chars,
            "total_segments": total_segments,
            "processing_segments": processing_segments,
            "truncated": truncated,
            "text_preview": sanitized_text[:500] + ("…" if len(sanitized_text) > 500 else ""),
            "prompt": prompt,
            "job_id": job_id,
            }
            yield json.dumps(metadata_event, ensure_ascii=False) + "\n"

            for index, chunk in enumerate(chunks_to_process, start=1):
                try:
                    tts_result = await synthesize_text(
                        provider=provider, text=chunk, voice=voice, model=model, prompt=prompt
                    )
                except HTTPException as exc:
                    await JOB_STORE.finalize_job(
                        job_id,
                        {
                            "text_preview": overall_preview,
                            "character_count": len(sanitized_text),
                            "total_segments": len(all_chunks),
                            "processing_segments": len(chunks_to_process),
                            "truncated": truncated,
                            "prompt": prompt,
                        },
                        status="error",
                    )
                    error_event = {
                        "type": "error",
                        "index": index,
                        "detail": exc.detail,
                        "status_code": exc.status_code,
                        "job_id": job_id,
                        "language": language,
                    }
                    yield json.dumps(error_event, ensure_ascii=False) + "\n"
                    return

                preview = chunk[:200] + ("…" if len(chunk) > 200 else "")
                filename = f"segmento-{index:03d}.{tts_result.file_extension}"
                await JOB_STORE.append_segment(
                    job_id=job_id,
                    segment_index=index,
                    filename=filename,
                    content_type=tts_result.content_type,
                    character_count=len(chunk),
                    text_preview=preview,
                    audio_bytes=tts_result.audio,
                )
                event = {
                    "type": "chunk",
                    "index": index,
                    "character_count": len(chunk),
                    "text": chunk,
                    "text_preview": preview,
                    "audio_base64": base64.b64encode(tts_result.audio).decode("ascii"),
                    "content_type": tts_result.content_type,
                    "file_extension": tts_result.file_extension,
                    "filename": filename,
                    "download_path": f"/jobs/{job_id}/segments/{filename}",
                    "job_id": job_id,
                }
                yield json.dumps(event, ensure_ascii=False) + "\n"

            job_meta = await JOB_STORE.finalize_job(
                job_id,
                {
                    "text_preview": overall_preview,
                    "character_count": len(sanitized_text),
                    "total_segments": len(all_chunks),
                    "processing_segments": len(chunks_to_process),
                    "truncated": truncated,
                    "prompt": prompt,
                },
            )
            combined_download = job_meta.as_dict().get("combined_download_path") if job_meta else None

            done_event = {
                "type": "done",
                "segment_count": processing_segments,
                "total_segments": total_segments,
                "truncated": truncated,
                "job_id": job_id,
                "combined_download_path": combined_download,
                "language": language,
            }
            yield json.dumps(done_event, ensure_ascii=False) + "\n"
        except asyncio.CancelledError:
            await JOB_STORE.finalize_job(
                job_id,
                {
                    "text_preview": overall_preview,
                    "character_count": len(sanitized_text),
                    "total_segments": len(all_chunks),
                    "processing_segments": len(chunks_to_process),
                    "truncated": truncated,
                    "prompt": prompt,
                    "language": language,
                },
                status="cancelled",
            )
            raise
        except Exception:
            await JOB_STORE.abort_job(job_id)
            raise

    return StreamingResponse(event_stream(), media_type="application/jsonl")


@app.post("/analyze")
async def analyze(
    provider: Annotated[str | None, Form()] = None,
    voice: Annotated[str | None, Form()] = None,
    model: Annotated[str | None, Form()] = None,
    prompt: Annotated[str | None, Form()] = None,
    content: ExtractedContent = Depends(_extract_text),
) -> dict[str, object]:
    sanitized_text = content.text.strip()
    if not sanitized_text:
        raise HTTPException(status_code=400, detail="Il testo fornito è vuoto")

    max_chars, all_chunks, chunks_to_process, truncated = _prepare_chunk_plan(sanitized_text)
    language = detect_language(sanitized_text)
    return {
        "provider": provider,
        "voice": voice,
        "model": model,
        "language": language,
        "characters": len(sanitized_text),
        "max_chunk_chars": max_chars,
        "max_chunks": settings.tts_max_chunks,
        "total_segments": len(all_chunks),
        "processing_segments": len(chunks_to_process),
        "truncated": truncated,
        "text_preview": sanitized_text[:500] + ("…" if len(sanitized_text) > 500 else ""),
        "text_full": sanitized_text,
        "prompt": prompt,
        "source_filename": content.source_filename,
        "source_kind": content.source_kind,
        "segments_preview": [
            {
                "index": index,
                "character_count": len(chunk),
                "text_preview": chunk[:160] + ("…" if len(chunk) > 160 else ""),
            }
            for index, chunk in enumerate(chunks_to_process[:3], start=1)
        ],
    }


@app.get("/jobs")
async def list_jobs() -> dict[str, object]:
    jobs = await JOB_STORE.list_jobs()
    return {"jobs": jobs}


@app.delete("/jobs/{job_id}")
async def delete_job(job_id: str) -> dict[str, object]:
    deleted = await JOB_STORE.delete_job(job_id)
    if not deleted:
        raise HTTPException(status_code=404, detail="Job non trovato")
    return {"status": "deleted", "job_id": job_id}


@app.get("/jobs/{job_id}/segments/{filename}")
async def download_segment(job_id: str, filename: str) -> FileResponse:
    file_path = await JOB_STORE.get_segment_path(job_id, filename)
    if not file_path:
        raise HTTPException(status_code=404, detail="Segmento non trovato")

    media_type = "application/octet-stream"
    if filename.lower().endswith(".mp3"):
        media_type = "audio/mpeg"
    elif filename.lower().endswith(".wav"):
        media_type = "audio/wav"

    return FileResponse(path=file_path, filename=filename, media_type=media_type)


@app.get("/jobs/{job_id}/combined")
async def download_combined(job_id: str) -> FileResponse:
    combined_path = await JOB_STORE.get_combined_path(job_id)
    if not combined_path:
        raise HTTPException(status_code=404, detail="Nessun file combinato disponibile")

    filename = combined_path.name
    media_type = "audio/mpeg" if filename.lower().endswith(".mp3") else "application/octet-stream"
    return FileResponse(path=combined_path, filename=filename, media_type=media_type)
