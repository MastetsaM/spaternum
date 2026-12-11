"""A project's files on disk: create from the template, list, read. Track B fills these in;
until then creation does nothing, the tree is empty and no file is found.
"""

from pathlib import Path


class OutsideProject(Exception):
    """The asked path leaves the project folder."""


def create(data_dir: Path, folder: str, name: str, description: str) -> None:
    """Make files/projects/<folder>/ from the template, as a git repo with a first commit."""


def tree(data_dir: Path, folder: str) -> list[dict]:
    """Every file and folder, .git/ left out, sorted by path: [{path, kind}]."""
    return []


def read(data_dir: Path, folder: str, path: str) -> Path | None:
    """The file to send, or None if there's no such file. Raises OutsideProject."""
    return None
