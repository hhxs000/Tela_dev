// Round 04 end-to-end check: native ZCode proposes a shot change (no API key), the real panel
// HTTP page shows the proposal card, and the user picks 忽略 / 仅本次 / 写回分镜. Verifies: the
// model-visible propose_shot_change tool describes the default no-key path and is side-effect free
// on project.json; panel card shows 旧值 → 新值, 首帧/时长/画幅/最终提示词, defaults to 仅本次;
// dismiss and 仅本次 leave project.json byte-identical with revision unchanged and zero tasks;
// 写回分镜 updates only the shot field and Ctrl+Z restores it; editing the same field in the table
// invalidates the pending proposal (card disappears with a toast, old proposal can't be accepted);
// switching shots hides the card and an old proposal cannot be applied to the new target; switching
// projects clears proposals; console stays clean.
// Usage: NODE_PATH="E:\small model\TelaCanvas\node_modules" node dev/e2e-proposal.mjs
import { spawn } from 'node:child_process';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const root = join(dirname(dirname(fileURLToPath(import.meta.url))));
const require = createRequire(import.meta.url);
const { chromium } = require('playwright-core');

const report = [];
const check = (name, ok, extra = {}) => {
  report.push({ step: name, ok: !!ok });
  console.log(JSON.stringify({ step: name, ok: !!ok, ...extra }));
};

const base = await mkdtemp(join(tmpdir(), 'storydesk-prop-e2e-'));
const children = [];
let browser = null;
process.on('exit', () => {
  try {
    browser?.close();
  } catch {
    /* gone */
  }
  for (const child of children) {
    try {
      child.kill();
    } catch {
      /* gone */
    }
  }
  try {
    rmSync(base, { recursive: true, force: true });
  } catch {
    /* best effort */
  }
});

function startServer(baseDir) {
  const env = { ...process.env, STORYDESK_WORKSPACE: join(baseDir, 'ws'), STORYDESK_DATA: join(baseDir, 'data') };
  const child = spawn(process.execPath, [join(root, 'dist', 'server.mjs')], { env, stdio: ['pipe', 'pipe', 'pipe'] });
  children.push(child);
  let stderr = '';
  let stdoutBuffer = '';
  const pending = new Map();
  let seq = 0;
  child.stdout.on('data', (d) => {
    stdoutBuffer += d;
    let at;
    while ((at = stdoutBuffer.indexOf('\n')) >= 0) {
      const line = stdoutBuffer.slice(0, at).trim();
      stdoutBuffer = stdoutBuffer.slice(at + 1);
      if (!line) continue;
      let msg;
      try {
        msg = JSON.parse(line);
      } catch {
        continue;
      }
      if (msg.id != null && pending.has(msg.id)) pending.get(msg.id)(msg);
    }
  });
  const webUrl = new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`no web side-server url: ${stderr.slice(-400)}`)), 15000);
    child.stderr.on('data', (d) => {
      stderr += d;
      const m = stderr.match(/web side-server at (\S+)/);
      if (m) {
        clearTimeout(timer);
        resolve(m[1]);
      }
    });
    child.on('exit', (code) => reject(new Error(`server exited ${code}: ${stderr.slice(-400)}`)));
  });
  const send = (msg) => child.stdin.write(`${JSON.stringify(msg)}\n`);
  const request = (method, params) =>
    new Promise((resolve, reject) => {
      const id = ++seq;
      const timer = setTimeout(() => reject(new Error(`mcp ${method} timed out`)), 15000);
      pending.set(id, (msg) => {
        clearTimeout(timer);
        resolve(msg);
      });
      send({ jsonrpc: '2.0', id, method, params });
    });
  const callTool = async (name, args = {}) => {
    const r = await request('tools/call', { name, arguments: args });
    if (r.error) throw new Error(`${name}: ${JSON.stringify(r.error).slice(0, 300)}`);
    const res = r.result ?? {};
    const text = res.content?.find((c) => c.type === 'text')?.text ?? '';
    let structured = res.structuredContent;
    if (!structured) {
      try {
        structured = JSON.parse(text);
      } catch {
        structured = null;
      }
    }
    return { isError: !!res.isError, structured, text };
  };
  const rpc = async (method, params = {}) => {
    const r = await callTool('storydesk_app', { method, params });
    const env = r.structured ?? {};
    if (env.ok === false) throw new Error(`rpc ${method}: ${env.error?.message ?? r.text}`);
    return env;
  };
  const rpcError = async (method, params = {}) => {
    const r = await callTool('storydesk_app', { method, params });
    const env = r.structured ?? {};
    return env.ok === false ? env.error ?? { message: r.text } : null;
  };
  const ready = (async () => {
    const init = await request('initialize', { protocolVersion: '2026-01-26', capabilities: {}, clientInfo: { name: 'storydesk-e2e-proposal', version: '0' } });
    if (!init.result?.serverInfo) throw new Error(`initialize failed ${JSON.stringify(init).slice(0, 200)}`);
    send({ jsonrpc: '2.0', method: 'notifications/initialized' });
    return { webUrl: await webUrl };
  })();
  return { child, request, callTool, rpc, rpcError, ready };
}

const A = startServer(base);
const { webUrl } = await A.ready;
// round 05: the built server answers env.probe with a read-only report in the shared shape
const probed = await A.rpc('env.probe', {});
check(
  'round 05 real server: env.probe returns a read-only report (state, next step, log; no keys)',
  ['connected', 'installed-not-running', 'not-found', 'port-conflict', 'incompatible'].includes(probed.report?.state) &&
    typeof probed.report?.nextStep?.title === 'string' &&
    typeof probed.report?.stateLabel === 'string' &&
    Array.isArray(probed.report?.log) &&
    !JSON.stringify(probed).includes('llm_api_key'),
  { state: probed.report?.state, label: probed.report?.stateLabel, next: probed.report?.nextStep?.title },
);
const loaded = await A.rpc('sample.load', { name: 'prop-e2e' });
const path = loaded.path;
const project = loaded.project;
const ep = project.episodes[0];
const scene2 = ep.scenes[1];
const shot21 = project.scenes[scene2].shots[0];
const shot11 = project.scenes[ep.scenes[0]].shots[0];
const rev0 = project.revision;
const fileOf = () => readFile(path, 'utf8');
const projectOf = async () => JSON.parse(await fileOf());
const waitFile = async (pred, ms = 6000) => {
  const start = Date.now();
  while (Date.now() - start < ms) {
    try {
      const p = await projectOf();
      if (pred(p)) return p;
    } catch {
      /* mid-write */
    }
    await new Promise((r) => setTimeout(r, 150));
  }
  return null;
};

// ---- tools & no-key posture ------------------------------------------------------------------
const tools = (await A.request('tools/list', {})).result?.tools ?? [];
const proposeTool = tools.find((t) => t.name === 'propose_shot_change');
const runSkillTool = tools.find((t) => t.name === 'run_skill');
const boot = await A.rpc('bootstrap', {});
const noKeys = boot.config.ai.providers.every((p) => !p.hasKey);
check('fresh config has no API key yet (native proposal never asks for one)', noKeys, { providers: boot.config.ai.providers.map((p) => `${p.id}:${p.hasKey}`) });
check(
  'MCP registers propose_shot_change as the default no-key proposal tool (no project write, no generation)',
  !!proposeTool && /不需要自配 API Key/.test(proposeTool.description ?? '') && /不修改工程/.test(proposeTool.description ?? '') && /不启动生成/.test(proposeTool.description ?? '') && /不要同时用 edit_storyboard/.test(proposeTool.description ?? ''),
  { description: proposeTool?.description?.slice(0, 100) },
);
check('run_skill stays available and is labelled 使用自配 API', !!runSkillTool && /使用自配 API/.test(runSkillTool.description ?? '') && /不要.*替代/.test(runSkillTool.description ?? ''), { description: runSkillTool?.description?.slice(0, 90) });

// ---- browser: real panel in full-page HTTP mode ----------------------------------------------
const shotsDir = join(root, 'dev', 'shots');
await mkdir(shotsDir, { recursive: true });
browser = await chromium.launch({ channel: 'msedge', headless: true });
const ctx = await browser.newContext({ viewport: { width: 1700, height: 1000 }, permissions: ['clipboard-read', 'clipboard-write'] });
await ctx.addInitScript(() => {
  if (location.protocol !== 'http:') return;
  try {
    localStorage.setItem('storydesk:canvas-hint-v2', '1');
  } catch {
    /* opaque origin */
  }
});
const errors = [];
const watch = (p) => {
  p.on('console', (m) => m.type() === 'error' && errors.push(m.text().slice(0, 200)));
  p.on('pageerror', (e) => errors.push(`pageerror: ${e.message.slice(0, 200)}`));
  p.setDefaultTimeout(15000);
};

const page = await ctx.newPage();
watch(page);
await page.goto(webUrl, { waitUntil: 'load' });
await page.waitForSelector('.shot-row[data-shot-no="2-1"]', { timeout: 20000 });
await page.waitForTimeout(600);
const shot = (name) => page.screenshot({ path: join(shotsDir, name) });
const viewId = await page.evaluate(() => sessionStorage.getItem('storydesk:view-id:v1'));

// select 2-1 (movement 固定, duration 5) → model reads it
await page.click('.shot-row[data-shot-no="2-1"]');
await page.waitForSelector('.shot-panel[data-shot-panel-no="2-1"]');
await page.waitForTimeout(450);
const sel0 = await A.callTool('get_selected_shot', {});
check('select 2-1 in the panel and read it through get_selected_shot', !sel0.isError && sel0.structured?.shot?.id === shot21 && sel0.structured?.shot?.displayNo === '2-1' && sel0.structured?.revision === rev0 && sel0.structured?.shot?.movement === '固定', { shot: sel0.structured?.shot?.displayNo, revision: sel0.structured?.revision });
const fileBefore = await fileOf();

// ---- 1. propose movement 固定 → 缓慢推近 (no key, no project write) ---------------------------
const proposed = await A.callTool('propose_shot_change', {
  shotId: shot21,
  baseRevision: rev0,
  changes: { movement: '缓慢推近' },
  summary: '镜头改为缓慢推近，其他内容不动。',
});
const pv = proposed.structured?.proposal;
check(
  'propose_shot_change returns a structured proposal (旧值 → 新值, default 仅本次, no project change, zero tasks)',
  !proposed.isError && pv?.shotId === shot21 && pv?.displayNo === '2-1' && pv?.changes?.length === 1 && pv?.changes?.[0]?.field === 'movement' && pv?.changes?.[0]?.oldValue === '固定' && pv?.changes?.[0]?.newValue === '缓慢推近' && proposed.structured?.defaultScope === 'once' && proposed.structured?.projectUnchanged === true && proposed.structured?.tasksStarted === 0 && proposed.structured?.generationStarted === false && proposed.structured?.revision === rev0,
  { proposal: pv?.id, changes: pv?.changes?.map((c) => `${c.label} ${c.oldText}→${c.newText}`), tasks: proposed.structured?.tasksStarted },
);
check(
  'tool text tells the model to wait for the user and not call edit_storyboard/run_skill',
  /固定 → 缓慢推近/.test(proposed.text) && /仅本次/.test(proposed.text) && /不再使用 edit_storyboard|不要用 edit_storyboard|不要.*edit_storyboard/.test(proposed.text) && /不要调用 run_skill/.test(proposed.text) && /本次将送出/.test(proposed.text),
  { text: proposed.text.slice(0, 240) },
);
check('proposing never writes project.json or bumps the revision', (await fileOf()) === fileBefore && (await projectOf()).revision === rev0, { revision: (await projectOf()).revision });

// ---- 2. panel card appears with old→new, review inputs, default 仅本次 -----------------------
await page.waitForSelector(`.proposal-card[data-proposal-shot="${shot21}"]`, { timeout: 8000 });
await page.waitForTimeout(200);
const card = await page.evaluate(() => {
  const el = document.querySelector('.proposal-card');
  if (!el) return null;
  const txt = (sel) => el.querySelector(sel)?.textContent?.trim() ?? '';
  const once = el.querySelector('[data-proposal-scope="once"]');
  const write = el.querySelector('[data-proposal-scope="write"]');
  const primary = el.querySelector('[data-proposal-accept]');
  return {
    text: el.textContent ?? '',
    summary: txt('.proposal-summary'),
    field: txt('[data-proposal-field="movement"] .proposal-field'),
    old: txt('[data-proposal-field="movement"] .proposal-old'),
    new: txt('[data-proposal-field="movement"] .proposal-new'),
    prompt: txt('[data-proposal-prompt]'),
    promptLabel: txt('.proposal-prompt-label'),
    facts: [...el.querySelectorAll('.shot-fact')].map((f) => f.textContent?.replace(/\s+/g, ' ').trim() ?? ''),
    onceOn: once?.classList.contains('is-on') && once?.getAttribute('aria-checked') === 'true',
    writeOn: write?.classList.contains('is-on') ?? true,
    writeLabel: write?.textContent?.trim(),
    primary: primary?.textContent?.trim(),
    dismiss: el.querySelector('[data-proposal-dismiss]')?.textContent?.trim(),
  };
});
check(
  'proposal card shows 「运镜 固定 → 缓慢推近」, summary, 首帧/时长/画幅/最终提示词 and defaults to 仅本次',
  !!card && card.field === '运镜' && card.old === '固定' && card.new === '缓慢推近' && /镜头改为缓慢推近/.test(card.summary) && card.onceOn && !card.writeOn && card.writeLabel === '写回分镜' && card.primary === '用作本次输入' && card.dismiss === '忽略' && card.facts.some((f) => /首帧\s*没有首帧/.test(f)) && card.facts.some((f) => /时长 \/ 画幅\s*5 秒 · 16:9/.test(f)) && /最终提示词/.test(card.promptLabel) && /按模板组合/.test(card.promptLabel) && card.prompt.length > 5,
  { field: card?.field, old: card?.old, new: card?.new, onceOn: card?.onceOn, primary: card?.primary, facts: card?.facts, promptHead: card?.prompt?.slice(0, 40) },
);
await shot('round-04-proposal-1600.png');

// ---- 3. 忽略: nothing changes ----------------------------------------------------------------
await page.click('[data-proposal-dismiss]');
await page.waitForFunction(() => !document.querySelector('.proposal-card'));
await page.waitForTimeout(300);
const toastDismiss = await page.locator('.toast').last().textContent();
const selAfterDismiss = await A.callTool('get_selected_shot', {});
check('忽略 removes the card, says so, and leaves the project untouched', /已忽略提案/.test(toastDismiss ?? '') && (await fileOf()) === fileBefore && (await projectOf()).revision === rev0 && !selAfterDismiss.structured?.pendingProposal && selAfterDismiss.structured?.shot?.movement === '固定', { toast: (toastDismiss ?? '').slice(0, 40), revision: (await projectOf()).revision });

// ---- 4. propose again → default 仅本次: draft only, original shot unchanged --------------------
const p2 = await A.callTool('propose_shot_change', { shotId: shot21, baseRevision: rev0, changes: { movement: '缓慢推近' }, summary: '镜头改为缓慢推近，其他内容不动。' });
await page.waitForSelector(`.proposal-card[data-proposal-id="${p2.structured?.proposal?.id}"]`, { timeout: 8000 });
await page.click('[data-proposal-accept]');
await page.waitForSelector('.proposal-card.is-draft', { timeout: 8000 });
await page.waitForTimeout(300);
const draftUi = await page.evaluate(() => {
  const el = document.querySelector('.proposal-card.is-draft');
  const txt = (sel) => el?.querySelector(sel)?.textContent?.trim() ?? '';
  return {
    tag: txt('.proposal-tag'),
    chip: txt('.proposal-scope-chip'),
    old: txt('[data-draft-field="movement"] .proposal-old'),
    new: txt('[data-draft-field="movement"] .proposal-new'),
    prompt: txt('[data-draft-prompt]'),
    hint: txt('.proposal-hint'),
    meta: document.querySelector('[data-shot-meta]')?.textContent?.trim() ?? '',
    slotPrompt: [...document.querySelectorAll('.shot-fact')].map((f) => f.textContent?.replace(/\s+/g, ' ').trim() ?? ''),
    clearBtn: el?.querySelector('[data-draft-clear]')?.textContent?.trim() ?? '',
  };
});
const selDraft = await A.callTool('get_selected_shot', {});
const toastDraft = await page.locator('.toast').last().textContent();
check(
  'default 仅本次 accept shows a session draft card; original shot stays 固定 and project.json stays byte-identical',
  /本次输入已采用提案/.test(draftUi.tag) && draftUi.chip === '仅本次' && draftUi.old === '固定' && draftUi.new === '缓慢推近' && draftUi.meta.includes('固定') && !draftUi.meta.includes('缓慢推近') && /仅本次：原分镜没有改动/.test(draftUi.hint) && draftUi.clearBtn === '取消本次修改' && /已用作本次输入/.test(toastDraft ?? '') && (await fileOf()) === fileBefore && (await projectOf()).revision === rev0 && selDraft.structured?.shot?.movement === '固定' && selDraft.structured?.acceptedDraft?.id === (await page.locator('.proposal-card.is-draft').getAttribute('data-draft-id')),
  { tag: draftUi.tag, meta: draftUi.meta, revision: (await projectOf()).revision, acceptedDraft: selDraft.structured?.acceptedDraft?.id },
);
check('仅本次 draft still lets you review 首帧/时长/画幅/最终提示词 and states zero generation', draftUi.prompt.length > 5 && draftUi.slotPrompt.some((f) => /5 秒 · 16:9/.test(f)) && /没有启动生成/.test(draftUi.hint), { promptHead: draftUi.prompt.slice(0, 36) });
await shot('round-04-draft-1600.png');

// cancel the draft → gone, still nothing written
await page.click('[data-draft-clear]');
await page.waitForFunction(() => !document.querySelector('.proposal-card.is-draft'));
await page.waitForTimeout(300);
const selCleared = await A.callTool('get_selected_shot', {});
check('取消本次修改 removes the session draft without touching the project', !selCleared.structured?.acceptedDraft && (await fileOf()) === fileBefore && selCleared.structured?.shot?.movement === '固定', { toast: await page.locator('.toast').last().textContent() });

// ---- 5. propose again → switch to 写回分镜 → shot updates, Ctrl+Z restores --------------------
const p3 = await A.callTool('propose_shot_change', { shotId: shot21, baseRevision: rev0, changes: { movement: '缓慢推近' } });
await page.waitForSelector(`.proposal-card[data-proposal-id="${p3.structured?.proposal?.id}"]`, { timeout: 8000 });
await page.click('[data-proposal-scope="write"]');
const writeUi = await page.evaluate(() => ({
  writeOn: document.querySelector('[data-proposal-scope="write"]')?.classList.contains('is-on'),
  primary: document.querySelector('[data-proposal-accept]')?.textContent?.trim(),
  hint: document.querySelector('.proposal-hint')?.textContent?.trim(),
  chip: document.querySelector('.proposal-scope-chip')?.textContent?.trim(),
}));
check('choosing 写回分镜 makes the scope and button explicit (可以撤销, no generation)', writeUi.writeOn && writeUi.primary === '写回分镜' && writeUi.chip === '写回分镜' && /可以撤销/.test(writeUi.hint ?? '') && /不会启动生成/.test(writeUi.hint ?? ''), writeUi);
const beforeWrite = (await projectOf()).revision;
await page.click('[data-proposal-accept]');
await page.waitForFunction(() => !document.querySelector('.proposal-card'), null, { timeout: 8000 });
await page.waitForFunction((no) => document.querySelector('.shot-panel-title')?.textContent?.includes(no), '2-1');
const afterWrite = await waitFile((p) => p.shots[shot21].movement === '缓慢推近');
const metaAfterWrite = await page.locator('[data-shot-meta]').textContent();
const selWrite = await A.callTool('get_selected_shot', {});
check(
  '写回分镜 updates only the shot field (revision +1), panel shows 缓慢推近, no generation',
  !!afterWrite && afterWrite.revision === beforeWrite + 1 && afterWrite.shots[shot21].movement === '缓慢推近' && afterWrite.shots[shot21].visual === project.shots[shot21].visual && afterWrite.shots[shot21].duration === 5 && /缓慢推近/.test(metaAfterWrite ?? '') && selWrite.structured?.shot?.movement === '缓慢推近' && !selWrite.structured?.pendingProposal,
  { revision: afterWrite?.revision, meta: metaAfterWrite?.trim(), visual: afterWrite?.shots[shot21].visual?.slice(0, 20) },
);
// Ctrl+Z restores the shot (undo works through the normal replace batch)
await page.keyboard.press('Control+z');
const afterUndo = await waitFile((p) => p.shots[shot21].movement === '固定');
const metaAfterUndo = await page.locator('[data-shot-meta]').textContent();
check('Ctrl+Z undoes 写回分镜 (movement back to 固定, panel updated)', !!afterUndo && afterUndo.revision > (afterWrite?.revision ?? 0) && /固定/.test(metaAfterUndo ?? '') && !/缓慢推近/.test(metaAfterUndo ?? ''), { revision: afterUndo?.revision, meta: metaAfterUndo?.trim() });

// ---- 6. AI thinking while the user edits the same field: old proposal cannot be accepted ------
const curRev = (await projectOf()).revision;
const p4 = await A.callTool('propose_shot_change', { shotId: shot21, baseRevision: curRev, changes: { movement: '缓慢推近' }, summary: '镜头改为缓慢推近。' });
await page.waitForSelector(`.proposal-card[data-proposal-id="${p4.structured?.proposal?.id}"]`, { timeout: 8000 });
// user opens the real shot table and types a different movement
await page.click('.shot-panel-actions button:has-text("在表格中编辑")');
await page.waitForSelector(`.shots tr[data-shot="${shot21}"] td.col-movement input`, { timeout: 8000 });
const mvInput = page.locator(`.shots tr[data-shot="${shot21}"] td.col-movement input`);
await mvInput.fill('横移');
await mvInput.press('Tab');
const afterManual = await waitFile((p) => p.shots[shot21].movement === '横移');
let cardGone = false;
try {
  await page.waitForFunction(() => !document.querySelector('.proposal-card'), null, { timeout: 8000 });
  cardGone = true;
} catch {
  cardGone = false;
}
const toastStale = await page.locator('.toast').last().textContent();
const beforeStaleAccept = await projectOf();
const staleAccept = await A.rpcError('proposal.accept', { viewId, proposalId: p4.structured?.proposal?.id, shotId: shot21, scope: 'write' });
check(
  'manual edit of the same field in the table invalidates the pending proposal (card vanishes with a notice)',
  !!afterManual && cardGone && /提案已失效/.test(toastStale ?? ''),
  { manual: afterManual?.shots[shot21].movement, cardGone, toast: (toastStale ?? '').slice(0, 50) },
);
check(
  'the stale proposal cannot be accepted afterwards (no overwrite of the manual edit)',
  !!staleAccept && /不存在|处理|失效|过期/.test(staleAccept.message ?? '') && (await projectOf()).shots[shot21].movement === '横移' && (await projectOf()).revision === beforeStaleAccept.revision,
  { error: staleAccept?.code, message: staleAccept?.message?.slice(0, 60), movement: (await projectOf()).shots[shot21].movement, revisionBefore: beforeStaleAccept.revision, revisionAfter: (await projectOf()).revision },
);

// ---- 7. switching to another shot hides the proposal and an old proposal can't hit the new target
const r5 = (await projectOf()).revision;
const p5 = await A.callTool('propose_shot_change', { shotId: shot21, baseRevision: r5, changes: { duration: 4 }, summary: '时长改为 4 秒。' });
await page.waitForSelector(`.proposal-card[data-proposal-id="${p5.structured?.proposal?.id}"]`, { timeout: 8000 });
const fileBeforeSwitch = await fileOf();
await page.click('.shot-row[data-shot-no="1-1"]');
await page.waitForSelector('.shot-panel[data-shot-panel-no="1-1"]', { timeout: 8000 });
await page.waitForTimeout(500);
const cardOnNewShot = await page.locator('.proposal-card').count();
const wrongTarget = await A.rpcError('proposal.accept', { viewId, proposalId: p5.structured?.proposal?.id, shotId: shot11, scope: 'write' });
check(
  'switching to another shot shows no proposal card for the new target',
  cardOnNewShot === 0,
  { cards: cardOnNewShot },
);
check(
  'an old proposal cannot be applied to the newly selected shot (target mismatch, project untouched)',
  !!wrongTarget && wrongTarget.code === 'stale' && /不是当前选中的镜头/.test(wrongTarget.message ?? '') && (await fileOf()) === fileBeforeSwitch,
  { error: wrongTarget?.code, message: wrongTarget?.message?.slice(0, 60) },
);
// the original target is still 2-1 and its proposal still waits there (not consumed by the wrong-target click)
const pollOld = await A.rpc('proposal.poll', { viewId, shotId: shot21 });
check('a wrong-target click does not consume the proposal still waiting for its own shot', pollOld.proposal?.id === p5.structured?.proposal?.id && pollOld.draft == null, { pending: pollOld.proposal?.summary });

// ---- 8. switching project clears proposals (and switching back does not resurrect them) -------
await A.rpc('projects.create', { name: 'prop-other', title: '另一份工程' });
const switchSnap = await A.callTool('get_selected_shot', {});
check('switching to another project clears selection and pending proposals', switchSnap.structured?.selected === false && switchSnap.structured?.project?.title === '另一份工程', { project: switchSnap.structured?.project?.title, reason: switchSnap.structured?.reason });
await A.rpc('projects.open', { path });
const pollBack = await A.rpc('proposal.poll', { viewId, shotId: shot21 });
check('switching back does not resurrect the previous proposal or draft', pollBack.proposal == null && pollBack.draft == null, { proposal: pollBack.proposal, draft: pollBack.draft });

check('console is clean', errors.length === 0, { errors });

await browser.close();
browser = null;
for (const child of children) child.kill();
const failed = report.filter((r) => !r.ok);
console.log(JSON.stringify({ done: true, passed: report.length - failed.length, failed: failed.map((f) => f.step) }));
process.exit(failed.length ? 1 : 0);
