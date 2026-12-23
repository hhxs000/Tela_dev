// StoryDesk build: two esbuild bundles (server, UI) + concatenated CSS + one self-contained panel.html,
// then a lean copy of the plugin into ../storydesk-release (skip with --no-stage).
// Usage:  node build.mjs            build into dist/, bump the patch version, refresh ../storydesk-release
//         node build.mjs --no-bump  same, keeping the current version number
//         node build.mjs --tests-only   only bundle src/**/*.test.ts into .test-out/ (for `npm test`)
import { build } from 'esbuild';
import { copyFile, cp, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = dirname(fileURLToPath(import.meta.url));
const dist = join(root, 'dist');
const uiDist = join(dist, 'ui');
const testsOnly = process.argv.includes('--tests-only');

const writeJson = (file, value) => writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`);

/**
 * Every real build is a new release: the patch number goes up by one, so ZCode's plugin update
 * sees a change (a same-version build is reported as "already up to date"). The number is stamped
 * into package.json, the plugin manifest, the marketplace and — through esbuild's define — the code.
 * Pass --no-bump to keep the current number.
 */
function nextVersion() {
  const pkgFile = join(root, 'package.json');
  const pkg = JSON.parse(readFileSync(pkgFile, 'utf8'));
  let version = String(pkg.version);
  if (!testsOnly && !process.argv.includes('--no-bump')) {
    const m = /^(\d+)\.(\d+)\.(\d+)$/.exec(version);
    if (m) version = `${m[1]}.${m[2]}.${Number(m[3]) + 1}`;
    pkg.version = version;
    writeJson(pkgFile, pkg);
    const manifest = join(root, '.zcode-plugin', 'plugin.json');
    writeJson(manifest, { ...JSON.parse(readFileSync(manifest, 'utf8')), version });
    try {
      const marketFile = join(root, '..', 'marketplace.json');
      const market = JSON.parse(readFileSync(marketFile, 'utf8'));
      for (const plugin of market.plugins ?? []) if (plugin.name === pkg.name) plugin.version = version;
      writeJson(marketFile, market);
    } catch {
      // no marketplace file next to the source: nothing to stamp
    }
  }
  return version;
}

const version = nextVersion();
const define = { __STORYDESK_VERSION__: JSON.stringify(version) };

const banner = '/*! StoryDesk — 剧本分镜台 (ZCode plugin). Built from src/; do not edit dist/ by hand. */';

async function buildServer() {
  await build({
    entryPoints: [join(root, 'src/server/index.ts')],
    outfile: join(dist, 'server.mjs'),
    bundle: true,
    define,
    platform: 'node',
    format: 'esm',
    target: 'node18',
    legalComments: 'none',
    banner: { js: banner },
    logLevel: 'warning',
  });
}

async function buildUi() {
  await build({
    entryPoints: [join(root, 'src/ui/main.tsx')],
    outfile: join(uiDist, 'app.js'),
    bundle: true,
    define,
    platform: 'browser',
    format: 'iife',
    target: 'es2022',
    jsx: 'automatic',
    jsxImportSource: 'preact',
    minify: true,
    legalComments: 'none',
    banner: { js: banner },
    logLevel: 'warning',
  });
}

// CSS is plain files concatenated in a fixed order so tokens come first and views last.
const CSS_ORDER = ['tokens.css', 'base.css', 'chrome.css', 'canvas.css', 'nodes.css', 'views.css', 'assets.css', 'bible.css', 'settings.css', 'env.css'];

// The panel is one self-contained HTML file (ZCode reads it as a single MCP resource), so the bundled
// fonts travel inside the CSS as data URIs — no CDN and no separate font requests.
const FONTS = [
  { file: 'inter-var-latin.woff2', family: 'Inter', weight: '100 900' },
  { file: 'noto-sans-sc-var.woff2', family: 'Noto Sans SC', weight: '100 900' },
  { file: 'noto-serif-sc-600.woff2', family: 'Noto Serif SC', weight: '600' },
];

async function buildFontFaces() {
  const dir = join(root, 'src/ui/fonts');
  const parts = ['/* fonts: Inter, Noto Sans SC, Noto Serif SC — SIL OFL 1.1, see src/ui/fonts/ */'];
  for (const f of FONTS) {
    const bytes = await readFile(join(dir, f.file));
    parts.push(
      `@font-face{font-family:"${f.family}";font-style:normal;font-weight:${f.weight};font-display:swap;src:url(data:font/woff2;base64,${bytes.toString('base64')}) format("woff2")}`,
    );
  }
  return parts.join('\n');
}

async function buildCss() {
  const dir = join(root, 'src/ui/styles');
  const have = new Set(await readdir(dir));
  const parts = [await buildFontFaces()];
  for (const name of CSS_ORDER) {
    if (!have.has(name)) continue;
    parts.push(`/* ---- ${name} ---- */\n${await readFile(join(dir, name), 'utf8')}`);
  }
  return parts.join('\n');
}

async function buildPanel(css) {
  const js = await readFile(join(uiDist, 'app.js'), 'utf8');
  const html = `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<title>剧本分镜台</title>
<style>
${css}
</style>
</head>
<body>
<div id="root"><div class="boot">正在打开剧本分镜台…</div></div>
<script>
${js}
</script>
</body>
</html>
`;
  await writeFile(join(uiDist, 'panel.html'), html);
  await writeFile(join(uiDist, 'panel.css'), css);
}

async function buildTests() {
  const out = join(root, '.test-out');
  await mkdir(out, { recursive: true });
  const files = [];
  async function walk(dir) {
    for (const entry of await readdir(dir, { withFileTypes: true })) {
      const full = join(dir, entry.name);
      if (entry.isDirectory()) await walk(full);
      else if (entry.name.endsWith('.test.ts')) files.push(full);
    }
  }
  await walk(join(root, 'src'));
  await Promise.all(
    files.map((file) =>
      build({
        entryPoints: [file],
        outfile: join(out, relative(join(root, 'src'), file).replace(/[\\/]/g, '__').replace(/\.ts$/, '.mjs')),
        bundle: true,
        define,
        platform: 'node',
        format: 'esm',
        target: 'node18',
        logLevel: 'warning',
      }),
    ),
  );
  console.log(`tests bundled: ${files.length}`);
}

// What ZCode actually installs: only built artifacts. Source, node_modules and dev tooling stay
// in this folder; the marketplace points at the lean copy written next to it.
const release = join(root, '..', 'storydesk-release');
const RELEASE_FILES = ['.zcode-plugin/plugin.json', 'dist/server.mjs', 'dist/ui/panel.html', 'README.md', 'LICENSE'];

async function stageRelease() {
  await mkdir(release, { recursive: true });
  for (const file of RELEASE_FILES) {
    await mkdir(dirname(join(release, file)), { recursive: true });
    await copyFile(join(root, file), join(release, file));
  }
  await rm(join(release, 'skills'), { recursive: true, force: true });
  await cp(join(root, 'skills'), join(release, 'skills'), { recursive: true });
  const pkg = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'));
  await writeFile(join(release, 'package.json'), `${JSON.stringify({ name: pkg.name, version: pkg.version, private: true, type: 'module' }, null, 2)}\n`);
  console.log(`plugin staged → ${relative(process.cwd(), release)}`);
}

const started = Date.now();
if (testsOnly) {
  await buildTests();
} else {
  await mkdir(uiDist, { recursive: true });
  await Promise.all([buildServer(), buildUi()]);
  const css = await buildCss();
  await buildPanel(css);
  if (process.argv.includes('--tests')) await buildTests();
  console.log(`storydesk ${version} built in ${Date.now() - started} ms → ${relative(process.cwd(), dist) || 'dist'}`);
  if (process.argv.includes('--no-stage')) {
    console.log('(release copy skipped: --no-stage)');
  } else {
    await stageRelease();
  }
}
