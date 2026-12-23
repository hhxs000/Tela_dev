"""Rebuild the three font subsets bundled in src/ui/fonts/ (run by hand, not by `npm run build`).

The panel is one self-contained HTML file, so the fonts live inside the CSS as data URIs (build.mjs
does the inlining). To keep that file small, the two Chinese families are subset to GB2312 level 1
(the 3 755 everyday hanzi) plus every character that appears in the source, and to common Latin,
punctuation, arrows and full-width forms. Anything rarer falls back to the system PingFang / YaHei.

Sources (downloaded into tools/fonts-src/, which is git-ignored):
  - Noto Sans SC variable (wght 100–900)  google/fonts  ofl/notosanssc/NotoSansSC[wght].ttf
  - Noto Serif SC SemiBold (600)          notofonts/noto-cjk  Serif/SubsetOTF/SC/NotoSerifSC-SemiBold.otf
  - Inter variable latin (wght 100–900)   @fontsource-variable/inter  files/inter-latin-wght-normal.woff2

Needs: Python 3 with fontTools + brotli (`pip install fonttools brotli`).
Usage:  python tools/build-fonts.py
"""
from __future__ import annotations

import glob
import os
import subprocess
import sys
import urllib.request

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SRC_DIR = os.path.join(ROOT, "tools", "fonts-src")
OUT_DIR = os.path.join(ROOT, "src", "ui", "fonts")

SOURCES = {
    "NotoSansSC-VF.ttf": "https://cdn.jsdelivr.net/gh/google/fonts@main/ofl/notosanssc/NotoSansSC%5Bwght%5D.ttf",
    "NotoSerifSC-SemiBold.otf": "https://cdn.jsdelivr.net/gh/notofonts/noto-cjk@main/Serif/SubsetOTF/SC/NotoSerifSC-SemiBold.otf",
    "inter-latin-var.woff2": "https://unpkg.com/@fontsource-variable/inter@5.3.2/files/inter-latin-wght-normal.woff2",
}


def fetch(name: str, url: str) -> str:
    os.makedirs(SRC_DIR, exist_ok=True)
    path = os.path.join(SRC_DIR, name)
    if not os.path.exists(path):
        print(f"downloading {name} …")
        urllib.request.urlretrieve(url, path)
    return path


def charset() -> str:
    chars: set[str] = set()
    chars.update(chr(cp) for cp in range(0x20, 0x7F))  # ASCII
    chars.update(chr(cp) for cp in range(0xA0, 0x100))  # Latin-1 (· × © …)
    for hi in range(0xB0, 0xD8):  # GB2312 level 1: the 3 755 common hanzi
        for lo in range(0xA1, 0xFF):
            try:
                chars.add(bytes([hi, lo]).decode("gb2312"))
            except UnicodeDecodeError:
                pass
    for lo, hi in [
        (0x2000, 0x206F),  # general punctuation — … — “ ” ‘ ’
        (0x2190, 0x21FF),  # arrows
        (0x2200, 0x22FF),  # math (⋯)
        (0x2460, 0x24FF),  # circled numbers
        (0x25A0, 0x25FF),  # geometric shapes (▶)
        (0x2600, 0x27BF),  # misc symbols / dingbats (✦ ✓)
        (0x3000, 0x303F),  # CJK symbols and punctuation
        (0xFF00, 0xFFEF),  # full-width forms
    ]:
        chars.update(chr(cp) for cp in range(lo, hi + 1))
    # every character the panel itself writes, so no UI string can miss its glyph
    for pattern in ("src/**/*.ts", "src/**/*.tsx", "src/**/*.css", "src/**/*.html", "docs/**/*.md", "README.md", ".zcode-plugin/plugin.json"):
        for path in glob.glob(os.path.join(ROOT, pattern), recursive=True):
            with open(path, encoding="utf-8") as fh:
                chars.update(ch for ch in fh.read() if ord(ch) >= 0x20)
    return "".join(sorted(chars))


def subset(src: str, out: str, text_file: str, *extra: str) -> None:
    subprocess.run(
        [
            sys.executable,
            "-m",
            "fontTools.subset",
            src,
            f"--text-file={text_file}",
            f"--output-file={out}",
            "--flavor=woff2",
            "--layout-features=*",
            "--no-hinting",
            *extra,
        ],
        check=True,
    )
    print(f"{os.path.basename(out)}  {os.path.getsize(out) / 1024:.0f} KB")


def main() -> None:
    os.makedirs(OUT_DIR, exist_ok=True)
    text_file = os.path.join(SRC_DIR, "charset.txt")
    with open(text_file, "w", encoding="utf-8") as fh:
        fh.write(charset())

    sans = fetch("NotoSansSC-VF.ttf", SOURCES["NotoSansSC-VF.ttf"])
    serif = fetch("NotoSerifSC-SemiBold.otf", SOURCES["NotoSerifSC-SemiBold.otf"])
    inter = fetch("inter-latin-var.woff2", SOURCES["inter-latin-var.woff2"])

    # Inter already ships as a small latin-only variable woff2 (≈48 KB): use it as it is
    with open(inter, "rb") as src, open(os.path.join(OUT_DIR, "inter-var-latin.woff2"), "wb") as dst:
        dst.write(src.read())
    print(f"inter-var-latin.woff2  {os.path.getsize(os.path.join(OUT_DIR, 'inter-var-latin.woff2')) / 1024:.0f} KB")

    subset(sans, os.path.join(OUT_DIR, "noto-sans-sc-var.woff2"), text_file)
    subset(serif, os.path.join(OUT_DIR, "noto-serif-sc-600.woff2"), text_file, "--desubroutinize")


if __name__ == "__main__":
    main()
