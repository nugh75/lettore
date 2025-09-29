from __future__ import annotations

from dataclasses import dataclass
from typing import Any

import edge_tts
import httpx
from fastapi import HTTPException

from .config import settings


OPENAI_TTS_VOICES: list[dict[str, str]] = [
    {"id": "alloy", "name": "Alloy"},
    {"id": "echo", "name": "Echo"},
    {"id": "fable", "name": "Fable"},
    {"id": "onyx", "name": "Onyx"},
    {"id": "nova", "name": "Nova"},
    {"id": "shimmer", "name": "Shimmer"},
    {"id": "verse", "name": "Verse"},
    {"id": "coral", "name": "Coral"},
    {"id": "ballad", "name": "Ballad"},
    {"id": "ash", "name": "Ash"},
    {"id": "sage", "name": "Sage"},
    {"id": "marin", "name": "Marin"},
    {"id": "cedar", "name": "Cedar"},
]

OPENAI_TTS_MODELS: list[dict[str, str]] = [
    {"id": "gpt-4o-mini-tts", "name": "GPT-4o mini TTS"},
    {"id": "gpt-4o-tts-2024-04-09", "name": "GPT-4o TTS (2024-04-09)"},
]

EDGE_TTS_VOICES: list[dict[str, str]] = [
    {"id": "en-US-JennyNeural", "name": "Jenny (en-US)"},
    {"id": "en-GB-LibbyNeural", "name": "Libby (en-GB)"},
    {"id": "it-IT-ElsaNeural", "name": "Elsa (it-IT)"},
    {"id": "es-ES-ElviraNeural", "name": "Elvira (es-ES)"},
    {"id": "fr-FR-DeniseNeural", "name": "Denise (fr-FR)"},
]

EDGE_TTS_MODELS: list[dict[str, str]] = []


@dataclass
class TTSResult:
    audio: bytes
    content_type: str
    file_extension: str


@dataclass
class ElevenLabsVoice:
    voice_id: str
    name: str
    labels: dict[str, Any] | None = None
    category: str | None = None


LANGUAGE_LABEL_HINTS: dict[str, set[str]] = {
    "it": {"italian", "italiano", "it-it"},
    "es": {"spanish", "español", "espanol", "es-es"},
    "fr": {"french", "français", "francais", "fr-fr"},
    "de": {"german", "deutsch", "de-de"},
    "pt": {"portuguese", "português", "portugues", "pt-pt", "pt-br"},
    "en": {"english", "en-us", "en-gb"},
}


async def synthesize_with_openai(
    text: str,
    voice: str | None,
    model: str | None,
    prompt: str | None,
    language: str | None,
) -> TTSResult:
    api_key = settings.openai_api_key
    if not api_key:
        raise HTTPException(status_code=500, detail="OPENAI_API_KEY non configurata")

    payload = {
        "model": model or settings.openai_tts_model,
        "voice": voice or "alloy",
        "input": text,
    }

    headers = {
        "Authorization": f"Bearer {api_key}",
        "Content-Type": "application/json",
    }

    async with httpx.AsyncClient(timeout=60) as client:
        response = await client.post("https://api.openai.com/v1/audio/speech", json=payload, headers=headers)
        try:
            response.raise_for_status()
        except httpx.HTTPStatusError as exc:  # pragma: no cover - no network in tests
            detail = (
                exc.response.json()
                if exc.response.headers.get("content-type", "").startswith("application/json")
                else exc.response.text
            )
            raise HTTPException(status_code=502, detail={"provider": "openai", "error": detail}) from exc

    content_type = response.headers.get("content-type", "audio/mpeg")
    extension = "mp3" if "mpeg" in content_type else "wav"
    return TTSResult(audio=response.content, content_type=content_type, file_extension=extension)


async def fetch_elevenlabs_voices() -> list[ElevenLabsVoice]:
    api_key = settings.elevenlabs_api_key
    if not api_key:
        raise HTTPException(status_code=500, detail="ELEVENLABS_API_KEY non configurata")

    headers = {
        "xi-api-key": api_key,
        "accept": "application/json",
    }

    async with httpx.AsyncClient(timeout=30) as client:
        response = await client.get("https://api.elevenlabs.io/v1/voices", headers=headers)
        try:
            response.raise_for_status()
        except httpx.HTTPStatusError as exc:  # pragma: no cover
            detail = (
                exc.response.json()
                if exc.response.headers.get("content-type", "").startswith("application/json")
                else exc.response.text
            )
            raise HTTPException(status_code=502, detail={"provider": "elevenlabs", "error": detail}) from exc

    payload = response.json()
    voices_raw = payload.get("voices") if isinstance(payload, dict) else None
    if not isinstance(voices_raw, list):
        raise HTTPException(status_code=502, detail={"provider": "elevenlabs", "error": "Risposta non valida"})

    voices: list[ElevenLabsVoice] = []
    for item in voices_raw:
        if not isinstance(item, dict):
            continue
        voice_id = item.get("voice_id")
        name = item.get("name")
        if not voice_id or not name:
            continue
        labels = item.get("labels") if isinstance(item.get("labels"), dict) else None
        category = item.get("category") if isinstance(item.get("category"), str) else None
        voices.append(ElevenLabsVoice(voice_id=voice_id, name=name, labels=labels, category=category))

    if not voices:
        raise HTTPException(status_code=502, detail={"provider": "elevenlabs", "error": "Nessuna voce disponibile"})

    return voices


async def resolve_elevenlabs_voice_id(voice_candidate: str | None, language: str | None) -> str:
    voices = await fetch_elevenlabs_voices()

    def _match(candidate: str, voice: ElevenLabsVoice) -> bool:
        normalized = candidate.strip().lower()
        return normalized == voice.voice_id.lower() or normalized == voice.name.lower()

    if voice_candidate:
        for voice in voices:
            if _match(voice_candidate, voice):
                return voice.voice_id
        raise HTTPException(status_code=400, detail=f"Voce ElevenLabs '{voice_candidate}' non trovata")

    default_candidate = settings.elevenlabs_voice_id
    if default_candidate:
        for voice in voices:
            if _match(default_candidate, voice):
                return voice.voice_id

    lang = (language or "").split("-")[0].lower()
    if lang:
        search_tokens = {lang}
        if language:
            search_tokens.add(language.strip().lower())
        search_tokens.update(LANGUAGE_LABEL_HINTS.get(lang, set()))

        def _label_matches(value: object) -> bool:
            normalized = str(value).strip().lower()
            if not normalized:
                return False
            normalized = normalized.replace("_", "-")
            pieces = {normalized}
            pieces.update(segment for segment in normalized.replace("/", " ").replace("-", " ").split())
            return bool(pieces & search_tokens)

        for voice in voices:
            labels = voice.labels or {}
            if any(_label_matches(value) for value in labels.values()):
                return voice.voice_id

    return voices[0].voice_id


async def synthesize_with_elevenlabs(
    text: str,
    voice_candidate: str | None,
    model: str | None,
    prompt: str | None,
    language: str | None,
) -> TTSResult:
    voice_id = await resolve_elevenlabs_voice_id(voice_candidate, language)
    lang = (language or "").split("-")[0].lower()
    lang = lang if lang and lang != "unknown" else ""

    payload: dict[str, object] = {"text": text}

    model_id = model
    if not model_id:
        if lang == "en":
            model_id = "eleven_monolingual_v1"
        else:
            model_id = "eleven_multilingual_v2"
    payload["model_id"] = model_id

    if lang:
        payload["language_code"] = lang

    headers = {
        "xi-api-key": settings.elevenlabs_api_key or "",  # già validato in fetch
        "accept": "audio/mpeg",
        "content-type": "application/json",
    }

    async with httpx.AsyncClient(timeout=60) as client:
        response = await client.post(
            f"https://api.elevenlabs.io/v1/text-to-speech/{voice_id}",
            json=payload,
            headers=headers,
        )
        try:
            response.raise_for_status()
        except httpx.HTTPStatusError as exc:  # pragma: no cover
            detail = (
                exc.response.json()
                if exc.response.headers.get("content-type", "").startswith("application/json")
                else exc.response.text
            )
            raise HTTPException(status_code=502, detail={"provider": "elevenlabs", "error": detail}) from exc

    return TTSResult(audio=response.content, content_type="audio/mpeg", file_extension="mp3")


EDGE_LANGUAGE_VOICES = {
    "it": "it-IT-ElsaNeural",
    "es": "es-ES-ElviraNeural",
    "fr": "fr-FR-DeniseNeural",
    "de": "de-DE-KatjaNeural",
    "en": "en-US-JennyNeural",
}


def choose_edge_voice(language: str | None, fallback: str | None) -> str:
    if fallback and fallback.strip():
        default_voice = fallback
    else:
        default_voice = EDGE_LANGUAGE_VOICES.get("en", "en-US-JennyNeural")

    if not language:
        return default_voice

    lang = language.split("-")[0].lower()
    return EDGE_LANGUAGE_VOICES.get(lang, default_voice)


async def synthesize_with_edge(text: str, voice: str | None, language: str | None) -> TTSResult:
    chosen_voice = voice or choose_edge_voice(language, settings.edge_voice)
    communicate = edge_tts.Communicate(text=text, voice=chosen_voice)

    audio = bytearray()
    async for chunk in communicate.stream():
        if chunk["type"] == "audio":
            audio.extend(chunk["data"])

    if not audio:
        raise HTTPException(status_code=502, detail={"provider": "edge-tts", "error": "Risposta vuota"})

    return TTSResult(audio=bytes(audio), content_type="audio/mpeg", file_extension="mp3")


async def synthesize_text(
    provider: str,
    text: str,
    voice: str | None,
    model: str | None,
    prompt: str | None = None,
    language: str | None = None,
) -> TTSResult:
    provider_key = provider.lower()
    if provider_key == "openai":
        return await synthesize_with_openai(text, voice, model, prompt, language)
    if provider_key in {"elevenlabs", "11labs"}:
        return await synthesize_with_elevenlabs(text, voice, model, prompt, language)
    if provider_key in {"edge", "edge-tts", "tts-edge"}:
        return await synthesize_with_edge(text, voice, language)

    raise HTTPException(status_code=400, detail=f"Provider TTS sconosciuto: {provider}")
