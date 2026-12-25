"""An invoice's PDF on disk: DATA_DIR/invoices/<pdf_id>.pdf (planning/specs/money/11-server2_spec.md, "PDF"). Every
upload gets a new pdf_id, so replacing a PDF never touches the earlier file: it stays on disk."""

import os
from collections.abc import AsyncIterator
from pathlib import Path
from uuid import UUID

MAX_BYTES = 20 * 1024 * 1024
MAGIC = b"%PDF-"  # how every PDF starts


class TooLarge(Exception):
    pass


class NotAPdf(Exception):
    pass


def path(data_dir: Path, pdf_id: UUID) -> Path:
    return data_dir / "invoices" / f"{pdf_id}.pdf"


async def save(chunks: AsyncIterator[bytes], target: Path) -> int:
    """Writes to a temporary file in the same folder, then renames it into place; returns the size.

    Anything that goes wrong (size, not a PDF, disconnect, full disk) leaves no file behind.
    """
    target.parent.mkdir(parents=True, exist_ok=True)
    temp = target.with_name(f".{target.name}.part")
    try:
        size = 0
        start = b""
        with open(temp, "wb") as f:
            async for chunk in chunks:
                size += len(chunk)
                if size > MAX_BYTES:
                    raise TooLarge
                if len(start) < len(MAGIC):
                    start = (start + chunk)[: len(MAGIC)]
                    if not MAGIC.startswith(start):
                        raise NotAPdf  # refused at once, without reading the rest
                f.write(chunk)
            if start != MAGIC:
                raise NotAPdf  # empty, or shorter than the first bytes
            f.flush()
            os.fsync(f.fileno())
        temp.replace(target)
        return size
    finally:
        temp.unlink(missing_ok=True)
