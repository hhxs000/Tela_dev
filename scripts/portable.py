"""Assemble local Windows development builds from Git. No installation or network calls."""

import argparse
import ast
import hashlib
from io import BytesIO
from pathlib import Path
import re
import subprocess
import sys
from zipfile import ZipFile, ZipInfo

ROOT = Path(__file__).resolve().parents[1]
# No directory globs. Never copy the checkout, including .venv, keys or local media.
RUNTIME = frozenset("""
启动画布.cmd 开启CPU温度.cmd bootstrap.ps1 sensor.ps1 requirements.txt requirements-win.lock
launch.py server.py
backend/__init__.py backend/atomic_io.py backend/server.py backend/host_identity.py backend/process_supervisor.py
backend/setup_manager.py backend/system_probe.py backend/canvas_backups.py backend/job_receipts.py
backend/engine_adapters.py backend/media_cli.py backend/defect_inspector.py backend/media_workspace.py
backend/media_production.py backend/prompt_template_store.py backend/render_planner.py backend/scene_components.py backend/scene_document.py backend/scene_export.py backend/asset_lifecycle.py
backend/whitebox_api.py backend/whitebox_blender.py backend/whitebox_brain.py backend/whitebox_color.py backend/whitebox_service.py backend/whitebox_store.py backend/whitebox_video.py
assets/scene_build.py assets/scene_components.py assets/scene_media.py assets/whitebox_render.py seed.json 托管工作手册.md
vendor/liquid.js vendor/icons.js vendor/LIQUID-GLASS-LICENSE.txt vendor/UI-LICENSES.txt vendor/LUCIDE-LICENSE.txt
index.html
styles/style.css styles/skins.css styles/nodes.css styles/setup-ui.css styles/shell-ui.css styles/inspector.css styles/liquid.css styles/whitebox.css
js/api.js js/app.js js/board-graph.js js/board-recovery-ui.js
js/card-renderer.js js/collection.js js/consistency.js js/creation-desk.js js/director-batch.js js/director.js js/engines.js
js/frame-assets.js js/history.js js/inspector.js js/job-lifecycle.js js/material-gaps.js js/materials.js js/media-import.js
js/panel-controllers.js js/persistence.js js/post-production.js js/prompt-format.js js/prompt-templates.js
js/prompts.js js/reference-meta.js js/review.js js/script-doc.js js/scene-ai.js js/scene-components.js js/scene-doc.js js/scene-plan.js js/scene-standards.js js/scene-view.js js/setup-view.js js/slop.js js/snapshots.js
js/storyboard.js js/take-compare.js js/takes.js js/voice.js js/wires.js js/workflows.js js/writer-flow.js js/whitebox-ui.js js/whitebox-graph.js js/whitebox-engine.js js/whitebox-recipe.js js/zoom-view.js
mie-template/app/server.py
mie-template/custom_nodes/MieTela-H3Upscale/LICENSE
mie-template/custom_nodes/MieTela-H3Upscale/__init__.py
mie-template/custom_nodes/MieTela-H3Upscale/latent_upscaler.py
mie-template/custom_nodes/MieTela-H3Upscale/upscale_node.py
mie-template/custom_nodes/MieTela-Workbench/__init__.py
""".split())


def git(*args: str, data: bytes = b"") -> bytes:
    return subprocess.check_output(["git", *args], cwd=ROOT, input=data)


def runtime_at(commit: str) -> frozenset[str]:
    # Rollback must follow the allowlist at the requested revision. Extract the
    # literal as data, never import or execute historical packaging code.
    source = git("show", commit + ":scripts/portable.py").decode("utf8")
    return parse_runtime(source)


def parse_runtime(source: str) -> frozenset[str]:
    source = source.replace("\r\n", "\n")
    match = re.search(r'^RUNTIME = frozenset\("""(.*?)"""\.split\(\)\)$', source, re.M | re.S)
    if not match:
        raise ValueError("无法读取该提交的运行文件清单")
    names = match[1].split()
    if not names or len(names) != len({name.casefold() for name in names}):
        raise ValueError("运行文件清单为空或重复")
    for name in names:
        if not all(re.fullmatch(r"[\w-][\w.-]*", part) and not part.endswith(".")
                   for part in name.split("/")):
            raise ValueError("运行文件路径无效 " + name)
    return frozenset(names)


def sources(commit: str) -> dict[str, bytes]:
    runtime = runtime_at(commit)
    listing = git("ls-tree", "-rz", commit, "--", *sorted(runtime))
    entries = {}
    for line in listing.decode("utf8").split("\0"):
        if not line:
            continue
        attrs, name = line.split("\t", 1)
        mode, kind, oid = attrs.split()
        if mode not in ("100644", "100755") or kind != "blob" or name not in runtime:
            raise ValueError("运行清单中有目录或链接，无法组装 " + name)
        entries[name] = oid
    missing = runtime.difference(entries)
    if missing:
        raise ValueError("提交缺少运行文件 " + "、".join(sorted(missing)))
    # Reading blobs also avoids machine-specific Git checkout filters and line endings.
    stream = BytesIO(git("cat-file", "--batch", data="".join(oid + "\n" for oid in entries.values()).encode()))
    files = {}
    for name, oid in entries.items():
        actual, kind, size = stream.readline().decode().split()
        content = stream.read(int(size))
        if actual != oid or kind != "blob" or len(content) != int(size) or stream.read(1) != b"\n":
            raise ValueError("无法读取运行文件 " + name)
        if name.endswith((".cmd", ".ps1")):
            content = content.replace(b"\r\n", b"\n").replace(b"\n", b"\r\n")
        files[name] = content
    return files


def version(files: dict[str, bytes]) -> str:
    # Don't execute historical code to read its version.
    source = files.get("backend/host_identity.py") or files.get("host_identity.py")
    if source is None:
        raise ValueError("缺少 host_identity.py")
    for node in ast.parse(source).body:
        if not isinstance(node, ast.Assign):
            continue
        if not any(isinstance(t, ast.Name) and t.id == "APP_VERSION" for t in node.targets):
            continue
        value = node.value.value if isinstance(node.value, ast.Constant) else None
        if isinstance(value, str) and re.fullmatch(r"[0-9][a-zA-Z0-9.+-]*", value):
            return value
    raise ValueError("请检查 host_identity.py 中的 APP_VERSION 常量")


def archive(commit: str, files: dict[str, bytes]) -> bytes:
    # Fixed timestamps, permissions and uncompressed bytes make the entire ZIP comparable,
    # including local file names, links, duplicate entries, comments and the central directory.
    output = BytesIO()
    with ZipFile(output, "w") as package:
        package.comment = commit.encode("ascii")
        for name, content in sorted(files.items()):
            entry = ZipInfo(name)
            entry.create_system = 3
            entry.external_attr = 0o100644 << 16
            package.writestr(entry, content)
    return output.getvalue()


def build(folder: Path) -> Path:
    commit = git("rev-parse", "HEAD").decode().strip()
    files = sources(commit)
    target = folder / f"TelaCanvas-{version(files)}-{commit[:12]}.zip"
    payload = archive(commit, files)
    folder.mkdir(parents=True, exist_ok=True)
    with target.open("xb") as stream:
        stream.write(payload)
    return target


def verify(path: Path) -> tuple[str, bytes]:
    # Only the final revision ID is used before comparison. Never unpack untrusted paths.
    with path.open("rb") as stream:
        if stream.seek(0, 2) < 40:
            raise ValueError("开发包不完整")
        stream.seek(-40, 2)
        revision = stream.read(40)
        if not re.fullmatch(rb"[a-f0-9]{40}", revision):
            raise ValueError("开发包缺少有效的 Git 提交编号")
        commit = revision.decode()
        git("merge-base", "--is-ancestor", commit, "HEAD")
        files = sources(commit)
        expected = archive(commit, files)
        stream.seek(0)
        if stream.read(len(expected) + 1) != expected:
            raise ValueError("开发包与本地提交不一致，文件已损坏或被修改")
    return commit, expected


def unpack(path: Path, folder: Path) -> tuple[str, bytes]:
    commit, payload = verify(path)
    folder.mkdir(parents=True, exist_ok=False)
    # Only write the verified in-memory payload. Never reopen a replaceable input.
    with ZipFile(BytesIO(payload)) as package:
        for name in package.namelist():
            dest = folder / name
            dest.parent.mkdir(parents=True, exist_ok=True)
            with dest.open("xb") as stream:
                stream.write(package.read(name))
    return commit, payload


def main() -> None:
    parser = argparse.ArgumentParser(description="本地开发包工具，使用当前仓库的 Git 提交核验")
    commands = parser.add_subparsers(required=True, dest="command")
    commands.add_parser("build", help="组装 HEAD，不含工作区未提交的改动").add_argument("folder", type=Path)
    commands.add_parser("verify", help="只读检查开发包").add_argument("zip", type=Path)
    extract = commands.add_parser("unpack", help="核验后解压到新目录，保留以前的版本")
    extract.add_argument("zip", type=Path)
    extract.add_argument("folder", type=Path)
    args = parser.parse_args()
    try:
        path = build(args.folder) if args.command == "build" else args.zip
        commit, payload = unpack(path, args.folder) if args.command == "unpack" else verify(path)
        print(f"已核验 {path} · Git {commit[:12]} · {len(payload)} 字节")
        print("SHA-256", hashlib.sha256(payload).hexdigest())
        if args.command == "unpack":
            print("已解压至", args.folder)
    except FileExistsError as error:
        sys.exit("已保留现有文件或目录，请选择新位置 " + str(error.filename))
    except subprocess.CalledProcessError:
        sys.exit("无法从本地 Git 历史核实提交，请确认仓库和提交记录完整")
    except (OSError, ValueError, SyntaxError) as error:
        sys.exit("操作未完成，" + str(error))


if __name__ == "__main__":
    main()
