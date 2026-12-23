// Round 02 end-to-end check: board cards switch between 镜头 rows and the full table; every row
// is one Shot (thumbnail 104×59, shot no, short visual, seconds, status) and never scrolls
// sideways; selecting a shot opens the production panel on the right (closable, clear of the
// host chat reserve) and a full-width returnable detail below 800px; picking a first frame in the
// panel shows up in the row, the table cell and the panel; selection survives scene switches,
// zoom, pan, view switches and locating the shot back on the canvas; keyboard works; dark/narrow
// layouts do not overflow; no cards are added or resized.
// Usage: NODE_PATH="E:\small model\TelaCanvas\node_modules" node dev/e2e-shots.mjs
import { createServer } from 'node:http';
import { mkdir, readFile } from 'node:fs/promises';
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

const html = await readFile(join(root, 'dist', 'ui', 'panel.html'));
const server = createServer((req, res) => {
  res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
  res.end(html);
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const port = server.address().port;
const shotsDir = join(root, 'dev', 'shots');
await mkdir(shotsDir, { recursive: true });

const browser = await chromium.launch({ channel: 'msedge', headless: true });
const ctx = await browser.newContext({ viewport: { width: 1600, height: 900 } });
await ctx.addInitScript(() => {
  if (location.protocol !== 'http:') return;
  try {
    localStorage.setItem('storydesk:canvas-hint-v2', '1');
    if (!sessionStorage.getItem('__round02_init')) {
      sessionStorage.setItem('__round02_init', '1');
      localStorage.removeItem('storydesk:board-mode:v1');
      localStorage.removeItem('storydesk:canvas-prefs:v1');
    }
  } catch {
    /* opaque origin */
  }
});
const page = await ctx.newPage();
const errors = [];
page.on('console', (m) => m.type() === 'error' && errors.push(m.text().slice(0, 200)));
page.on('pageerror', (e) => errors.push(`pageerror: ${e.message.slice(0, 200)}`));
page.setDefaultTimeout(12000);
const shot = (name) => page.screenshot({ path: join(shotsDir, name) });

const openMock = async () => {
  await page.goto('about:blank');
  await page.goto(`http://127.0.0.1:${port}/?mock=1`, { waitUntil: 'load' });
  await page.waitForSelector('.shot-row', { timeout: 15000 });
  await page.waitForTimeout(700);
};

const addHostOverlay = () =>
  page.evaluate(() => {
    document.getElementById('fake-host-chat')?.remove();
    const el = document.createElement('div');
    el.id = 'fake-host-chat';
    el.textContent = '模拟 ZCode 对话输入框（576×120）';
    Object.assign(el.style, {
      position: 'fixed',
      right: '0',
      bottom: '0',
      width: '576px',
      height: '120px',
      zIndex: '2147483000',
      background: 'rgba(28, 36, 52, 0.82)',
      color: '#fff',
      font: '600 14px/1.4 system-ui, sans-serif',
      display: 'grid',
      placeItems: 'center',
      pointerEvents: 'auto',
    });
    document.body.appendChild(el);
  });

const snapshot = () =>
  page.evaluate(() => {
    const rect = (el) => {
      if (!el) return null;
      const r = el.getBoundingClientRect();
      const n = (v) => Math.round(v * 10) / 10;
      return { l: n(r.left), t: n(r.top), r: n(r.right), b: n(r.bottom), w: n(r.width), h: n(r.height) };
    };
    const boards = [...document.querySelectorAll('.node[data-kind="board"]')].map((b) => {
      const body = b.querySelector('.node-body');
      return {
        id: b.dataset.node,
        x: parseFloat(b.style.left),
        y: parseFloat(b.style.top),
        w: parseFloat(b.style.width),
        h: b.offsetHeight,
        mode: b.querySelector('.seg-toggle .is-on')?.textContent?.trim() ?? '',
        rows: [...b.querySelectorAll('.shot-row')].map((r) => ({
          no: r.dataset.shotNo,
          h: r.offsetHeight,
          w: r.offsetWidth,
          sw: r.scrollWidth,
          pressed: r.getAttribute('aria-pressed') === 'true',
          thumb: !!r.querySelector('.shot-thumb'),
          thumbImg: !!r.querySelector('.shot-thumb img'),
          title: r.querySelector('.shot-row-title')?.textContent?.trim() ?? '',
          noText: r.querySelector('.shot-row-no')?.textContent?.trim() ?? '',
          dur: r.querySelector('.shot-row-dur')?.textContent?.trim() ?? '',
          status: r.querySelector('.shot-status')?.textContent?.trim() ?? '',
          missing: !!r.querySelector('.badge.warn'),
          selected: r.classList.contains('is-selected'),
        })),
        tables: b.querySelectorAll('table.shots').length,
        bodyScroll: body ? body.scrollWidth - body.clientWidth : null,
      };
    });
    const scenes = [...document.querySelectorAll('.node[data-kind="scene"]')].map((n) => ({
      id: n.dataset.node,
      x: parseFloat(n.style.left),
      y: parseFloat(n.style.top),
      w: parseFloat(n.style.width),
    }));
    const panel = document.querySelector('.shot-panel');
    const closeBtn = panel?.querySelector('.shot-panel-close');
    const backBtn = panel?.querySelector('.shot-panel-back');
    return {
      nodeCount: document.querySelectorAll('.node[data-node]').length,
      boards,
      scenes,
      panel: panel
        ? {
            no: panel.dataset.shotPanelNo,
            shotId: panel.dataset.shotPanel,
            rect: rect(panel),
            title: panel.querySelector('h2')?.textContent?.trim() ?? '',
            closeDisplay: closeBtn ? getComputedStyle(closeBtn).display : null,
            backDisplay: backBtn ? getComputedStyle(backBtn).display : null,
            previewImg: panel.querySelector('.shot-preview img')?.getAttribute('src') ?? null,
            hasMissingText: (panel.textContent ?? '').includes('还没有首帧'),
            frameBtn: panel.querySelector('.shot-panel-frame-row .btn')?.textContent?.trim() ?? '',
          }
        : null,
      topbar: rect(document.querySelector('.topbar')),
      canvas: rect(document.querySelector('.canvas')),
      dock: rect(document.querySelector('.dock')),
      host: rect(document.getElementById('fake-host-chat')),
      vp: (() => {
        const m = /translate\(([-\d.]+)px,\s*([-\d.]+)px\)\s*scale\(([-\d.]+)\)/.exec(document.querySelector('.world')?.style.transform ?? '');
        return m ? { x: Number(m[1]), y: Number(m[2]), zoom: Number(m[3]) } : null;
      })(),
      zoomText: document.querySelector('.zoom-value')?.textContent?.trim() ?? '',
      docOverflow: document.documentElement.scrollWidth - innerWidth,
    };
  });

const selectedNo = () => page.evaluate(() => document.querySelector('.shot-row[aria-pressed="true"]')?.dataset.shotNo ?? null);
const panelNo = () => page.evaluate(() => document.querySelector('.shot-panel')?.dataset.shotPanelNo ?? null);

// ---------------------------------------------------------------------------
// 1. sample layout + 镜头 mode rows (both widths, no sideways scrolling, no new nodes)
// ---------------------------------------------------------------------------
await openMock();
await addHostOverlay();
await page.waitForTimeout(200);
const initial = await snapshot();
await shot('round-02-shots-1600.png');

const layoutOk =
  initial.boards.length === 3 &&
  initial.scenes.length === 3 &&
  initial.scenes.every((s, i) => initial.boards[i].x === s.x && initial.boards[i].w === 400) &&
  initial.boards.every((b) => b.mode === '镜头' && b.tables === 0 && b.rows.length === 2) &&
  initial.boards.every((b) => b.bodyScroll !== null && b.bodyScroll <= 1) &&
  initial.nodeCount === 10;
check('sample: 3 scene columns with 400px boards underneath, each in 镜头 mode with one row per Shot', layoutOk, {
  scenes: initial.scenes.map((s) => `${s.x},${s.y},w${s.w}`),
  boards: initial.boards.map((b) => `${b.x},${b.y},w${b.w} mode=${b.mode} rows=${b.rows.length} scroll=${b.bodyScroll}`),
  nodes: initial.nodeCount,
});

const initialRectOverlap = await page.evaluate(() => {
  const rs = [...document.querySelectorAll('.node[data-node]')].map((n) => {
    const r = n.getBoundingClientRect();
    return { id: n.dataset.node, l: r.left, t: r.top, r: r.right, b: r.bottom };
  });
  for (let i = 0; i < rs.length; i++) {
    for (let j = i + 1; j < rs.length; j++) {
      const a = rs[i];
      const b = rs[j];
      if (a.l < b.r - 0.5 && b.l < a.r - 0.5 && a.t < b.b - 0.5 && b.t < a.b - 0.5) return `${a.id} overlaps ${b.id}`;
    }
  }
  return null;
});
check('sample at 100%: scenes and 400px boards never overlap each other', !initialRectOverlap, { overlap: initialRectOverlap });

const rowShapeOk = initial.boards.every((b) =>
  b.rows.every((r) => r.h >= 84 && r.h <= 100 && r.sw <= r.w + 1 && r.thumb && r.noText && r.title && r.dur === '5 秒' && r.status === '待生成'),
);
const firstBoard = initial.boards[0];
check('shot rows carry thumbnail, 镜号, short visual, seconds and status without horizontal scroll', rowShapeOk && firstBoard.rows[0].thumbImg && !firstBoard.rows[0].missing && !firstBoard.rows[1].thumbImg && firstBoard.rows[1].missing, {
  row1: firstBoard.rows[0],
  row2: firstBoard.rows[1],
});

// ---------------------------------------------------------------------------
// 2. click 1-2 → ring + panel title together, panel on the right clear of topbar/host/dock
// ---------------------------------------------------------------------------
await page.locator('.shot-row[data-shot-no="1-2"]').click();
await page.waitForSelector('.shot-panel');
await page.waitForTimeout(400);
await shot('round-02-selected-1600.png');
const selected = await snapshot();
const p = selected.panel;
const panelPlaceOk =
  !!p &&
  p.no === '1-2' &&
  p.title.includes('1-2') &&
  p.rect.w >= 360 &&
  p.rect.w <= 420 &&
  p.rect.l > 1600 * 0.6 &&
  p.rect.r <= 1600 - 8 &&
  p.rect.t >= selected.topbar.b &&
  p.rect.b <= selected.host.t - 8 &&
  p.rect.b <= selected.dock.t &&
  p.closeDisplay !== 'none' &&
  p.backDisplay === 'none';
const ringOk = (await selectedNo()) === '1-2' && firstBoard.rows[0] && selected.boards[0].rows[1].selected && !selected.boards[0].rows[0].selected;
check('selecting 1-2 shows the selection ring and the closable right-hand production panel clear of host/dock', panelPlaceOk && ringOk, {
  panel: p && { no: p.no, rect: p.rect, title: p.title, close: p.closeDisplay, back: p.backDisplay },
  selectedRow: await selectedNo(),
  host: selected.host,
  dockTop: selected.dock.t,
});

// round 03: the same pick is announced to the server session through selection.set (mock mirror)
const synced = await page.evaluate(() => {
  const m = globalThis.__storydeskMockSelection;
  const row = document.querySelector('.shot-row.is-selected');
  return {
    current: m?.current ?? null,
    sets: m?.sets ?? 0,
    copyBtn: [...document.querySelectorAll('.shot-panel-actions button')].some((b) => b.textContent.includes('引用此镜')),
    rowShot: row?.dataset.shot ?? null,
    panelTitle: document.querySelector('.shot-panel h2')?.textContent ?? '',
  };
});
check('round 03: selecting 1-2 syncs the session selection context and offers 引用此镜', synced.current?.shotId === synced.rowShot && synced.current?.shotId === p?.shotId && synced.sets >= 1 && synced.copyBtn && synced.panelTitle.includes('1-2'), {
  current: synced.current,
  sets: synced.sets,
  copyBtn: synced.copyBtn,
});

// ---------------------------------------------------------------------------
// 3. pick an existing first frame in the panel → row thumb, panel preview and table cell agree
// ---------------------------------------------------------------------------
const frameBtnBefore = p.frameBtn;
await page.locator('.shot-panel-frame-row .btn').click();
await page.waitForSelector('.pop .menu-item');
const pickerLabels = await page.locator('.pop .menu-item').allInnerTexts();
await shot('round-02-picker-1600.png');
await page.locator('.pop .menu-item').first().click();
await page.waitForTimeout(600);
await page.keyboard.press('Escape');
await page.waitForTimeout(300);
const afterFrame = await snapshot();
await shot('round-02-frame-set-1600.png');
const row12 = afterFrame.boards[0].rows[1];
const previewSrc = afterFrame.panel?.previewImg;
check('picking the existing first frame updates the 1-2 row thumbnail and the panel preview', frameBtnBefore === '选择首帧' && pickerLabels.some((t) => t.includes('雨夜灯塔 · 示例首帧')) && row12.thumbImg && !row12.missing && afterFrame.panel?.frameBtn === '更换首帧' && !!previewSrc && previewSrc.startsWith('data:image/'), {
  pickerLabels,
  frameBtnBefore,
  frameBtnAfter: afterFrame.panel?.frameBtn,
  row12,
  previewLen: previewSrc?.length ?? 0,
});

// ---------------------------------------------------------------------------
// 4. switch to 表格 and back: same Shot, same first frame, selection stays; manual edit shows in rows
// ---------------------------------------------------------------------------
await page.locator('.node[data-kind="board"]').first().locator('.seg-toggle button:has-text("表格")').click();
await page.waitForSelector('.node[data-kind="board"] table.shots');
await page.waitForTimeout(400);
const tableState = await page.evaluate(() => {
  const board = document.querySelector('.node[data-kind="board"]');
  const sel = board?.querySelector('tr[data-shot].is-selected');
  const img = sel?.querySelector('td.col-firstFrame img');
  const heads = [...(board?.querySelectorAll('.shots th') ?? [])].map((t) => t.textContent.trim());
  return {
    mode: board?.querySelector('.seg-toggle .is-on')?.textContent?.trim(),
    selectedShot: sel?.getAttribute('data-shot') ?? null,
    firstFrameImg: img?.getAttribute('src') ?? null,
    hasFirstFrameCol: heads.includes('首帧'),
    rows: board?.querySelectorAll('tr[data-shot]').length ?? 0,
    hasShotRows: !!board?.querySelector('.shot-row'),
  };
});
await shot('round-02-table-1600.png');
check('切回表格: complete table with 首帧 column, same selected Shot and the same first-frame image', tableState.mode === '表格' && tableState.hasFirstFrameCol && tableState.rows === 2 && !tableState.hasShotRows && tableState.selectedShot === afterFrame.panel?.shotId && !!tableState.firstFrameImg && tableState.firstFrameImg === previewSrc, {
  mode: tableState.mode,
  selectedShot: tableState.selectedShot,
  firstFrameMatch: tableState.firstFrameImg === previewSrc,
  hasFirstFrameCol: tableState.hasFirstFrameCol,
});

// manual edit in the table shows up in 镜头 mode without changing the Shot identity
const visualCell = page.locator('.node[data-kind="board"] tr[data-shot] textarea.cell[placeholder="镜头里看到什么…"]').nth(1);
await visualCell.click();
await visualCell.fill('小满在码头回头望向灯塔');
await page.keyboard.press('Tab');
await page.waitForTimeout(700);
await page.locator('.node[data-kind="board"]').first().locator('.seg-toggle button:has-text("镜头")').click();
await page.waitForSelector('.shot-row');
await page.waitForTimeout(400);
const backShots = await snapshot();
const editedRow = backShots.boards[0].rows[1];
check('切回镜头: selection stays on 1-2 and the manual edit is the same Shot shown in the row', backShots.boards[0].mode === '镜头' && editedRow.selected && editedRow.title === '小满在码头回头望向灯塔' && backShots.panel?.no === '1-2' && backShots.nodeCount === initial.nodeCount, {
  mode: backShots.boards[0].mode,
  editedTitle: editedRow.title,
  selected: editedRow.selected,
  panelNo: backShots.panel?.no,
  nodes: backShots.nodeCount,
});

// ---------------------------------------------------------------------------
// 5. view switch, scene switch, zoom, pan, locate back — selection is never lost
// ---------------------------------------------------------------------------
// first: switching to 剧本页 and back keeps 1-2 selected and the panel open
await page.click('.dock-btn[title="剧本页"]');
await page.waitForTimeout(500);
await page.click('.dock-btn[title="画布"]');
await page.waitForSelector('.shot-row');
await page.waitForTimeout(500);
const afterView = await snapshot();
check('切视图: 1-2 is still selected when returning to the canvas (panel + ring stay)', afterView.panel?.no === '1-2' && afterView.boards[0].rows[1].selected && afterView.nodeCount === initial.nodeCount, {
  panel: afterView.panel?.no,
  selected: afterView.boards[0].rows[1].selected,
  nodes: afterView.nodeCount,
});

await page.locator('.shot-row[data-shot-no="2-1"]').click();
await page.waitForTimeout(300);
const second = await snapshot();
check('切场: clicking 2-1 moves the ring and the panel to 2-1', second.panel?.no === '2-1' && second.boards[1].rows[0].selected && !second.boards[0].rows[1].selected, {
  panel: second.panel?.no,
  board2Row1: second.boards[1].rows[0].selected,
  board1Row2: second.boards[0].rows[1].selected,
});

for (let i = 0; i < 3; i++) {
  await page.click('.zoom .icon-btn[title="缩小 (-)"]');
  await page.waitForTimeout(150);
}
await page.waitForTimeout(300);
const zoomed = await snapshot();
check('缩放: zooming out keeps the 2-1 selection and the panel', zoomed.panel?.no === '2-1' && zoomed.boards[1].rows[0].selected && parseFloat(zoomed.zoomText) < 75 && zoomed.nodeCount === initial.nodeCount, {
  zoom: zoomed.zoomText,
  panel: zoomed.panel?.no,
  selected: await selectedNo(),
});

// pan the world far away from a blank spot, then 定位 brings the same scene's board card back
await page.mouse.move(150, 450);
await page.mouse.down();
await page.mouse.move(550, 700, { steps: 8 });
await page.mouse.up();
await page.waitForTimeout(350);
await page.locator('.shot-panel .btn:has-text("定位")').click();
await page.waitForTimeout(700);
const located = await snapshot();
const board2 = located.boards[1];
const board2Rect = await page.evaluate(() => {
  const b = document.querySelectorAll('.node[data-kind="board"]')[1];
  const c = document.querySelector('.canvas').getBoundingClientRect();
  const r = b.getBoundingClientRect();
  return { l: r.left - c.left, t: r.top - c.top, r: c.right - r.right, b: c.bottom - r.bottom };
});
const flashed = await page.evaluate(() => !!document.querySelector('.shot-row[data-shot-no="2-1"]')?.classList.contains('flash'));
await shot('round-02-located-1600.png');
check('定位: brings the shot’s own board card back into view, flashes its row and keeps 2-1 selected', !!board2 && board2Rect.l >= -1 && board2Rect.t >= -1 && board2Rect.r >= -1 && board2Rect.b >= -1 && flashed && located.panel?.no === '2-1' && located.boards[1].rows[0].selected, {
  board2Rect,
  flashed,
  panel: located.panel?.no,
});

// 回到原镜: at 100% the first board is still on screen — pick 1-2 again, then pan a little
await page.click('.zoom-value');
await page.waitForTimeout(400);
await page.locator('.shot-row[data-shot-no="1-2"]').click();
await page.waitForTimeout(300);
await page.mouse.move(800, 450);
await page.mouse.wheel(0, -24);
await page.waitForTimeout(250);
const afterPan = await snapshot();
check('回到原镜: picking 1-2 again and panning keeps the selection and panel on 1-2', afterPan.panel?.no === '1-2' && afterPan.boards[0].rows[1].selected && afterPan.nodeCount === initial.nodeCount, {
  panel: afterPan.panel?.no,
  selected: afterPan.boards[0].rows[1].selected,
  nodes: afterPan.nodeCount,
});

// keyboard: Enter on a focused row selects it, Space on the board toggle switches mode, Escape clears
await page.evaluate(() => document.querySelector('.shot-row[data-shot-no="1-1"]')?.focus());
await page.keyboard.press('Enter');
await page.waitForTimeout(400);
const keySelected = await panelNo();
await page.evaluate(() => [...document.querySelectorAll('.node[data-kind="board"] .seg-toggle button')].find((b) => b.textContent?.trim() === '表格')?.focus());
await page.keyboard.press('Space');
await page.waitForTimeout(400);
const keyMode = await page.evaluate(() => document.querySelector('.node[data-kind="board"] .seg-toggle .is-on')?.textContent?.trim());
await page.keyboard.press('Escape');
await page.waitForTimeout(300);
check('键盘: Enter selects a shot row, Space toggles 镜头/表格, Escape clears the selection', keySelected === '1-1' && keyMode === '表格' && (await panelNo()) === null, {
  keySelected,
  keyMode,
  panelAfterEsc: await panelNo(),
});
await page.locator('.node[data-kind="board"]').first().locator('.seg-toggle button:has-text("镜头")').click();
await page.waitForTimeout(300);

// ---------------------------------------------------------------------------
// 6. narrow (<800px): full-width returnable single-shot detail
// ---------------------------------------------------------------------------
await page.locator('.shot-row[data-shot-no="1-2"]').click();
await page.waitForSelector('.shot-panel');
await page.setViewportSize({ width: 560, height: 900 });
await page.waitForTimeout(500);
const narrow = await snapshot();
await shot('round-02-narrow-560.png');
const np = narrow.panel;
const narrowOk =
  !!np &&
  np.no === '1-2' &&
  np.rect.l >= 8 &&
  np.rect.r <= 560 - 8 &&
  np.rect.w >= 500 &&
  np.backDisplay !== 'none' &&
  np.closeDisplay === 'none' &&
  np.rect.t >= narrow.topbar.b &&
  np.rect.b <= narrow.dock.t + 4 &&
  narrow.docOverflow <= 0;
check('窄屏: same 1-2 becomes a full-width detail with 返回画布 and fits the viewport', narrowOk, {
  panel: np && { no: np.no, rect: np.rect, back: np.backDisplay, close: np.closeDisplay },
  topbarBottom: narrow.topbar.b,
  dockTop: narrow.dock.t,
  overflow: narrow.docOverflow,
});

await page.click('.shot-panel-back');
await page.waitForTimeout(400);
const returned = await snapshot();
check('窄屏返回画布: detail closes, selection clears and the canvas is clickable again', !returned.panel && (await selectedNo()) === null && returned.nodeCount === initial.nodeCount, {
  panel: returned.panel,
  selected: await selectedNo(),
});

// ---------------------------------------------------------------------------
// 7. dark + 420 narrow, panel open: no horizontal overflow, rows intact
// ---------------------------------------------------------------------------
await page.setViewportSize({ width: 420, height: 860 });
await page.emulateMedia({ colorScheme: 'dark' });
await page.waitForTimeout(450);
await page.locator('.shot-row[data-shot-no="1-2"]').click();
await page.waitForSelector('.shot-panel');
await page.waitForTimeout(400);
await shot('round-02-narrow-420-dark.png');
const dark = await snapshot();
const darkOk =
  dark.boards.every((b) => b.bodyScroll !== null && b.bodyScroll <= 1) &&
  dark.boards[0].rows.every((r) => r.sw <= r.w + 1 && r.h >= 84 && r.h <= 100) &&
  dark.docOverflow <= 0 &&
  !!dark.panel &&
  dark.panel.rect.l >= 8 &&
  dark.panel.rect.r <= 420 - 8;
check('420 dark: shot rows and the open detail fit without horizontal overflow', darkOk, {
  overflow: dark.docOverflow,
  rows: dark.boards[0].rows.map((r) => `${r.no} h${r.h}`),
  panel: dark.panel && { l: dark.panel.rect.l, r: dark.panel.rect.r },
});

// wide dark screenshot too (closing detail then selecting widens back to the right-hand panel)
await page.emulateMedia({ colorScheme: 'light' });
await page.setViewportSize({ width: 1600, height: 900 });
await page.waitForTimeout(450);
await page.click('.shot-panel-close');
await page.waitForTimeout(300);
const closed = await snapshot();
check('wide close button clears the selection and closes the panel', !closed.panel && (await selectedNo()) === null, { panel: closed.panel });
const clearedSync = await page.evaluate(() => globalThis.__storydeskMockSelection?.current ?? null);
check('round 03: clearing the selection clears the session selection context too', clearedSync === null, { current: clearedSync });

// 在表格中编辑: switches that scene's board to 表格, reveals it and selects the same Shot row
await page.locator('.shot-row[data-shot-no="2-2"]').click();
await page.waitForSelector('.shot-panel');
await page.locator('.shot-panel .btn:has-text("在表格中编辑")').click();
await page.waitForTimeout(700);
const editTable = await page.evaluate(() => {
  const board2 = document.querySelectorAll('.node[data-kind="board"]')[1];
  const sel = board2?.querySelector('tr[data-shot].is-selected');
  const c = document.querySelector('.canvas').getBoundingClientRect();
  const br = board2?.getBoundingClientRect();
  return {
    mode: board2?.querySelector('.seg-toggle .is-on')?.textContent?.trim(),
    selectedRow: sel ? sel.querySelector('.col-no')?.textContent?.trim() : null,
    boardVisible: !!br && br.left >= c.left - 1 && br.right <= c.right + 1 && br.top >= c.top - 1 && br.bottom <= c.bottom + 1,
    panelNo: document.querySelector('.shot-panel')?.dataset.shotPanelNo ?? null,
  };
});
await shot('round-02-edit-table-1600.png');
check('在表格中编辑: same scene switches to the full table, locates it and keeps 2-2 selected', editTable.mode === '表格' && editTable.selectedRow === '2-2' && editTable.boardVisible && editTable.panelNo === '2-2' && (await page.locator('.shot-panel').count()) === 1, editTable);
await page.click('.shot-panel-close');
await page.waitForTimeout(250);

// ---------------------------------------------------------------------------
// 8. round 04 preview: mock proposal card → 忽略 / 仅本次 / 写回分镜
// ---------------------------------------------------------------------------
await page.locator('.shot-row[data-shot-no="1-2"]').click();
await page.waitForSelector('.shot-panel[data-shot-panel-no="1-2"]');
await page.waitForTimeout(350);
const mockMetaBefore = (await page.locator('[data-shot-meta]').textContent()) ?? '';
await page.click('[data-mock-propose]');
await page.waitForSelector('.proposal-card[data-proposal-shot]', { timeout: 6000 });
const mockCard = await page.evaluate(() => {
  const el = document.querySelector('.proposal-card');
  const txt = (s) => el?.querySelector(s)?.textContent?.trim() ?? '';
  return {
    old: txt('[data-proposal-field="movement"] .proposal-old'),
    new: txt('[data-proposal-field="movement"] .proposal-new'),
    onceOn: el?.querySelector('[data-proposal-scope="once"]')?.classList.contains('is-on') ?? false,
    primary: txt('[data-proposal-accept]'),
    reviewText: el?.textContent ?? '',
  };
});
await shot('round-04-mock-proposal-1600.png');
check('round 04 mock: 模拟收到提案 shows 旧值 → 新值, default 仅本次 and the review inputs', mockCard.old === '跟拍' && mockCard.new === '缓慢推近' && mockCard.onceOn && mockCard.primary === '用作本次输入' && /本次将送出/.test(mockCard.reviewText) && /最终提示词/.test(mockCard.reviewText), mockCard);
await page.click('[data-proposal-dismiss]');
await page.waitForFunction(() => !document.querySelector('.proposal-card'));
const afterMockDismiss = await page.evaluate(() => ({ ...(globalThis.__storydeskMockProposals ?? {}) }));
const mockMetaAfterDismiss = (await page.locator('[data-shot-meta]').textContent()) ?? '';
check('round 04 mock: 忽略 clears the card without changing the shot', afterMockDismiss.dismissed === 1 && afterMockDismiss.pending === 0 && mockMetaAfterDismiss === mockMetaBefore, { ...afterMockDismiss, meta: mockMetaAfterDismiss });

await page.click('[data-mock-propose]');
await page.waitForSelector('.proposal-card[data-proposal-shot]', { timeout: 6000 });
await page.click('[data-proposal-accept]');
await page.waitForSelector('.proposal-card.is-draft', { timeout: 6000 });
const afterMockOnce = await page.evaluate(() => ({ ...(globalThis.__storydeskMockProposals ?? {}) }));
const mockMetaAfterOnce = (await page.locator('[data-shot-meta]').textContent()) ?? '';
check('round 04 mock: 仅本次 keeps a draft and leaves the original shot unchanged', afterMockOnce.acceptedOnce === 1 && afterMockOnce.drafts === 1 && mockMetaAfterOnce === mockMetaBefore, { ...afterMockOnce, meta: mockMetaAfterOnce });
await page.click('[data-draft-clear]');
await page.waitForFunction(() => !document.querySelector('.proposal-card.is-draft'));

await page.click('[data-mock-propose]');
await page.waitForSelector('.proposal-card[data-proposal-shot]', { timeout: 6000 });
await page.click('[data-proposal-scope="write"]');
await page.click('[data-proposal-accept]');
await page.waitForFunction(() => !document.querySelector('.proposal-card'), null, { timeout: 6000 });
await page.waitForFunction(() => (document.querySelector('[data-shot-meta]')?.textContent ?? '').includes('缓慢推近'), null, { timeout: 6000 });
const afterMockWrite = await page.evaluate(() => ({ ...(globalThis.__storydeskMockProposals ?? {}) }));
const mockMetaAfterWrite = (await page.locator('[data-shot-meta]').textContent()) ?? '';
check('round 04 mock: 写回分镜 updates the shot field in place', afterMockWrite.acceptedWrite === 1 && afterMockWrite.pending === 0 && /缓慢推近/.test(mockMetaAfterWrite), { ...afterMockWrite, meta: mockMetaAfterWrite });
await page.click('.shot-panel-close');
await page.waitForTimeout(250);

check('console is clean', errors.length === 0, { errors: errors.slice(0, 5) });

await browser.close();
server.close();
const failed = report.filter((r) => !r.ok);
console.log(JSON.stringify({ done: true, passed: report.length - failed.length, failed: failed.map((f) => f.step) }));
process.exit(failed.length ? 1 : 0);
