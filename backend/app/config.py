from __future__ import annotations

import os


class Settings:
    """Simple settings loader that pulls values from environment variables."""

    @property
    def openai_api_key(self) -> str | None:
        return os.getenv("OPENAI_API_KEY")

    @property
    def openai_tts_model(self) -> str:
        return os.getenv("OPENAI_TTS_MODEL", "gpt-4o-mini-tts")

    @property
    def elevenlabs_api_key(self) -> str | None:
        return os.getenv("ELEVENLABS_API_KEY")

    @property
    def elevenlabs_voice_id(self) -> str | None:
        return os.getenv("ELEVENLABS_VOICE_ID")

    @property
    def edge_voice(self) -> str:
        return os.getenv("EDGE_TTS_VOICE", "en-US-JennyNeural")

    @property
    def azure_speech_key(self) -> str | None:
        return os.getenv("AZURE_SPEECH_KEY")

    @property
    def azure_speech_region(self) -> str | None:
        return os.getenv("AZURE_SPEECH_REGION")

    @property
    def tts_max_chunk_chars(self) -> int:
        value = os.getenv("TTS_MAX_CHUNK_CHARS", "1200")
        try:
            parsed = int(value)
        except ValueError:
            return 1200
        return max(200, parsed)

    @property
    def tts_max_chunks(self) -> int | None:
        value = os.getenv("TTS_MAX_CHUNKS")
        if value is None:
            return 10
        try:
            parsed = int(value)
        except ValueError:
            return 10
        return parsed if parsed > 0 else None

    @property
    def tts_presets(self) -> dict[str, dict[str, str]]:
        presets_raw = os.getenv("TTS_PRESETS", "")
        presets: dict[str, dict[str, str]] = {
            "Narratore Calmo": {
                "prompt": "Voce calda e controllata, ritmo medio, enfasi sulle pause naturali.",
            },
            "Annunciatore Radio": {
                "prompt": "Energia alta, tono coinvolgente, ritmo sostenuto con sorrisi percepibili.",
            },
            "Storyteller": {
                "prompt": "Interpretazione narrativa, ritmo lento, intonazione teatrale e accenti su parole chiave.",
            },
            "Guida Tecnica": {
                "prompt": "Voce neutra, ritmo medio-veloce, dizione precisa, terminologia tecnica chiara.",
            },
            "Meditazione": {
                "prompt": "Voce sussurrata, ritmo lento, tono rassicurante, pause frequenti.",
            },
        }

        if not presets_raw:
            return presets

        import json

        try:
            parsed = json.loads(presets_raw)
            if isinstance(parsed, dict):
                for name, data in parsed.items():
                    if not isinstance(data, dict):
                        continue
                    preset_prompt = data.get("prompt")
                    if isinstance(preset_prompt, str):
                        presets[name] = {"prompt": preset_prompt}
        except json.JSONDecodeError:
            pass

        return presets


settings = Settings()
