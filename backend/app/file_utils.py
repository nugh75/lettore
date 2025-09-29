from __future__ import annotations

import io
from pathlib import Path
import re
from typing import Iterable

from bs4 import BeautifulSoup
from docx import Document
from fastapi import HTTPException, UploadFile
import markdown
import pdfplumber
from langdetect import detect, LangDetectException

SUPPORTED_EXTENSIONS = {".txt", ".md", ".markdown", ".docx", ".pdf"}


def _read_txt(raw: bytes) -> str:
    try:
        return raw.decode("utf-8-sig")
    except UnicodeDecodeError as exc:
        raise HTTPException(status_code=400, detail="Impossibile decodificare il file di testo in UTF-8") from exc


def _read_markdown(raw: bytes) -> str:
    text = _read_txt(raw)
    html = markdown.markdown(text)
    soup = BeautifulSoup(html, "html.parser")
    return soup.get_text(separator="\n")


def _read_docx(raw: bytes) -> str:
    try:
        document = Document(io.BytesIO(raw))
    except Exception as exc:  # pragma: no cover - python-docx wraps exceptions
        raise HTTPException(status_code=400, detail="Impossibile leggere il file DOCX") from exc

    lines = [paragraph.text.strip() for paragraph in document.paragraphs if paragraph.text.strip()]
    if not lines:
        raise HTTPException(status_code=400, detail="Il documento DOCX è vuoto")
    return "\n".join(lines)


def _read_pdf(raw: bytes) -> str:
    try:
        with pdfplumber.open(io.BytesIO(raw)) as pdf:
            pages_text: list[str] = []
            for page in pdf.pages:
                page_text = (page.extract_text() or "").strip()
                if page_text:
                    pages_text.append(page_text)
    except Exception as exc:  # pragma: no cover - pdfplumber internal exceptions
        raise HTTPException(status_code=400, detail="Impossibile leggere il file PDF") from exc

    if not pages_text:
        raise HTTPException(status_code=400, detail="Il documento PDF è vuoto oppure non contiene testo estraibile")

    return "\n".join(pages_text)


def _iter_sentences(text: str) -> Iterable[str]:
    cleaned = re.sub(r"\s+", " ", text.strip())
    if not cleaned:
        return []
    sentences = re.split(r"(?<=[.!?])\s+", cleaned)
    return [sentence.strip() for sentence in sentences if sentence.strip()]


def chunk_text(text: str, max_chars: int, max_chunks: int | None = None) -> list[str]:
    """Slice text into chunks of at most ``max_chars`` characters.

    The algorithm keeps sentences together when possibile and falls back to
    splitting long sentences if they exceed ``max_chars``.
    """

    if max_chars <= 0:
        raise ValueError("max_chars deve essere maggiore di zero")

    sentences = _iter_sentences(text)
    chunks: list[str] = []
    buffer = ""

    def flush_buffer() -> None:
        nonlocal buffer
        if buffer:
            chunks.append(buffer.strip())
            buffer = ""

    for sentence in sentences:
        candidate = f"{buffer} {sentence}".strip() if buffer else sentence
        if len(candidate) <= max_chars:
            buffer = candidate
            continue

        flush_buffer()

        if len(sentence) <= max_chars:
            buffer = sentence
            continue

        # Sentence longer than max_chars, split with hard wrap
        for start in range(0, len(sentence), max_chars):
            chunk = sentence[start : start + max_chars].strip()
            if chunk:
                chunks.append(chunk)

    flush_buffer()

    if max_chunks is not None and max_chunks > 0:
        return chunks[:max_chunks]
    return chunks


def detect_language(text: str) -> str:
    snippet = text[:1000]
    try:
        language = detect(snippet)
    except LangDetectException:
        return "unknown"
    return language


async def extract_text(upload: UploadFile) -> str:
    """Extract plain text from supported document types."""

    if not upload.filename:
        raise HTTPException(status_code=400, detail="Il file caricato non ha un nome valido")

    suffix = Path(upload.filename).suffix.lower()
    if suffix not in SUPPORTED_EXTENSIONS:
        raise HTTPException(
            status_code=400,
            detail=f"Estensione del file non supportata ({suffix}). Usa uno tra: {', '.join(sorted(SUPPORTED_EXTENSIONS))}.",
        )

    raw = await upload.read()
    if not raw:
        raise HTTPException(status_code=400, detail="Il file caricato è vuoto")

    if suffix == ".docx":
        return _read_docx(raw)
    if suffix == ".pdf":
        return _read_pdf(raw)
    if suffix in {".md", ".markdown"}:
        return _read_markdown(raw)
    return _read_txt(raw)
