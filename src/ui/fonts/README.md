# Bundled fonts

These files are embedded into `dist/ui/panel.html` as base64 data URIs by `build.mjs` — the panel
never calls a CDN and never makes a separate font request. Rebuild them with `python tools/build-fonts.py`.

| file | family | weights | source |
| --- | --- | --- | --- |
| `inter-var-latin.woff2` | Inter (Latin, digits) | 100–900 (variable) | `@fontsource-variable/inter` 5.3.2 |
| `noto-sans-sc-var.woff2` | Noto Sans SC (Chinese body) | 100–900 (variable) | Google Fonts `ofl/notosanssc/NotoSansSC[wght].ttf` |
| `noto-serif-sc-600.woff2` | Noto Serif SC (page title, project name) | 600 | notofonts/noto-cjk `Serif/SubsetOTF/SC/NotoSerifSC-SemiBold.otf` |

The two Chinese faces are subset to GB2312 level 1 (the 3 755 everyday hanzi), common Latin and
punctuation, and every character the UI source uses. Rarer characters fall back to the system
PingFang SC / Microsoft YaHei, which are listed after them in `--font-ui`.

All three are licensed under the SIL Open Font License 1.1 — see `OFL-Inter.txt`,
`OFL-NotoSansSC.txt` and `OFL-NotoSerifSC.txt` in this folder.
