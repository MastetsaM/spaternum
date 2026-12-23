"""New agents and skills in the AI library (planning/specs/ai-menu/01-server_spec.md, New agent / New skill).

Pure rules (the name rule, the templates, where a new item goes) plus create_item, which writes the file and commits
it under one lock per process, so two creates of the same name at once give one file and one "taken".
"""

import os
import re
import shutil
import subprocess
import threading
from pathlib import Path
from typing import Literal

from spaternum.projects import files

Kind = Literal["agent", "skill"]

MAX_NAME = 64
NAME_RULE = "Use lowercase letters, digits and -, up to 64 characters, not starting or ending with -."
_NAME = re.compile(r"[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?")

# One lock for every git write in the library: creates, and the file route's saves (projects/ai.py), so two
# requests never fight over git's index.lock or both pass the "taken" check.
lock = threading.Lock()


class BadName(Exception):
    """The name breaks the rule; str() is the reason to show."""


class Taken(Exception):
    """An agent or skill with this name is already there; str() is the message to show."""


class NotAFolder(Exception):
    """agents/ or skills/ in the library is a file or a link, so nothing can be made inside it."""


class CommitFailed(Exception):
    """git refused the new file; it was removed again. str() is git's message."""


# What JavaScript's String.trim() removes, so the server trims exactly as the page's validName does. Python's
# str.strip() also removes \x1c-\x1f and \x85 (control characters), which the page refuses: those are refused here too.
JS_WHITESPACE = "\t\n\v\f\r \u00a0\u1680\u2000\u2001\u2002\u2003\u2004\u2005\u2006\u2007\u2008\u2009\u200a\u2028\u2029\u202f\u205f\u3000\ufeff"


def check_name(name: str) -> str:
    """The name, trimmed as the page trims it, if it follows the rule. Raises BadName."""
    name = name.strip(JS_WHITESPACE)
    if not _NAME.fullmatch(name):
        raise BadName(NAME_RULE)
    return name


def agent_template(name: str) -> str:
    return (
        "---\n"
        f"name: {name}\n"
        "description: Describe when Claude should use this agent.\n"
        "# tools: Read, Grep, Glob   (remove the # to limit its tools; left out, it can use every tool)\n"
        "model: inherit\n"
        "---\n"
        "\n"
        "Write the agent's instructions here.\n"
    )


def skill_template(name: str) -> str:
    return (
        "---\n"
        f"name: {name}\n"
        "description: Describe what this skill does and when to use it.\n"
        "---\n"
        "\n"
        f"# {name}\n"
        "\n"
        "Write the skill's instructions here.\n"
    )


def item_path(kind: Kind, name: str) -> str:
    """The new file, relative to the library: agents/<name>.md or skills/<name>/SKILL.md."""
    return f"agents/{name}.md" if kind == "agent" else f"skills/{name}/SKILL.md"


def taken_path(kind: Kind, name: str) -> str:
    """What makes a name taken: the agent's file, or anything at skills/<name> (file or folder)."""
    return f"agents/{name}.md" if kind == "agent" else f"skills/{name}"


def taken_message(kind: Kind, name: str) -> str:
    return f"An {kind} named {name} already exists." if kind == "agent" else f"A skill named {name} already exists."


def template(kind: Kind, name: str) -> str:
    return agent_template(name) if kind == "agent" else skill_template(name)


def _check_folder(root: Path, rel: str) -> None:
    """rel, if it exists, must be a real folder inside root, not a file or a link (a link could point out of the
    library). Raises NotAFolder."""
    path = root / rel
    if path.is_symlink() or (os.path.lexists(path) and not path.is_dir()):
        raise NotAFolder(f"{rel} in the AI library is not a folder.")


def create_item(root: Path, kind: Kind, name: str) -> tuple[str, str]:
    """Write the template for a new agent or skill and commit only that file ("New agent <name>" / "New skill
    <name>"). Answers (path, version). The name must have passed check_name. Raises Taken, NotAFolder or
    CommitFailed; on any failure nothing it made is left."""
    rel = item_path(kind, name)
    with lock:
        top = "agents" if kind == "agent" else "skills"
        _check_folder(root, top)
        if os.path.lexists(root / taken_path(kind, name)):
            raise Taken(taken_message(kind, name))
        made: list[Path] = []  # folders this call made, deepest last
        for folder in [root / top, *([root / top / name] if kind == "skill" else [])]:
            if not folder.exists():
                folder.mkdir()
                made.append(folder)
        file = root / rel
        try:
            file.write_text(template(kind, name))
            files.git(root, "add", "--", rel)
            files.git(root, *files.AUTHOR, "commit", "-q", "-m", f"New {kind} {name}", "--only", "--", rel)
        except BaseException as e:
            subprocess.run(["git", "reset", "-q", "--", rel], cwd=root, capture_output=True)  # unstage, if added
            file.unlink(missing_ok=True)
            for folder in reversed(made):
                shutil.rmtree(folder, ignore_errors=True)
            if isinstance(e, subprocess.CalledProcessError):
                message = (e.stderr or b"").decode(errors="replace").strip() or str(e)
                raise CommitFailed(message) from e
            if isinstance(e, OSError):
                raise CommitFailed(str(e)) from e
            raise
        return rel, files.version(file)
