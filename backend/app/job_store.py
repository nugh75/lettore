from __future__ import annotations

import asyncio
import json
import shutil
import uuid
from dataclasses import dataclass, field
from datetime import datetime
from pathlib import Path
from typing import Any, Dict

from pydub import AudioSegment


@dataclass
class JobMetadata:
    id: str
    created_at: str
    provider: str | None
    voice: str | None
    model: str | None
    prompt: str | None
    language: str | None
    text_preview: str
    character_count: int
    total_segments: int
    processing_segments: int
    truncated: bool
    source_filename: str | None
    source_kind: str | None
    segments: list[dict[str, Any]] = field(default_factory=list)
    status: str = "in_progress"
    completed_at: str | None = None
    combined_filename: str | None = None

    def as_dict(self) -> dict[str, Any]:
        return {
            "id": self.id,
            "created_at": self.created_at,
            "completed_at": self.completed_at,
            "provider": self.provider,
            "voice": self.voice,
            "model": self.model,
            "prompt": self.prompt,
            "language": self.language,
            "text_preview": self.text_preview,
            "character_count": self.character_count,
            "total_segments": self.total_segments,
            "processing_segments": self.processing_segments,
            "truncated": self.truncated,
            "source_filename": self.source_filename,
            "source_kind": self.source_kind,
            "segments": self.segments,
            "status": self.status,
            "combined_filename": self.combined_filename,
            "combined_download_path": f"/jobs/{self.id}/combined" if self.combined_filename else None,
        }


class JobStore:
    def __init__(self, base_dir: Path) -> None:
        self.base_dir = base_dir
        self.index_path = base_dir / "jobs.json"
        self._lock = asyncio.Lock()
        self._completed: Dict[str, JobMetadata] = {}
        self._live: Dict[str, JobMetadata] = {}
        self._job_dirs: Dict[str, Path] = {}

    async def init(self) -> None:
        self.base_dir.mkdir(parents=True, exist_ok=True)
        if self.index_path.exists():
            try:
                data = json.loads(self.index_path.read_text(encoding="utf-8"))
            except json.JSONDecodeError:
                data = []
            if isinstance(data, list):
                for item in data:
                    if isinstance(item, dict) and item.get("id"):
                        metadata = JobMetadata(
                            id=item.get("id"),
                            created_at=item.get("created_at", datetime.utcnow().isoformat() + "Z"),
                            provider=item.get("provider"),
                            voice=item.get("voice"),
                            model=item.get("model"),
                            prompt=item.get("prompt"),
                            language=item.get("language"),
                            text_preview=item.get("text_preview", ""),
                            character_count=item.get("character_count", 0),
                            total_segments=item.get("total_segments", 0),
                            processing_segments=item.get("processing_segments", 0),
                            truncated=item.get("truncated", False),
                            source_filename=item.get("source_filename"),
                            source_kind=item.get("source_kind"),
                            segments=item.get("segments", []),
                            status=item.get("status", "completed"),
                            completed_at=item.get("completed_at"),
                            combined_filename=item.get("combined_filename"),
                        )
                        self._completed[metadata.id] = metadata
                        self._job_dirs[metadata.id] = self.base_dir / metadata.id
        for job_id, metadata in list(self._completed.items()):
            job_dir = self.base_dir / job_id
            if job_dir.exists():
                self._job_dirs[job_id] = job_dir

    async def begin_job(self, metadata: dict[str, Any]) -> str:
        job_id = uuid.uuid4().hex
        job_dir = self.base_dir / job_id
        job_dir.mkdir(parents=True, exist_ok=True)

        job_metadata = JobMetadata(
            id=job_id,
            created_at=datetime.utcnow().isoformat() + "Z",
            provider=metadata.get("provider"),
            voice=metadata.get("voice"),
            model=metadata.get("model"),
            prompt=metadata.get("prompt"),
            language=metadata.get("language"),
            text_preview=metadata.get("text_preview", ""),
            character_count=metadata.get("character_count", 0),
            total_segments=metadata.get("total_segments", 0),
            processing_segments=metadata.get("processing_segments", 0),
            truncated=metadata.get("truncated", False),
            source_filename=metadata.get("source_filename"),
            source_kind=metadata.get("source_kind"),
        )

        async with self._lock:
            self._live[job_id] = job_metadata
            self._job_dirs[job_id] = job_dir

        return job_id

    async def append_segment(
        self,
        job_id: str,
        segment_index: int,
        filename: str,
        content_type: str,
        character_count: int,
        text_preview: str,
        audio_bytes: bytes,
    ) -> None:
        async with self._lock:
            job = self._live.get(job_id)
            job_dir = self._job_dirs.get(job_id)
        if not job or not job_dir:
            return

        file_path = job_dir / filename
        file_path.write_bytes(audio_bytes)

        download_path = f"/jobs/{job_id}/segments/{filename}"
        segment_record = {
            "index": segment_index,
            "filename": filename,
            "content_type": content_type,
            "character_count": character_count,
            "text_preview": text_preview,
            "download_path": download_path,
        }

        async with self._lock:
            job.segments.append(segment_record)

    async def finalize_job(self, job_id: str, extra: dict[str, Any], status: str = "completed") -> JobMetadata | None:
        async with self._lock:
            job = self._live.pop(job_id, None)
            job_dir = self._job_dirs.get(job_id)
            if not job:
                job = self._completed.get(job_id)
                job_dir = self._job_dirs.get(job_id)
                if not job:
                    return None
            job.status = status
            job.completed_at = datetime.utcnow().isoformat() + "Z"
            job.text_preview = extra.get("text_preview", job.text_preview)
            job.character_count = extra.get("character_count", job.character_count)
            job.total_segments = extra.get("total_segments", job.total_segments)
            job.processing_segments = extra.get("processing_segments", job.processing_segments)
            job.truncated = extra.get("truncated", job.truncated)
            job.prompt = extra.get("prompt", job.prompt)
            job.language = extra.get("language", job.language)
            if job_id in self._completed:
                existing_segments = self._completed[job_id].segments
                if not job.segments and existing_segments:
                    job.segments = existing_segments
            if job.segments and job_dir:
                job.combined_filename = await self._combine_segments(job, job_dir)
            self._completed[job_id] = job
            await self._write_index()
            return job

    async def abort_job(self, job_id: str) -> None:
        async with self._lock:
            job = self._live.pop(job_id, None)
            job_dir = self._job_dirs.pop(job_id, None)
        if job_dir and job_dir.exists():
            shutil.rmtree(job_dir, ignore_errors=True)

    async def list_jobs(self) -> list[dict[str, Any]]:
        async with self._lock:
            jobs = list(self._completed.values())
            in_progress = list(self._live.values())
        combined = jobs + in_progress
        combined.sort(key=lambda job: job.created_at, reverse=True)
        return [job.as_dict() for job in combined]

    async def delete_job(self, job_id: str) -> bool:
        async with self._lock:
            job = self._completed.pop(job_id, None)
            job_dir = self._job_dirs.pop(job_id, None)
            if not job:
                job_live = self._live.pop(job_id, None)
                if job_live:
                    job_dir = self._job_dirs.pop(job_id, None)
                else:
                    return False
            await self._write_index()
        if job_dir and job_dir.exists():
            shutil.rmtree(job_dir, ignore_errors=True)
        return True

    async def get_segment_path(self, job_id: str, filename: str) -> Path | None:
        async with self._lock:
            job_dir = self._job_dirs.get(job_id)
        if not job_dir:
            possible = self.base_dir / job_id
            if possible.exists():
                job_dir = possible
                async with self._lock:
                    self._job_dirs[job_id] = job_dir
        if not job_dir:
            return None
        target = job_dir / filename
        return target if target.exists() else None

    async def get_job(self, job_id: str) -> JobMetadata | None:
        async with self._lock:
            return self._completed.get(job_id) or self._live.get(job_id)

    async def get_combined_path(self, job_id: str) -> Path | None:
        job = await self.get_job(job_id)
        if not job or not job.combined_filename:
            return None
        async with self._lock:
            job_dir = self._job_dirs.get(job_id) or (self.base_dir / job_id)
        if not job_dir or not job_dir.exists():
            return None
        target = job_dir / job.combined_filename
        return target if target.exists() else None

    async def _combine_segments(self, job: JobMetadata, job_dir: Path) -> str | None:
        if not job.segments:
            return None

        combined: AudioSegment | None = None
        for segment in sorted(job.segments, key=lambda s: s.get("index", 0)):
            filename = segment.get("filename")
            if not filename:
                continue
            file_path = job_dir / filename
            if not file_path.exists():
                continue
            audio = AudioSegment.from_file(file_path)
            combined = audio if combined is None else combined + audio

        if combined is None:
            return None

        combined_filename = "combined.mp3"
        combined_path = job_dir / combined_filename
        combined.export(combined_path, format="mp3")
        return combined_filename

    async def _write_index(self) -> None:
        data = [job.as_dict() for job in self._completed.values()]
        self.index_path.write_text(
            json.dumps(data, indent=2, ensure_ascii=False), encoding="utf-8"
        )


JOB_STORE = JobStore(Path(__file__).resolve().parent.parent / "data" / "jobs")
