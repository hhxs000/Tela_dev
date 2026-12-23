import assert from 'node:assert/strict';
import { test } from 'node:test';
import { unzipSync } from 'fflate';
import { applyOps } from './ops';
import { createProject, DEFAULT_BLOCK_TYPES, DEFAULT_COLUMNS } from './defaults';
import { toStoryboardCsv } from './csv';
import { toScriptMarkdown, toScriptMarkdownWithIds, toStoryboardMarkdown } from './markdown';
import { toPipeline } from './pipeline';
import { toStoryboardXlsx, buildStoryboardXlsxParts } from './xlsx';
import type { Episode, Project } from './types';

const OPTS = { blockTypes: DEFAULT_BLOCK_TYPES };

/** A small but complete project: 2 scenes, dialogue, one storyboard with 3 shots. */
function sample(): { project: Project; episodes: Episode[] } {
  const base = createProject('雨夜出租车');
  const { project } = applyOps(
    base,
    [
      { op: 'remove_scene', id: base.episodes[0].scenes[0] }, // drop the auto-created starter scene
      { op: 'set_project', patch: { logline: '一个雨夜的司机收到了一段不属于他的录音。', genre: '悬疑', format: '短片' } },
      { op: 'update_episode', id: base.episodes[0].id, patch: { title: '第一集 · 深夜电台', synopsis: '开场', hook: '录音里传出他自己的声音' } },
      {
        op: 'add_scene',
        episodeId: base.episodes[0].id,
        scene: {
          id: 'sc_scene01',
          title: '车内',
          setting: '内',
          locationText: '出租车',
          time: '夜',
          synopsis: '司机在雨夜接单。',
          blocks: [
            { id: 'b_env1', type: 'environment', text: '雨点密集地砸在车顶，雨刮器来回摆动。' },
            { id: 'b_act1', type: 'action', text: '老周把车靠边，按下录音笔。' },
            { id: 'b_dlg1', type: 'dialogue', speakerLabel: '老周', aside: '低声', text: '这单不对劲。' },
            { id: 'b_snd1', type: 'sound', text: '雨声、远处闷雷' },
            { id: 'b_mus1', type: 'music', text: '低频弦乐渐起' },
            { id: 'b_sup1', type: 'super', text: '三小时前' },
            { id: 'b_trn1', type: 'transition', text: '叠化' },
            { id: 'b_not1', type: 'note', text: '这场戏不要拍到仪表盘' },
          ],
        },
      },
      {
        op: 'add_scene',
        episodeId: base.episodes[0].id,
        afterSceneId: null,
        scene: { id: 'sc_scene02', title: '回忆', setting: '外', locationText: '桥下', time: '夜', blocks: [{ id: 'b_act2', type: 'action', text: '空镜：桥洞积水倒影。' }] },
      },
      {
        op: 'add_shot',
        sceneId: 'sc_scene01',
        shot: { id: 'sh_shot01', duration: 5, size: '特写', angle: '平拍', movement: '固定', visual: '老周盯着手机屏幕，屏幕光照亮半张脸', dialogue: '这单不对劲。', sfx: '雨声', music: '弦乐', transition: '硬切', status: 'ready', prompt: '雨夜车内特写', negative: '', notes: '' },
      },
      {
        op: 'add_shot',
        sceneId: 'sc_scene01',
        afterShotId: 'sh_shot01',
        shot: { id: 'sh_shot02', duration: 3, size: '中景', angle: '过肩', movement: '缓慢推近', visual: '雨刮器扫过，老周发动汽车', transition: '叠化' },
      },
      {
        op: 'add_shot',
        sceneId: 'sc_scene02',
        shot: { id: 'sh_shot03', duration: 4, size: '远景', angle: '仰拍', movement: '横移', visual: '桥洞下的积水倒影碎裂' },
      },
    ],
    OPTS,
  );
  return { project, episodes: project.episodes };
}

test('toScriptMarkdown renders headings, dialogue, symbols and skips notes', () => {
  const { project, episodes } = sample();
  const md = toScriptMarkdown(project, episodes, DEFAULT_BLOCK_TYPES);
  assert.match(md, /# 雨夜出租车/);
  assert.match(md, /> 一个雨夜的司机/);
  assert.match(md, /## 第 1 集 第一集 · 深夜电台/);
  assert.match(md, /### 第 1 场 · 「回忆」 · 外 · 桥下 · 夜/); // sc_scene02 is first (afterSceneId: null)
  assert.match(md, /### 第 2 场 · 「车内」 · 内 · 出租车 · 夜/);
  assert.match(md, /△ 老周把车靠边，按下录音笔。/);
  assert.match(md, /\*\*老周\*\*（低声）：这单不对劲。/);
  assert.match(md, /🔊 雨声、远处闷雷/);
  assert.match(md, /♪ 低频弦乐渐起/);
  assert.match(md, /【字卡】三小时前/);
  assert.match(md, /—— 叠化 ——/);
  assert.ok(!md.includes('不要拍到仪表盘'), 'note blocks must not be exported');
  assert.ok(!md.includes('【备注】'), 'no custom-type fallback for built-in notes');
});

test('toScriptMarkdownWithIds carries scene and block id comments', () => {
  const { project, episodes } = sample();
  const md = toScriptMarkdownWithIds(project, episodes, DEFAULT_BLOCK_TYPES);
  assert.match(md, /<!--sc_scene01-->/);
  assert.match(md, /<!--b_dlg1-->/);
});

test('toStoryboardMarkdown groups by scene with subtotals and a total row', () => {
  const { project, episodes } = sample();
  const md = toStoryboardMarkdown(project, episodes[0]);
  assert.match(md, /# 分镜表 · 雨夜出租车（第一集 · 深夜电台）/);
  assert.match(md, /\| 镜号 \| 时长 \| 景别 \|/);
  assert.match(md, /\| 1 \| 5s \| 特写 \|/);
  assert.match(md, /\*\*小计\*\*：2 个镜头 · 8 秒/);
  assert.match(md, /\*\*总计\*\*：3 个镜头 · 12 秒/);
});

test('toStoryboardCsv emits a BOM, quoted cells and CRLF rows', () => {
  const { project, episodes } = sample();
  const csv = toStoryboardCsv(project, episodes);
  assert.ok(csv.startsWith('\uFEFF'), 'must start with UTF-8 BOM');
  const lines = csv.slice(1).split('\r\n').filter(Boolean);
  assert.equal(lines.length, 4, 'header + 3 shots');
  assert.match(lines[0], /"集","场","标题"/);
  assert.ok(lines[1].includes('"回忆"'), 'first data row is the first scene');
  assert.ok(csv.includes('"这单不对劲。"'), 'dialogue text is present');
  const parsed = lines[1].match(/"(?:[^"]|"")*"/g);
  assert.ok(parsed && parsed.length >= 20, 'every field is quoted');

  // quotes and newlines inside a cell survive as "" / CRLF
  project.shots['sh_shot01'].visual = '老周说："来吧"。\n第二行';
  const trickyCsv = toStoryboardCsv(project, episodes);
  assert.ok(trickyCsv.includes('"老周说：""来吧""。\r\n第二行"'), 'embedded quotes doubled, newline kept inside the cell');
});

test('toStoryboardXlsx is a valid zip with both sheets and a frozen header', () => {
  const { project, episodes } = sample();
  const bytes = toStoryboardXlsx(project, episodes, DEFAULT_COLUMNS);
  assert.ok(bytes.length > 200);
  // local file header sanity: PK\x03\x04 signature
  assert.equal(bytes[0], 0x50);
  assert.equal(bytes[1], 0x4b);
  const parts = buildStoryboardXlsxParts(project, episodes, DEFAULT_COLUMNS);
  const zip = unzipSync(bytes);
  assert.ok(zip['[Content_Types].xml']);
  assert.ok(zip['xl/workbook.xml']);
  const sheet1 = new TextDecoder().decode(zip['xl/worksheets/sheet1.xml']);
  assert.match(sheet1, /镜号/);
  assert.match(sheet1, /<pane ySplit="1"/);
  assert.match(sheet1, /t="inlineStr"/);
  const sheet2 = new TextDecoder().decode(zip['xl/worksheets/sheet2.xml']);
  assert.match(sheet2, /场次汇总|第 1 场|镜头数/);
  const workbook = new TextDecoder().decode(zip['xl/workbook.xml']);
  assert.match(workbook, /name="分镜表"/);
  assert.ok(Object.keys(parts).includes('xl/styles.xml'));
});

test('toPipeline flattens shots in order with resolved refs and prompt fallback', () => {
  const { project, episodes } = sample();
  const pipeline = toPipeline(project, episodes, DEFAULT_BLOCK_TYPES, (id) => `/abs/${id}.png`);
  assert.equal(pipeline.schema, 'storydesk/pipeline@1');
  assert.equal(pipeline.fps, 24);
  assert.equal(pipeline.title, '雨夜出租车');
  assert.equal(pipeline.aspect, '16:9');
  assert.equal(pipeline.maxShotSeconds, 5);
  assert.equal(pipeline.shots.length, 3);
  assert.equal(pipeline.shots[0].index, 1);
  assert.equal(pipeline.shots[0].sceneNo, 1, 'first shot belongs to the prepended scene');
  assert.equal(pipeline.shots[0].sizeEn, 'long shot', '远景');
  assert.equal(pipeline.shots[1].sceneNo, 2, '车内 is the second scene in story order');
  assert.equal(pipeline.shots[1].sizeEn, 'close-up', '特写');
  assert.equal(pipeline.shots[1].prompt, '雨夜车内特写');
  assert.equal(pipeline.shots[2].prompt, '', 'no template configured → empty prompt stays empty');
  assert.ok(Array.isArray(pipeline.shots[0].refs));
});
