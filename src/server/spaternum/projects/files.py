"""A project's files on disk: create from the template, list, read.

Layout (planning/decisions/2026-11-26-server-file-layout.md): DATA_DIR/projects/<folder>/ is a
git repo with a checked-out copy, so pushes from the PC update the files directly
(receive.denyCurrentBranch=updateInstead). The template ships in this package and is copied to
DATA_DIR/templates/project/ on start.
"""

import shutil
import subprocess
from datetime import date
from pathlib import Path

PACKAGE_TEMPLATE = Path(__file__).parent / "template"
AUTHOR = ["-c", "user.name=Spaternum", "-c", "user.email=spaternum@localhost"]


class OutsideProject(Exception):
    """The asked path leaves the project folder."""


def projects_dir(data_dir: Path) -> Path:
    return data_dir / "projects"


def template_dir(data_dir: Path) -> Path:
    return data_dir / "templates" / "project"


def install_template(data_dir: Path) -> None:
    """Replace DATA_DIR/templates/project/ with the template this server version ships."""
    target = template_dir(data_dir)
    if target.exists():
        shutil.rmtree(target)
    shutil.copytree(PACKAGE_TEMPLATE, target)


def git(folder: Path, *args: str) -> None:
    subprocess.run(["git", *args], cwd=folder, check=True, capture_output=True)


def create(data_dir: Path, folder: str, name: str, description: str) -> None:
    """Make projects/<folder>/ from the template, fill the placeholders, and commit it.

    Raises FileExistsError if the folder is already on disk (e.g. left from a failed attempt).
    """
    target = projects_dir(data_dir) / folder
    if target.exists():
        raise FileExistsError(f"folder '{folder}' already exists on the server")
    target.parent.mkdir(parents=True, exist_ok=True)
    shutil.copytree(template_dir(data_dir), target)
    values = {"{{PROJECT_NAME}}": name, "{{DESCRIPTION}}": description, "{{DATE}}": date.today().isoformat()}
    for path in target.rglob("*.md"):
        text = path.read_text()
        for key, value in values.items():
            text = text.replace(key, value)
        path.write_text(text)
    try:
        git(target, "init", "--quiet", "--initial-branch=main", "--shared=group")
        git(target, "config", "receive.denyCurrentBranch", "updateInstead")
        git(target, "add", "--all")
        git(target, *AUTHOR, "commit", "--quiet", "-m", f"Start {name} from the template")
    except BaseException:
        shutil.rmtree(target)  # nothing half-made is left; the row is rolled back by the caller
        raise


def tree(data_dir: Path, folder: str) -> list[dict]:
    """Every file and folder, .git/ left out, sorted by path: [{path, kind}]."""
    root = projects_dir(data_dir) / folder
    if not root.is_dir():
        return []
    entries = []
    for path in root.rglob("*"):
        relative = path.relative_to(root)
        if relative.parts[0] == ".git":
            continue
        entries.append({"path": relative.as_posix(), "kind": "folder" if path.is_dir() else "file"})
    return sorted(entries, key=lambda e: e["path"])


def read(data_dir: Path, folder: str, path: str) -> Path | None:
    """The file to send, or None if there's no such file. Raises OutsideProject."""
    root = (projects_dir(data_dir) / folder).resolve()
    file = (root / path).resolve()
    if not file.is_relative_to(root) or file == root or ".git" in file.relative_to(root).parts:
        raise OutsideProject(path)
    return file if file.is_file() else None
