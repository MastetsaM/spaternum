"""A project's files on disk: create from the template or import, list, read.

Layout (planning/decisions/2026-11-26-server-file-layout.md): DATA_DIR/projects/<folder>/ is a
git repo with a checked-out copy, so pushes from the PC update the files directly
(receive.denyCurrentBranch=updateInstead). The template ships in this package and is copied to
DATA_DIR/templates/project/ on start.
"""

import hashlib
import shutil
import subprocess
import zipfile
from datetime import date
from pathlib import Path, PurePosixPath

PACKAGE_TEMPLATE = Path(__file__).parent / "template"
AUTHOR = ["-c", "user.name=Spaternum", "-c", "user.email=spaternum@localhost"]


MAX_UNZIPPED = 4 * 1024**3  # a zip that unpacks to more than this is refused


class OutsideProject(Exception):
    """The asked path leaves the project folder."""


class BadImport(Exception):
    """The uploaded zip or git bundle can't be imported."""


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


def new_folder(data_dir: Path, folder: str) -> Path:
    """The empty projects/<folder>/ to fill. Raises FileExistsError if it's already on disk
    (e.g. left from a failed attempt)."""
    target = projects_dir(data_dir) / folder
    if target.exists():
        raise FileExistsError(f"folder '{folder}' already exists on the server")
    target.parent.mkdir(parents=True, exist_ok=True)
    return target


def init_repo(target: Path) -> None:
    git(target, "init", "--quiet", "--initial-branch=main", "--shared=group")
    git(target, "config", "receive.denyCurrentBranch", "updateInstead")


def create(data_dir: Path, folder: str, name: str, description: str) -> None:
    """Make projects/<folder>/ from the template, fill the placeholders, and commit it."""
    target = new_folder(data_dir, folder)
    shutil.copytree(template_dir(data_dir), target)
    values = {
        "{{PROJECT_NAME}}": name,
        "{{DESCRIPTION}}": description,
        "{{DATE}}": date.today().isoformat(),
        "{{FOLDER}}": folder,
    }
    for path in [*target.rglob("*.md"), *target.glob(".mcp.json")]:
        text = path.read_text()
        for key, value in values.items():
            text = text.replace(key, value)
        path.write_text(text)
    try:
        init_repo(target)
        git(target, "add", "--all")
        git(target, *AUTHOR, "commit", "--quiet", "-m", f"Start {name} from the template")
    except BaseException:
        shutil.rmtree(target)  # nothing half-made is left; the row is rolled back by the caller
        raise


def import_zip(data_dir: Path, folder: str, name: str, upload: Path) -> None:
    """Unpack a zip into projects/<folder>/ as one commit, as-is (no template).

    A single top folder inside the zip is dropped; .git/ folders are left out; files the
    project's .gitignore lists are not committed and are deleted. Raises BadImport.
    """
    target = new_folder(data_dir, folder)
    target.mkdir()
    try:
        unzip(upload, target)
        init_repo(target)
        git(target, "add", "--all")
        git(target, *AUTHOR, "commit", "--quiet", "-m", f"Import {name}")
        git(target, "clean", "-fdXq")  # ignored files: not imported
    except subprocess.CalledProcessError as e:
        shutil.rmtree(target)
        raise BadImport(f"git: {e.stderr.decode(errors='replace').strip()}")
    except BaseException:
        shutil.rmtree(target)
        raise


def unzip(upload: Path, target: Path) -> None:
    try:
        archive = zipfile.ZipFile(upload)
    except zipfile.BadZipFile:
        raise BadImport("not a zip file")
    with archive:
        entries = [(info, PurePosixPath(info.filename)) for info in archive.infolist() if not info.is_dir()]
        entries = [(i, p) for i, p in entries if ".git" not in p.parts and "__MACOSX" not in p.parts]
        if not entries:
            raise BadImport("the zip has no files")
        if any(p.is_absolute() or ".." in p.parts for _, p in entries):
            raise BadImport("the zip has paths that leave its folder")
        if sum(i.file_size for i, _ in entries) > MAX_UNZIPPED:
            raise BadImport("the zip unpacks to more than 4 GB")
        tops = {p.parts[0] for _, p in entries}
        strip = len(tops) == 1 and all(len(p.parts) > 1 for _, p in entries)
        for info, path in entries:
            out = target.joinpath(*(path.parts[1:] if strip else path.parts))
            out.parent.mkdir(parents=True, exist_ok=True)
            with archive.open(info) as src, open(out, "wb") as dst:
                shutil.copyfileobj(src, dst)


def import_bundle(data_dir: Path, folder: str, upload: Path) -> None:
    """Make projects/<folder>/ from a git bundle of one branch (HEAD), keeping its history.

    The PC makes the bundle from a folder (projects_spec.md, Import). Raises BadImport.
    """
    target = new_folder(data_dir, folder)
    target.mkdir()
    try:
        init_repo(target)
        git(target, "bundle", "verify", "--quiet", str(upload))
        git(target, "fetch", "--quiet", "--update-head-ok", str(upload), "HEAD:refs/heads/main")
        git(target, "reset", "--quiet", "--hard")
    except subprocess.CalledProcessError as e:
        shutil.rmtree(target)
        raise BadImport(f"not a usable git bundle: {e.stderr.decode(errors='replace').strip()}")
    except BaseException:
        shutil.rmtree(target)
        raise


def ai_dir(data_dir: Path) -> Path:
    """The AI library (ai-menu_spec.md): a git repo like a project's, next to projects/, not a project row."""
    return data_dir / "ai"


def tree(data_dir: Path, folder: str) -> list[dict]:
    return tree_at(projects_dir(data_dir) / folder)


def tree_at(root: Path) -> list[dict]:
    """Every file and folder under a repo, .git/ left out, sorted by path: [{path, kind}]."""
    if not root.is_dir():
        return []
    entries = []
    for path in root.rglob("*"):
        relative = path.relative_to(root)
        if relative.parts[0] == ".git":
            continue
        # A name that isn't UTF-8 can't go in the JSON answer: its bad characters show as "?" (it won't open until renamed)
        shown = relative.as_posix().encode("utf-8", "replace").decode("utf-8")
        entries.append({"path": shown, "kind": "folder" if path.is_dir() else "file"})
    return sorted(entries, key=lambda e: e["path"])


def read(data_dir: Path, folder: str, path: str) -> Path | None:
    return read_at(projects_dir(data_dir) / folder, path)


def read_at(root: Path, path: str) -> Path | None:
    """The file to send, or None if there's no such file. Raises OutsideProject."""
    root = root.resolve()
    file = (root / path).resolve()
    if not file.is_relative_to(root) or file == root or ".git" in file.relative_to(root).parts:
        raise OutsideProject(path)
    return file if file.is_file() else None


class Changed(Exception):
    """The file isn't the version the editor opened: someone saved or pushed in between."""


def version(file: Path) -> str:
    """What the reader opened, so a save can tell whether the file changed since (sha-256 of its bytes)."""
    return hashlib.sha256(file.read_bytes()).hexdigest()


def write(data_dir: Path, folder: str, path: str, text: bytes, base: str) -> str:
    return write_at(projects_dir(data_dir) / folder, path, text, base)


def write_at(root: Path, path: str, text: bytes, base: str) -> str:
    """Save an edited file and commit it ("Edit <path>"), unless it changed since `base`. Answers the new version.
    Only files that exist: the editor changes files, it doesn't make them. A file git ignores is saved, not committed.
    Commits only this path, and nothing when the file didn't change."""
    file = read_at(root, path)
    if file is None:
        raise FileNotFoundError(path)
    current = version(file)
    if current != base:
        raise Changed(f"{path}: sent {base[:12] or '(empty)'}, on disk {current[:12]}")
    file.write_bytes(text)
    rel = str(file.relative_to(root.resolve()))
    ignored = subprocess.run(["git", "check-ignore", "-q", "--", rel], cwd=root).returncode == 0
    if not ignored:
        # Only this path: whatever else sits in the index (a `git add` by hand on the Pi, a file left staged by a
        # failed save) is neither committed under "Edit <path>" nor makes an unchanged save commit.
        git(root, "add", "--", rel)
        if subprocess.run(["git", "diff", "--cached", "--quiet", "--", rel], cwd=root).returncode != 0:
            git(root, *AUTHOR, "commit", "-q", "-m", f"Edit {rel}", "--only", "--", rel)
    return version(file)
