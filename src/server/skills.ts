// Skill execution plumbing: context dumps, per-skill prompts, knowledge files, and the strict
// parsing/validation of model output. The AI provider call itself lives in api.ts.
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { SKILL_KNOWLEDGE } from '../core/skills';
import type { SkillDef } from '../core/skills';
import { durationLabel, episodeTotals, orderedScenes, sceneNumber, shotsOf } from '../core/selectors';
import type { BlockTypeDef, Custom, Episode, Project, Scene, Shot } from '../core/types';
import { applyOps, remapUnknownIds } from '../core/ops';
import { OpError } from '../core/ops';

// ---------------------------------------------------------------------------
// Parsing the model's answer
// ---------------------------------------------------------------------------

/** First balanced JSON literal in a text ({…} or […]), tolerating fences and prose around it. */
export function extractJson(text: string): string | null {
  const candidates: string[] = [];
  const fence = /```(?:json)?\s*([\s\S]*?)```/g;
  let match: RegExpExecArray | null;
  while ((match = fence.exec(text))) candidates.push(match[1]);
  candidates.push(text);
  for (const candidate of candidates) {
    const found = scanBalanced(candidate);
    if (found !== null) return found;
  }
  return null;
}

function scanBalanced(text: string): string | null {
  const openBrace = text.indexOf('{');
  const openBracket = text.indexOf('[');
  const starts = [openBrace, openBracket].filter((i) => i >= 0).sort((a, b) => a - b);
  if (!starts.length) return null;
  const start = starts[0];
  const openCh = text[start];
  const closeCh = openCh === '{' ? '}' : ']';
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let i = start; i < text.length; i++) {
    const ch = text[i];
    if (inString) {
      if (escaped) escaped = false;
      else if (ch === '\\') escaped = true;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') inString = true;
    else if (ch === openCh) depth++;
    else if (ch === closeCh) {
      depth--;
      if (depth === 0) return text.slice(start, i + 1);
    }
  }
  return null;
}

export interface ParsedSkillOutput {
  summary: string;
  ops: unknown[];
}

/**
 * Accept `{ "summary": …, "ops": […] }`, a bare ops array, or a fenced equivalent.
 * Returns null when no usable JSON ops payload is found (report skills bypass this).
 */
export function parseSkillOutput(text: string): ParsedSkillOutput | null {
  const json = extractJson(text);
  if (!json) return null;
  let value: unknown;
  try {
    value = JSON.parse(json);
  } catch {
    return null;
  }
  if (Array.isArray(value)) return { summary: firstLine(text), ops: value };
  if (value && typeof value === 'object') {
    const raw = value as Record<string, unknown>;
    if (Array.isArray(raw.ops)) {
      const summary = typeof raw.summary === 'string' && raw.summary.trim() ? raw.summary.trim() : firstLine(text);
      return { summary, ops: raw.ops };
    }
  }
  return null;
}

function firstLine(text: string): string {
  const line = text
    .split('\n')
    .map((l) => l.replace(/^[#>\-*`\s]+/, '').trim())
    .find((l) => l && !l.startsWith('{') && !l.startsWith('['));
  return (line ?? '').slice(0, 80);
}

/** Dry-run the (id-remapped) ops against a clone; a failed batch never touches the real project. */
export function validateSkillOps(project: Project, ops: unknown[], custom: Custom): { ok: true } | { ok: false; error: string } {
  try {
    const prepared = remapUnknownIds(project, ops);
    applyOps(structuredClone(project), prepared, { blockTypes: custom.blockTypes, presets: custom.presets });
    return { ok: true };
  } catch (error) {
    const message = error instanceof OpError || error instanceof Error ? error.message : String(error);
    return { ok: false, error: message };
  }
}

// ---------------------------------------------------------------------------
// Targets
// ---------------------------------------------------------------------------

export interface SkillTarget {
  episodeId?: string;
  sceneId?: string;
}

export function resolveTarget(project: Project, target: SkillTarget): { episode?: Episode; scene?: Scene; error?: string } {
  let episode: Episode | undefined;
  if (target.sceneId) {
    const scene = project.scenes[target.sceneId];
    if (!scene) return { error: `找不到场景 ${target.sceneId}` };
    episode = project.episodes.find((e) => e.scenes.includes(scene.id));
    return { episode, scene };
  }
  const wanted = target.episodeId ?? project.episodes[0]?.id;
  episode = project.episodes.find((e) => e.id === wanted);
  if (!episode) return { error: `找不到集 ${target.episodeId ?? '(默认第一集)'}` };
  return { episode };
}

// ---------------------------------------------------------------------------
// Context dumps (compact, readable, with real ids)
// ---------------------------------------------------------------------------

function settingsLine(project: Project): string {
  const s = project.settings;
  return `画幅 ${s.aspect}；单镜上限 ${s.maxShotSeconds} 秒；语速 ${s.speechRate} 字/秒；句间停顿 ${s.padSeconds} 秒；目标时长 ${s.targetSeconds ? durationLabel(s.targetSeconds) : '未设'}`;
}

function bibleSection(project: Project): string {
  const lines: string[] = [];
  const chars = Object.values(project.characters);
  if (chars.length) {
    lines.push('【设定库 · 人物】');
    for (const c of chars) {
      const bits = [
        c.aliases.length ? `别名 ${c.aliases.join('/')}` : '',
        c.look ? `外形 ${c.look}` : '',
        c.wardrobe ? `服装道具 ${c.wardrobe}` : '',
        c.personality ? `性格 ${c.personality}` : '',
        c.voice ? `声音 ${c.voice}` : '',
        c.refs.length ? `参考图 ${c.refs.join(',')}` : '',
      ].filter(Boolean);
      lines.push(`- ${c.id} ${c.name}${bits.length ? `：${bits.join('；')}` : '（信息待补）'}`);
    }
  }
  const locs = Object.values(project.locations);
  if (locs.length) {
    lines.push('【设定库 · 地点】');
    for (const l of locs) {
      const bits = [l.look ? `外观 ${l.look}` : '', l.mood ? `氛围 ${l.mood}` : '', l.refs.length ? `参考图 ${l.refs.join(',')}` : ''].filter(Boolean);
      lines.push(`- ${l.id} ${l.name}${bits.length ? `：${bits.join('；')}` : ''}`);
    }
  }
  if (!lines.length) lines.push('【设定库】（空——人物和地点还没有入库）');
  return lines.join('\n');
}

function assetsSection(project: Project): string {
  const assets = Object.values(project.assets);
  if (!assets.length) return '【素材】（无）';
  const lines = assets.map((a) => {
    const dims = a.width && a.height ? ` ${a.width}x${a.height}` : '';
    const tags = a.tags.length ? ` 标签:${a.tags.join('/')}` : '';
    const text = a.text ? ` 内容:${a.text.slice(0, 120).replace(/\s+/g, ' ')}…` : '';
    return `- ${a.id} ${a.kind === 'image' ? '图片' : a.kind === 'video' ? '视频' : a.kind === 'audio' ? '音频' : '文本'}「${a.label || a.name}」${dims}${tags}${text}`;
  });
  return `【素材】\n${lines.join('\n')}`;
}

function shotLine(project: Project, shot: Shot, no: number): string {
  const bits = [`${shot.duration}s`, shot.size, shot.angle, shot.movement].filter(Boolean);
  const parts = [`- sh:${shot.id} 镜${no} ${bits.join('·')}`];
  if (shot.visual) parts.push(`画面 ${shot.visual}`);
  if (shot.dialogue) parts.push(`台词「${shot.dialogue}」`);
  if (shot.sfx) parts.push(`音效 ${shot.sfx}`);
  if (shot.music) parts.push(`音乐 ${shot.music}`);
  if (shot.transition) parts.push(`转场 ${shot.transition}`);
  if (shot.refs.length) parts.push(`参考 ${shot.refs.join(',')}`);
  if (shot.prompt) parts.push(`提示词 ${shot.prompt.slice(0, 100)}`);
  if (shot.status !== 'draft') parts.push(`状态 ${shot.status}`);
  return `${parts[0]}：${parts.slice(1).join('；')}`;
}

function blockLine(block: Scene['blocks'][number], blockTypes: BlockTypeDef[]): string {
  const def = blockTypes.find((t) => t.id === block.type);
  const label = def?.label ?? block.type;
  const who = block.speaker ? `@${block.speaker}` : block.speakerLabel ? `@${block.speakerLabel}` : '';
  const aside = block.aside ? `（${block.aside}）` : '';
  return `  [${block.id} ${label}${who}${aside}] ${block.text}`;
}

function sceneDump(project: Project, scene: Scene, blockTypes: BlockTypeDef[], opts: { withShots?: boolean; no?: number } = {}): string {
  const lines: string[] = [];
  const no = opts.no ?? sceneNumber(project, scene);
  const heading = [`第 ${no} 场`, scene.title ? `「${scene.title}」` : '', scene.setting, project.locations[scene.locationId ?? '']?.name || scene.locationText, scene.time].filter(Boolean).join(' · ');
  lines.push(`sc:${scene.id} ${heading}${scene.tag ? `（${scene.tag}）` : ''}`);
  if (scene.synopsis) lines.push(`简介：${scene.synopsis}`);
  if (scene.cast.length) lines.push(`出场：${scene.cast.join(',')}`);
  lines.push('积木块：');
  if (scene.blocks.length) for (const block of scene.blocks) lines.push(blockLine(block, blockTypes));
  else lines.push('  （空）');
  if (opts.withShots !== false && scene.shots.length) {
    lines.push('镜头：');
    shotsOf(project, scene).forEach((shot, i) => lines.push(shotLine(project, shot, i + 1)));
  }
  return lines.join('\n');
}

function episodeDump(project: Project, episode: Episode, blockTypes: BlockTypeDef[], opts: { withShots?: boolean; index?: number } = {}): string {
  const totals = episodeTotals(project, episode, blockTypes);
  const lines: string[] = [];
  const index = opts.index ?? project.episodes.indexOf(episode) + 1;
  lines.push(`【ep:${episode.id} 第 ${index} 集 ${episode.title}】`);
  if (episode.synopsis) lines.push(`本集简介：${episode.synopsis}`);
  if (episode.hook) lines.push(`结尾钩子：${episode.hook}`);
  lines.push(`体量：${totals.scenes} 场 / ${totals.shots} 镜 / 约 ${durationLabel(totals.seconds)}`);
  for (const scene of orderedScenes(project, episode)) {
    lines.push(sceneDump(project, scene, blockTypes, { withShots: opts.withShots, no: episode.scenes.indexOf(scene.id) + 1 }));
  }
  return lines.join('\n');
}

function projectHeader(project: Project): string {
  return `【项目】${project.title}${project.logline ? ` —— ${project.logline}` : ''}（体裁 ${project.format || '未设'} / 类型 ${project.genre || '未设'}）\n【制作参数】${settingsLine(project)}`;
}

/** The full readable context for one skill run; the scope decides what gets dumped. */
export function buildSkillContext(project: Project, custom: Custom, target: SkillTarget): { context: string; episode?: Episode; scene?: Scene } {
  const { episode, scene } = resolveTarget(project, target);
  const parts: string[] = [projectHeader(project), bibleSection(project), assetsSection(project)];
  if (scene) {
    parts.push(`【目标 · 一场戏】\n${sceneDump(project, scene, custom.blockTypes)}`);
    if (episode) {
      const neighbours = orderedScenes(project, episode);
      const idx = neighbours.indexOf(scene);
      if (idx > 0) parts.push(`【上一场结尾】\n${sceneDump(project, neighbours[idx - 1], custom.blockTypes, { withShots: false })}`);
    }
  } else if (episode) {
    parts.push(`【目标 · 一集】\n${episodeDump(project, episode, custom.blockTypes, { index: project.episodes.indexOf(episode) + 1 })}`);
  } else {
    // project scope
    parts.push(
      `【全部剧集】\n${project.episodes.map((e, i) => `${i + 1}. ep:${e.id} ${e.title}（${e.scenes.length} 场）${e.synopsis ? ` — ${e.synopsis}` : ''}`).join('\n')}`,
    );
    for (const [i, e] of project.episodes.entries()) {
      parts.push(episodeDump(project, e, custom.blockTypes, { withShots: true, index: i + 1 }));
    }
  }
  return { context: parts.join('\n\n'), episode, scene };
}

// ---------------------------------------------------------------------------
// Prompts
// ---------------------------------------------------------------------------

const OP_EXAMPLES = `可选操作（op）词汇表——字段照抄，值替换成你的内容：
{"op":"set_project","patch":{"title":"…","logline":"…","genre":"…","format":"…"}}
{"op":"set_settings","patch":{"targetSeconds":60,"maxShotSeconds":5,"aspect":"16:9"}}
{"op":"add_episode","afterId":"ep_x","episode":{"id":"ep_tmp01","title":"第 2 集","synopsis":"…","hook":"…"}}
{"op":"update_episode","id":"ep_x","patch":{"synopsis":"…","hook":"…"}}
{"op":"remove_episode","id":"ep_x"}
{"op":"add_scene","episodeId":"ep_x","afterSceneId":null,"scene":{"id":"sc_tmp01","title":"…","setting":"内","locationText":"…","time":"日","tag":"","synopsis":"…","cast":["c_x"],"blocks":[{"type":"action","text":"…"},{"type":"dialogue","text":"…","speaker":"c_x","aside":"低声"},{"type":"environment","text":"…"},{"type":"transition","text":"叠化"},{"type":"sound","text":"…"},{"type":"music","text":"…"},{"type":"super","text":"…"},{"type":"shot","text":"…"}]}}
{"op":"update_scene","id":"sc_x","patch":{"synopsis":"…","time":"夜","cast":["c_x"]}}
{"op":"move_scene","id":"sc_x","episodeId":"ep_y","afterSceneId":"sc_z"}
{"op":"remove_scene","id":"sc_x"}
{"op":"add_block","sceneId":"sc_x","afterBlockId":null,"block":{"type":"action","text":"…"}}
{"op":"update_block","id":"b_x","patch":{"text":"…"}}
{"op":"move_block","id":"b_x","toSceneId":"sc_y","afterBlockId":"b_z"}
{"op":"remove_block","id":"b_x"}
{"op":"add_shot","sceneId":"sc_x","afterShotId":null,"shot":{"id":"sh_tmp01","duration":5,"size":"特写","angle":"平拍","movement":"缓慢推近","visual":"…","dialogue":"…","sfx":"…","music":"…","transition":"硬切","prompt":"…","negative":"…","refs":["c_x","a_y"]}}
{"op":"update_shot","id":"sh_x","patch":{"duration":4,"visual":"…","prompt":"…","negative":"…","refs":["c_x"]}}
{"op":"move_shot","id":"sh_x","toSceneId":"sc_y","afterShotId":"sh_z"}
{"op":"remove_shot","id":"sh_x"}
{"op":"split_shot","id":"sh_x","atSeconds":2.5}
{"op":"upsert_character","character":{"id":"c_tmp01","name":"林晚","aliases":["晚晚"],"look":"26 岁女性，齐肩黑发…","wardrobe":"米色风衣","personality":"…","voice":"低沉沙哑","refs":["a_x"]}}
{"op":"remove_character","id":"c_x"}
{"op":"upsert_location","location":{"id":"l_tmp01","name":"南港码头","look":"…","mood":"…","refs":["a_x"]}}
{"op":"remove_location","id":"l_x"}
{"op":"update_asset","id":"a_x","patch":{"label":"…","tags":["…"]}}
{"op":"remove_asset","id":"a_x"}`;

const ID_RULES = `id 规则：引用已有实体时用上文给出的真实 id（sc_xxx / b_xxx / sh_xxx / c_xxx / l_xxx / ep_xxx / a_xxx）；新建实体可以发明 id，形如 sc_tmp01、sh_tmp02、c_tmp01，必须匹配 [a-z]{1,2}_[a-z0-9]{4,16}，同一批内保持一致。`;

const OPS_OUTPUT_RULES = `输出要求：只输出一个 JSON 对象，不要任何解释性文字、不要 markdown 代码围栏之外的内容：
{"summary":"一句话中文说明做了什么","ops":[ …操作… ]}
所有改动必须用上面的操作词汇表表达；不要输出 diff、不要输出完整剧本原文。`;

const REPORT_OUTPUT_RULES = `输出要求：直接输出 Markdown 报告正文（不要代码围栏包裹全文），用二级/三级标题分节，结论放最前面，每条建议都要指向具体的场景/镜头 id。`;

interface SkillPromptSpec {
  role: string;
  task: string;
  rules?: string;
}

const SKILL_PROMPTS: Record<string, SkillPromptSpec> = {
  normalize: {
    role: '你是剧本规范化师。用户会给你大纲、草稿或任何形态的文本，你要把它整理成规范的分场剧本积木块。',
    task: `要求：
- 按"一场戏 = 一个场景"分场：每场给 setting（内/外/内外）、locationText（地点）、time（日/夜/晨/黄昏/深夜）、synopsis（一句话）。
- 场内积木块类型只用：action（动作/画面，一行一个可拍摄动作）、dialogue（对白，带 speaker 或 speakerLabel）、environment（环境氛围）、transition（转场）、sound（音效）、music（音乐）、super（字卡）、shot（镜头指示）、lyric（歌词）。
- 指名道姓的角色若在设定库里，dialogue 的 speaker 用其 c_ id；不在库里的用 speakerLabel 填名字。
- 不遗漏原文本的信息；不要自己加戏。原文本就是 instruction。`,
    rules: OPS_OUTPUT_RULES,
  },
  architect: {
    role: '你是故事架构师，为 AI 视频短剧搭单集骨架。',
    task: `要求：
- 若 instruction 指名了框架（三幕式 / Save the Cat / 故事圈 / 短剧单集 / MV，见项目框架），按它的节拍和百分比分配场景数与节奏；没指名就用最适合本集体裁的框架。
- 每个节拍至少一场戏；每场给 synopsis（一句话）+ 2–4 个关键积木块（开场冲突块、关键对白块等）。
- 最后一场必须落在强钩子上（写进场景简介与集的 hook）。`,
    rules: OPS_OUTPUT_RULES,
  },
  short_drama: {
    role: '你是短剧策划，懂"黄金 3 秒、10 秒一个情绪锚点、结尾卡点"的竖屏短剧节奏。',
    task: `要求：
- 检查目标集的场景结构：开场 3 秒有没有冲突或悬念；每约 10 秒有没有情绪锚点（反转/冲突/爽点）；结尾是否卡在悬念最强的帧。
- 按需重写简介、补关键对白与动作块；必要时用 add_episode 拆出新集并给每集写 hook。
- 面向竖屏 9:16、单镜 5 秒以内的拍摄方式写画面。`,
    rules: OPS_OUTPUT_RULES,
  },
  scene_doctor: {
    role: '你是场景医生，专治节奏拖沓、目标不清、冲突疲软的场景。',
    task: `先诊断再开药：
- 诊断这场戏：这场戏想要什么、阻碍是什么、出场人物各有何目的、进出是否干净、节奏是否拖沓、台词是否在念信息。
- summary 字段里给出 3–5 条具体的诊断意见（指出块 id / 台词原文）。
- ops 里直接给出重写后的完整方案：调整块、补块、改简介，让这场戏目标明确、冲突升级、结尾有钩子。保持人物口吻一致。`,
    rules: OPS_OUTPUT_RULES,
  },
  breakdown: {
    role: '你是分镜师，把一场戏拆成可直接生成的视频镜头。',
    task: `要求：
- 按视觉节拍拆镜头：一个动作/一个信息 = 一个镜头，用 add_shot 添加；已有镜头不合理时用 update_shot / remove_shot / split_shot 修正。
- 每个镜头：visual 写"看得见的画面"（人物+动作+景别信息），不许写心理描写；dialogue 抄对应对白块文本（可截断）；duration 不超过单镜上限，台词按语速估算秒数（字数/语速+停顿），没有台词的画面默认 3–5 秒。
- size 用景别词（大远景/远景/全景/中景/中近景/近景/特写/大特写），angle 用平拍/俯拍/仰拍/过肩/主观等，movement 用固定/推/拉/摇/移/跟/手持/环绕等；转场默认硬切，情绪段落可用叠化。
- 出现设定库人物或素材画面的镜头，refs 填对应 c_/a_/l_ id（人脸一致性靠它）。
- 不改动剧本块；只产出镜头。`,
    rules: OPS_OUTPUT_RULES,
  },
  prompt_writer: {
    role: '你是 AI 视频提示词工程师，为每个镜头写视频生成提示词。',
    task: `要求：
- 给每个缺提示词的镜头（prompt 为空）用 update_shot 补全；已有但明显劣质的也可重写。
- prompt 要素：主体（外形特征来自设定库 look/wardrobe，逐字引用关键特征词）+ 动作 + 镜头语言（景别英文/运镜）+ 环境（地点、光线、氛围）+ 画幅与时长。中文书写，一句一号，逗号分隔短语，总长 ≤ 120 字。
- 有参考图（refs 非空）时按"图生视频"写法：强调保持人物长相、服装与参考一致，运动从静止开始。
- negative 用逗号分隔的负面标签，默认包含：文字， 水印， 字幕， 多余的手指， 肢体畸变， 人脸变形， 画面撕裂， 多人物重叠；按镜头内容增删。
- 不改画面内容本身，只写提示词。`,
    rules: OPS_OUTPUT_RULES,
  },
  bible: {
    role: '你是连续性监督，负责把剧本里出现的人物与地点收进设定库，保证跨镜一致。',
    task: `要求：
- 通读目标集的全部积木块与对白，找出所有有名有姓的人物和被反复使用的地点。
- 已在设定库的：用真实 c_/l_ id 补全缺失的 look/wardrobe/voice/mood 等字段（upsert 是合并，不会覆盖没写的字段）。
- 不在库的：用 upsert_character / upsert_location 新建，id 用 c_tmp01 / l_tmp01 式；look 必须写到"能画出来"的程度（年龄段、发型发色、五官特征、体型、标志性服装）。
- 对白用了 speakerLabel 且库里已有同名人物的，无需处理（系统会自动关联）。
- 顺带把 cast 补进出现的场景（update_scene patch.cast）。`,
    rules: OPS_OUTPUT_RULES,
  },
  budget: {
    role: '你是时长预算员，核对剧本体量与目标时长。',
    task: `根据上文给出的场次/镜头/时长数据输出预算报告：
- 一张表：每场戏的镜头数、估算秒数、占目标时长百分比。
- 合计对比目标时长（targetSeconds），超支或富余都给出具体调整建议（删/并哪些场，拆/缩哪些镜头，指出 id）。
- 提示单镜超上限的镜头和全片最长的三个镜头。`,
    rules: REPORT_OUTPUT_RULES,
  },
  mv_mapper: {
    role: '你是 MV / PV 分镜策划，把歌曲结构映射成画面节拍。',
    task: `要求：
- instruction 里会有歌词或段落结构（前奏/主歌/副歌/桥段/尾声…）。若没有，按项目框架里的 MV 结构处理目标集现有场景。
- 主歌每句歌词 1 个叙事镜头；副歌 2–4 秒快切、每 2 小节 1 镜；前奏与尾声给氛围镜头。
- 用 add_shot 落到目标集的场景里（必要时先 add_scene 建段落场景，如"主歌 A""副歌"字卡场）；歌词用 lyric 块，字卡用 super 块。
- 每个镜头写 visual + refs；duration 对应歌词时值。`,
    rules: OPS_OUTPUT_RULES,
  },
  audit: {
    role: '你是剧本体检医生，用 32 条标准给一集剧本做全面体检。',
    task: `逐项检查并输出报告，分五节：
1. 钩子与节奏（开场 3 秒、每 10 秒锚点、结尾卡点）
2. 人物（主角欲望是否明确、反派/阻碍是否具体、人物弧线、口癖与声线区分）
3. 场景（每场目标与冲突、进出是否干净、场景间因果、地点复用）
4. 台词（信息倾倒、念口号、无功能台词、括注滥用）
5. 可拍性（画面是否可视化、单镜是否超时长、对白时长是否现实、缺参考图的人物/地点）
每条给：结论（通过/警告/不通过）+ 证据（引用块 id 或台词）+ 一句修改建议。最后给"最要紧的 5 件事"清单。`,
    rules: REPORT_OUTPUT_RULES,
  },
  clip_review: {
    role: '你是成片质检员。用户会把已生成视频的问题描述或观感粘给你。',
    task: `根据 instruction 里的成片情况，对照目标场景的镜头表逐条定位：
- 每个问题对应到镜头 id（画面不符→visual 与 prompt 差异；时长不对→duration；人脸崩→缺 refs 或参考图）。
- 输出返工清单表：镜头 id / 问题 / 建议动作（改提示词、拆镜、补参考、重生成）。
- 没问题的镜头简单带过；最后统计需返工镜头数与预估重生成时间（按每 5 秒片段约 1 分钟估算）。`,
    rules: REPORT_OUTPUT_RULES,
  },
  pack: {
    role: '你是制片打包员，把整个项目整理成可执行的生成排期。',
    task: `输出打包报告，分五节：
1. 总览：集数、场数、镜头数、总秒数、按"每 5 秒片段 ≈ 1 分钟生成"折算的总生成分钟数。
2. 按人物分组：每个人物出现的镜头数、涉及场次、参考图是否齐全。
3. 按场景分组：每场的镜头数与生成顺序建议（同场景连着生成省切换成本）。
4. 缺口清单：缺参考图的人物/地点、缺提示词的镜头、超时长上限的镜头（列 id）。
5. 排期建议：先拍什么后拍什么（优先补齐参考图 → 人物出镜多的场景 → 大场面）。`,
    rules: REPORT_OUTPUT_RULES,
  },
};

const MAX_SYSTEM_CHARS = 25_000;

/** Load + concatenate the knowledge files for a skill, truncating from the end to stay in budget. */
export function skillKnowledge(pluginRoot: string, skillId: string): string {
  const files = SKILL_KNOWLEDGE[skillId] ?? [];
  const parts: string[] = [];
  let total = 0;
  for (const name of files) {
    const file = join(pluginRoot, 'skills', 'storydesk', 'references', name);
    if (!existsSync(file)) continue;
    try {
      const text = readFileSync(file, 'utf8').trim();
      const room = MAX_SYSTEM_CHARS / 2 - total;
      if (room <= 500) break;
      const clipped = text.length > room ? `${text.slice(0, room)}\n…（知识文件过长已截断）` : text;
      parts.push(`## 参考资料 · ${name}\n${clipped}`);
      total += clipped.length;
    } catch {
      // unreadable knowledge file is not fatal
    }
  }
  return parts.join('\n\n');
}

export function buildSkillPrompt(params: {
  skill: SkillDef;
  project: Project;
  custom: Custom;
  target: SkillTarget;
  instruction?: string;
  knowledge?: string;
}): { system: string; user: string } {
  const { skill, project, custom, target, instruction, knowledge } = params;
  const spec = SKILL_PROMPTS[skill.id] ?? { role: `你是短剧创作助手，执行「${skill.label}」。`, task: '', rules: skill.output === 'report' ? REPORT_OUTPUT_RULES : OPS_OUTPUT_RULES };
  const wantsOps = skill.output === 'ops' || skill.output === 'mixed';

  const systemParts: string[] = [spec.role, spec.task];
  if (wantsOps) {
    systemParts.push(ID_RULES, OP_EXAMPLES, OPS_OUTPUT_RULES);
    if (spec.rules && spec.rules !== OPS_OUTPUT_RULES) systemParts.push(spec.rules);
  } else {
    systemParts.push(REPORT_OUTPUT_RULES);
    if (spec.rules && spec.rules !== REPORT_OUTPUT_RULES) systemParts.push(spec.rules);
  }
  if (knowledge?.trim()) systemParts.push(knowledge.trim());
  let system = systemParts.join('\n\n');
  if (system.length > MAX_SYSTEM_CHARS) system = `${system.slice(0, MAX_SYSTEM_CHARS)}…（为控制长度已截断）`;

  const { context } = buildSkillContext(project, custom, target);
  const userParts = [context];
  if (instruction?.trim()) userParts.push(`【用户要求】\n${instruction.trim()}`);
  else if (skill.needsInstruction) userParts.push('【用户要求】（用户没有输入具体要求——按默认做法执行）');
  const user = userParts.join('\n\n');
  return { system, user };
}
