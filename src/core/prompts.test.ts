import assert from 'node:assert/strict';
import { test } from 'node:test';
import { applyOps } from './ops';
import { createProject, DEFAULT_BLOCK_TYPES, DEFAULT_PROMPT_TEMPLATES } from './defaults';
import { DEFAULT_NEGATIVE, composeShotPrompt, promptContext, shortVisual, sizeEnOf, templateFor } from './prompts';
import type { Project, Shot } from './types';

function setup(): { project: Project; shot: Shot } {
  const base = createProject('提示词测试');
  const { project } = applyOps(
    base,
    [
      { op: 'upsert_character', character: { id: 'c_hero', name: '林晚', aliases: ['晚晚'], look: '26 岁女性，齐肩黑发，左眉一颗小痣', wardrobe: '米色风衣', voice: '低沉沙哑' } },
      { op: 'upsert_location', location: { id: 'l_dock', name: '南港码头', look: '生锈的集装箱和吊塔', mood: '潮湿、空旷' } },
      {
        op: 'add_scene',
        episodeId: base.episodes[0].id,
        scene: {
          id: 'sc_dock01',
          setting: '外',
          locationId: 'l_dock',
          time: '黄昏',
          blocks: [{ id: 'b_dlg0001', type: 'dialogue', speaker: 'c_hero', text: '这条船不会来了。' }],
        },
      },
      {
        op: 'add_shot',
        sceneId: 'sc_dock01',
        shot: {
          id: 'sh_dock01',
          duration: 5,
          size: '特写',
          angle: '仰拍',
          movement: '缓慢推近',
          visual: '林晚背对镜头望向空荡的泊位，风衣下摆被风吹起。',
          dialogue: '这条船不会来了。',
          sfx: '海浪声',
          music: '大提琴',
          transition: '叠化',
          refs: ['c_hero', 'l_dock'],
          notes: '保持剪影感',
        },
      },
    ],
    { blockTypes: DEFAULT_BLOCK_TYPES },
  );
  return { project, shot: project.shots['sh_dock01'] };
}

test('DEFAULT_NEGATIVE lists the usual failure modes', () => {
  assert.ok(DEFAULT_NEGATIVE.includes('人脸变形'));
  assert.ok(DEFAULT_NEGATIVE.includes('水印'));
});

test('sizeEnOf maps the default vocabulary and passes unknowns through', () => {
  assert.equal(sizeEnOf('特写'), 'close-up');
  assert.equal(sizeEnOf('大远景'), 'extreme long shot');
  assert.equal(sizeEnOf('肩部以上'), '肩部以上');
});

test('shortVisual takes the first sentence and clips length', () => {
  assert.equal(shortVisual('林晚转身。雨停了。'), '林晚转身');
  assert.ok(shortVisual('a'.repeat(80)).length <= 42);
});

test('promptContext fills every documented placeholder', () => {
  const { project, shot } = setup();
  const ctx = promptContext(project, shot, DEFAULT_BLOCK_TYPES);
  assert.equal(ctx.size, '特写');
  assert.equal(ctx.sizeEn, 'close-up');
  assert.equal(ctx.angle, '仰拍');
  assert.equal(ctx.movement, '缓慢推近');
  assert.match(ctx.visual, /林晚背对镜头/);
  assert.match(ctx.visualShort, /林晚背对镜头望向空荡的泊位/);
  assert.equal(ctx.dialogue, '这条船不会来了。');
  assert.equal(ctx.aspect, '16:9');
  assert.equal(ctx.duration, '5 秒');
  assert.match(ctx.looks, /林晚（26 岁女性，齐肩黑发，左眉一颗小痣，米色风衣）/);
  assert.equal(ctx.cast, '林晚');
  assert.equal(ctx.location, '南港码头');
  assert.match(ctx.audio, /台词「这条船不会来了。」/);
  assert.match(ctx.audio, /音效：海浪声/);
  assert.match(ctx.audio, /音乐：大提琴/);
  assert.equal(ctx.refs, '林晚、南港码头');
  assert.equal(ctx.notes, '保持剪影感');
});

test('composeShotPrompt replaces placeholders and drops unknown ones', () => {
  const { project, shot } = setup();
  const template = '{{movement}}，{{sizeEn}}，{{angle}}。{{looks}}。{{visual}} 场景：{{location}}。{{audio}}画幅 {{aspect}}，时长 {{duration}}。{{noSuchField}}';
  const prompt = composeShotPrompt(project, shot, template, DEFAULT_BLOCK_TYPES);
  assert.ok(prompt.includes('缓慢推近'));
  assert.ok(prompt.includes('close-up'));
  assert.ok(prompt.includes('林晚（26 岁女性'));
  assert.ok(prompt.includes('南港码头'));
  assert.ok(prompt.includes('画幅 16:9'));
  assert.ok(prompt.includes('时长 5 秒'));
  assert.ok(!prompt.includes('{{'), `leftover braces: ${prompt}`);
});

test('composeShotPrompt falls back to the linked dialogue block and the default negative', () => {
  const { project, shot } = setup();
  const bare: Shot = { ...structuredClone(shot), dialogue: '', negative: '', sfx: '', music: '', dialogueBlockId: 'b_dlg0001' };
  const ctx = promptContext(project, bare, DEFAULT_BLOCK_TYPES);
  assert.equal(ctx.dialogue, '这条船不会来了。', 'dialogue pulled from dialogueBlockId');
  assert.equal(ctx.negative, DEFAULT_NEGATIVE);
  assert.equal(ctx.audio, `台词「这条船不会来了。」。`);
});

test('templateFor picks i2v when the shot references an image asset, else t2v', () => {
  const { project, shot } = setup();
  const custom = { promptTemplates: DEFAULT_PROMPT_TEMPLATES };
  assert.equal(templateFor(project, shot, custom), DEFAULT_PROMPT_TEMPLATES.t2v, 'character/location refs are not image assets');

  // a real image asset in the shot's refs flips the template to i2v
  project.assets['a_img0001'] = { id: 'a_img0001', file: 'assets/a1-rain.png', name: 'rain.png', kind: 'image', label: '雨夜参考', tags: [], bytes: 100 };
  const withImage: Shot = { ...structuredClone(shot), refs: ['a_img0001'] };
  assert.equal(templateFor(project, withImage, custom), DEFAULT_PROMPT_TEMPLATES.i2v);

  const withFirstFrame: Shot = { ...structuredClone(shot), refs: [] };
  withFirstFrame.firstFrame = 'a_img0001';
  assert.equal(templateFor(project, withFirstFrame, custom), DEFAULT_PROMPT_TEMPLATES.i2v);
});

test('an empty field leaves no punctuation garbage in the prompt', () => {
  const { project, shot } = setup();
  // {{angle}} empty used to yield 固定，medium shot。，陈默…
  const bare: Shot = { ...structuredClone(shot), angle: '', notes: '', negative: '  ' };
  const prompt = composeShotPrompt(project, bare, DEFAULT_PROMPT_TEMPLATES.t2v, DEFAULT_BLOCK_TYPES);
  assert.ok(!prompt.includes('。，'), `no 。， pair: ${prompt}`);
  assert.ok(!prompt.includes('，。'), `no ，。 pair: ${prompt}`);
  assert.ok(!prompt.includes('，，'), `no doubled comma: ${prompt}`);
  assert.ok(!/^[，。、；：]/.test(prompt), `no leading separator: ${prompt}`);
  assert.ok(!/[，、；：]$/.test(prompt), `no trailing separator: ${prompt}`);
  assert.match(prompt, /缓慢推近，close-up。林晚/);
});

test('an almost-empty shot collapses to a clean short prompt', () => {
  const { project } = setup();
  const empty: Shot = {
    ...structuredClone(project.shots[Object.keys(project.shots)[0]]),
    size: '',
    angle: '',
    movement: '固定',
    visual: '',
    dialogue: '',
    sfx: '',
    music: '',
    transition: '',
    notes: '',
    refs: [],
    dialogueBlockId: undefined,
  };
  const t2v = composeShotPrompt(project, empty, DEFAULT_PROMPT_TEMPLATES.t2v, DEFAULT_BLOCK_TYPES);
  assert.ok(!/[，。、；：]{2,}/.test(t2v), `no punctuation run in t2v: ${t2v}`);
  assert.ok(!/[，、；：]$/.test(t2v), `t2v ends clean: ${t2v}`);
  const i2v = composeShotPrompt(project, empty, DEFAULT_PROMPT_TEMPLATES.i2v, DEFAULT_BLOCK_TYPES);
  assert.ok(!i2v.includes('运动：镜头'), `no empty-label chain in i2v: ${i2v}`);
  assert.ok(!/[，、；：]$/.test(i2v), `i2v ends clean: ${i2v}`);
});
