// MCP transport: the panel resource + the model-visible tools, all thin wrappers over api.ts.
// stdout carries JSON-RPC only — everything human-readable goes to stderr.
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { OpError } from '../core/ops';
import { SKILLS } from '../core/skills';
import type { Episode, Project, Scene } from '../core/types';
import { castOf, durationLabel, locationName } from '../core/selectors';
import { previzTaskStatusLabel } from './previzTasks';
import { ApiError, StoryDeskApp } from './api';
import type { SelectedShotAssetSummary, SelectionSnapshot } from './api';
import { clipProposalText } from '../core/proposals';
import type { ProposalView } from '../core/proposals';
import { toScriptMarkdownWithIds } from '../core/markdown';
import { readPanel, VERSION } from './env';
import { errorEnvelope } from './web';

const PANEL_URI = 'ui://storydesk/panel.html';

const UI_META = { ui: { resourceUri: PANEL_URI, surface: 'storydesk', visibility: ['model'] } };
const APP_ONLY_META = { ui: { resourceUri: PANEL_URI, surface: 'storydesk', visibility: ['app'] } };

type ToolResult = CallToolResult;

function done(structured: Record<string, unknown>, text: string): ToolResult {
  return { content: [{ type: 'text', text }], structuredContent: structured };
}

function toolError(error: unknown): ToolResult {
  if (error instanceof ApiError) {
    const structured: Record<string, unknown> = { ok: false, error: { code: error.code, message: error.message, ...(error.detail ? { detail: error.detail } : {}) } };
    return { content: [{ type: 'text', text: `${error.message}${error.detail ? `\n\n模型原始输出：\n${error.detail.slice(0, 1200)}` : ''}` }], structuredContent: structured, isError: true };
  }
  if (error instanceof OpError) {
    return { content: [{ type: 'text', text: error.message }], structuredContent: { ok: false, error: { code: 'ops', message: error.message } }, isError: true };
  }
  const message = error instanceof Error ? error.message : String(error);
  return { content: [{ type: 'text', text: `出错了：${message}` }], structuredContent: { ok: false, error: { code: 'internal', message } }, isError: true };
}

function requireProject(app: StoryDeskApp): Project {
  // another session may have written since we last touched the file: always read the newest copy
  app.store.refreshIfStale();
  const project = app.store.activeProject;
  if (!project) throw new ApiError('no-project', '请先打开一个项目（open_board）；还没有工程时，请让用户在面板里点「新建工程」');
  return project;
}

function episodeAt(app: StoryDeskApp, index: unknown): Episode | undefined {
  if (index === undefined || index === null) return undefined;
  const project = requireProject(app);
  const episode = project.episodes[Number(index) - 1];
  if (!episode) throw new ApiError('params', `第 ${index} 集不存在（当前共 ${project.episodes.length} 集）`);
  return episode;
}

function sceneAt(app: StoryDeskApp, episode: Episode | undefined, sceneNo: unknown): Scene | undefined {
  if (sceneNo === undefined || sceneNo === null) return undefined;
  const project = requireProject(app);
  const ep = episode ?? project.episodes[0];
  if (!ep) throw new ApiError('params', '项目里没有任何集');
  const scene = project.scenes[ep.scenes[Number(sceneNo) - 1]];
  if (!scene) throw new ApiError('params', `「${ep.title}」第 ${sceneNo} 场不存在（当前共 ${ep.scenes.length} 场）`);
  return scene;
}

function selectedShotText(s: SelectionSnapshot): string {
  if (s.selected && s.project && s.episode && s.scene && s.shot) {
    const frameText = (f: SelectedShotAssetSummary | null) => {
      if (!f) return '没有';
      return `${f.label ?? '未命名'}${f.available === false ? '（素材文件缺失）' : ''}`;
    };
    const shot = s.shot;
    const rev = s.changedSinceSelected ? `；选中时是第 ${s.selection?.selectedRevision} 版，之后工程有改动` : '';
    return [
      `当前选中的是《${s.project.title}》第 ${s.episode.index} 集「${s.episode.title}」第 ${s.scene.no} 场${s.scene.title ? `「${s.scene.title}」` : ''}的镜头 ${shot.displayNo}（shotId: ${shot.id}；第 ${s.project.revision} 版${rev}）。`,
      `首帧：${frameText(shot.firstFrame)}；尾帧：${frameText(shot.lastFrame)}；状态：${shot.statusLabel}；时长 ${shot.duration} 秒；景别 ${shot.size || '—'}；运镜 ${shot.movement || '—'}；机位 ${shot.angle || '—'}。`,
      `画面：${shot.visual || '（空）'}`,
      `台词：${shot.dialogue || '（空）'}`,
      `已选版本摘要：${s.selectedVersion?.note ?? '以镜头字段为准'}（状态 ${s.selectedVersion?.statusLabel ?? shot.statusLabel}，首帧 ${frameText(shot.firstFrame)}，可用选版 0 个）`,
      ...(s.pendingProposal ? [`面板里有一份待用户核对的提案（${s.pendingProposal.id}）：${s.pendingProposal.summary}。请等用户在面板里点「仅本次 / 写回分镜 / 忽略」，不要重复提案，也不要直接改。`] : []),
      ...(s.acceptedDraft ? [`用户已接受一份「仅本次」提案：${s.acceptedDraft.summary}（原分镜没有改动）。`] : []),
      `（只读读取；没有修改剧本或工程。镜号会随重排变化，后续操作请用 shotId ${shot.id}。）`,
    ].join('\n');
  }
  if (s.ambiguous && s.candidates?.length) {
    return `${s.message}\n候选：${s.candidates.map((c) => `${c.displayNo}（${c.sceneTitle || '未命名场'}，视图 ${c.viewId}，shotId ${c.shotId}）`).join('；')}`;
  }
  return s.message;
}

function proposalText(view: ProposalView): string {
  const frame = view.firstFrame ? `${view.firstFrame.label ?? view.firstFrame.name ?? '未命名'}${view.firstFrame.available === false ? '（素材文件缺失）' : ''}` : '没有';
  const lines = [
    '已生成镜头修改提案（等用户在分镜台面板核对；默认「仅本次」，不会自动改分镜，也没有启动生成）：',
    `镜头 ${view.displayNo}（shotId: ${view.shotId}；基于第 ${view.baseRevision} 版）`,
    `说明：${view.summary}`,
    ...view.changes.map((c) => `· ${c.label}：${clipProposalText(c.oldText, 80)} → ${clipProposalText(c.newText, 120)}`),
    `本次将送出：首帧 ${frame}；时长 ${view.preview.duration} 秒；画幅 ${view.preview.aspect}${view.preview.durationOverLimit ? `（超过单镜上限 ${view.preview.maxShotSeconds} 秒）` : ''}`,
    `最终提示词（${view.preview.promptSource === 'manual' ? '手写提示词' : '按模板组合'}）：${clipProposalText(view.preview.finalPrompt, 200) || '（空）'}`,
    '请告诉用户：提案已显示在右侧「当前镜头」面板；用户可以点「用作本次输入」（默认「仅本次」，不改原分镜）、切到「写回分镜」再确认，或点「忽略」。在用户自己点之前，不要用 edit_storyboard 直接改这一镜；也不要调用 run_skill。',
  ];
  return lines.join('\n');
}

/** Register the panel resource and every tool on a fresh McpServer; then connect stdio. */
export async function startMcp(app: StoryDeskApp): Promise<void> {
  const server = new McpServer({ name: 'storydesk', version: VERSION }, {
    capabilities: { resources: {}, tools: { listChanged: false } },
    instructions: 'StoryDesk 剧本分镜台：用 open_board 打开分镜工作台（不能新建工程），用 read_script / edit_script 读写剧本，用户问「我选的哪镜」「这一镜」等当前选中镜头时先用只读工具 get_selected_shot（不要从剧本猜，也不要把它当修改工具）。用户要求修改这一镜（如「改成慢推，再出一版」）时，默认由原生对话直接推理：先 get_selected_shot，再调用 propose_shot_change 生成结构化提案（不需要自配 API Key，不改工程，不启动生成，不同时用 edit_storyboard 直接改）；由用户在面板里选「仅本次 / 写回分镜 / 忽略」。run_skill 属于「使用自配 API」，只在用户明确选择时使用，原生提案不要回退到它。大改动前先 snapshot。预演台（白模预演）：收到处理预演任务的指令时先用 previz_requests 读取任务与镜头描述，用 Blender 渲染到工程内 previz/<sceneId>/，完成后调用 import_previz 写回（逐镜）；进度 / 失败用 update_previz_request 报告。',
  });

  server.registerResource(
    'panel',
    PANEL_URI,
    { description: '剧本分镜台面板（自包含 HTML）', mimeType: 'text/html;profile=mcp-app', title: '剧本分镜台' },
    async (uri) => ({
      contents: [{ uri: uri.href, mimeType: 'text/html;profile=mcp-app', text: readPanel(app.paths.pluginRoot) }],
    }),
  );

  const commitTool = (name: string, description: string) =>
    server.registerTool(name, {
      description,
      inputSchema: { ops: z.array(z.record(z.string(), z.unknown())).describe('操作列表（op 对象数组），词汇表见 storydesk 技能 SKILL.md 的「操作（op）词汇表」一节') },
      _meta: UI_META,
    }, async ({ ops }) => {
      try {
        const saved = app.store.commit(ops, { remap: true });
        const renamed = Object.entries(saved.ids ?? {});
        const split = Object.entries(saved.splits ?? {});
        return done(
          {
            ok: true,
            changes: saved.changes,
            revision: saved.project.revision,
            path: saved.path,
            ...(saved.warnings.length ? { warnings: saved.warnings } : {}),
            ...(renamed.length || split.length ? { ids: { ...saved.ids, ...saved.splits } } : {}),
          },
          `已应用 ${saved.changes.length} 个操作：${saved.changes.slice(0, 4).join('；')}${saved.changes.length > 4 ? '…' : ''}（第 ${saved.project.revision} 版，分镜台面板已自动刷新）` +
            (renamed.length ? `。你起的 id 已规范化：${renamed.slice(0, 8).map(([invented, real]) => `${invented} → ${real}`).join('，')}${renamed.length > 8 ? '…' : ''}（两种写法之后都能用）` : '') +
            (split.length ? `。后半段镜头 id：${split.slice(0, 8).map(([, second]) => second).join('、')}（ids 映射里也有）` : '') +
            (saved.warnings.length ? `。${saved.warnings.join('；')}` : ''),
        );
      } catch (error) {
        return toolError(error);
      }
    });

  server.registerTool('open_board', {
    description: '打开剧本分镜台画板并返回项目总览；只能打开已存在的工程，不能新建。',
    inputSchema: {
      path: z.string().optional().describe('project.json 或其文件夹的路径；缺省时沿用当前打开的工程'),
      episodeIndex: z.number().int().min(1).optional().describe('要聚焦的集（1 起）'),
    },
    _meta: { ...UI_META, 'openai/ui': { preferredDisplayMode: 'fullscreen' } },
  }, async ({ path, episodeIndex }) => {
    try {
      if (path) app.store.open(path);
      else if (!app.store.activePath) {
        const last = app.config.lastProject;
        if (last) app.store.open(last);
      }
      const project = requireProject(app);
      const overview = app.overview();
      return done(
        { ok: true, path: app.store.activePath, revision: project.revision, overview, episodeIndex: episodeIndex ?? 1 },
        `已打开《${project.title}》：${overview.episodes.length} 集 / ${overview.totals.scenes} 场 / ${overview.totals.shots} 镜，约 ${durationLabel(overview.totals.seconds)}。分镜台面板已打开。`,
      );
    } catch (error) {
      return toolError(error);
    }
  });

  server.registerTool('get_overview', {
    description: '获取当前工程总览：集/场/镜头、人物、地点、素材与缺失项清单。',
    inputSchema: {},
    _meta: UI_META,
  }, async () => {
    try {
      const overview = app.overview();
      const missing = overview.missing;
      const problems = [
        ...missing.scenesWithoutLocation.slice(0, 3),
        ...missing.charactersWithoutRefs.slice(0, 3),
        ...missing.unknownSpeakers.slice(0, 3),
      ];
      const previzLine = overview.episodes
        .flatMap((ep) => ep.scenes.filter((s) => s.shots.length > 0).map((s) => `第 ${s.no} 场 预演 ${s.previz.done}/${s.previz.total}${s.previz.stale ? `（${s.previz.stale} 镜已过期）` : ''}`))
        .join('，');
      return done(
        { ok: true, overview, path: app.store.activePath },
        `《${overview.title}》：${overview.episodes.length} 集 / ${overview.totals.scenes} 场 / ${overview.totals.shots} 镜，约 ${durationLabel(overview.totals.seconds)}；人物 ${overview.characters.length}，地点 ${overview.locations.length}，素材 ${overview.assets.length}。${problems.length ? `待补：${problems.join('、')}` : '没有明显缺口。'}${previzLine ? `预演覆盖：${previzLine}。` : ''}`,
      );
    } catch (error) {
      return toolError(error);
    }
  });

  server.registerTool('get_selected_shot', {
    description:
      '只读读取用户在剧本分镜台画布上当前选中的那一个镜头（「这一镜」）：返回工程、集、场、镜头 ID、显示镜号（如 1-2）、当前工程修订号、必要字段、首帧/尾帧摘要和已选版本摘要。用户问「我选的哪镜」「这一镜有首帧吗」等指代画布当前选择的问题时，先调用本工具；不要从剧本、最近改动或镜号猜测，也不要把「能读剧本」当成「能读到选中镜头」。本工具不修改剧本和工程。返回 selected:false 时请提醒用户先在分镜卡里点选一镜；ambiguous:true 时请让用户明确要哪一个。',
    inputSchema: {
      viewId: z.string().optional().describe('仅当上次返回 ambiguous:true 且用户已明确指定某个视图时才传；平时不要传，默认读取唯一的选中镜头'),
    },
    _meta: UI_META,
  }, async ({ viewId }) => {
    try {
      const snapshot = app.selectionSnapshot(viewId ? { viewId } : {});
      return done(snapshot as unknown as Record<string, unknown>, selectedShotText(snapshot));
    } catch (error) {
      return toolError(error);
    }
  });

  server.registerTool('propose_shot_change', {
    description:
      '【默认方式，不需要自配 API Key】针对当前选中的镜头（这一镜）或指定 shotId 生成一份结构化镜头修改提案，显示在分镜台面板里等用户核对：逐项列出字段旧值 → 新值，以及本次将送出的首帧、时长、画幅和最终提示词。只写入会话内存里的提案，不修改工程或 project.json、不写回分镜、不启动生成或 GPU，也不会调用 run_skill 或外部 API。用户说「改成慢推，再出一版」「把这一镜时长改 3 秒」「换首帧」等修改要求时：先 get_selected_shot 读取最新内容和 revision，再调用本工具并传 baseRevision；不要同时用 edit_storyboard 直接改同一镜（用户点「写回分镜」时面板会写，默认是「仅本次」不改原稿）。一次只针对一个镜头，多个字段放在同一个 changes 里；只传确实要改的字段。',
    inputSchema: {
      shotId: z.string().optional().describe('目标镜头 id；缺省用当前选中镜头。建议传 get_selected_shot 返回的 shot.id'),
      viewId: z.string().optional().describe('仅当 get_selected_shot 返回 ambiguous:true 且用户已明确指定某个视图时传；平时不要传'),
      baseRevision: z.number().int().optional().describe('提案基于的工程版本号：传 get_selected_shot 返回的 revision。若你读取后工程或这一镜已被改动，本工具会拒绝并要求重新读取'),
      changes: z
        .record(z.string(), z.union([z.string(), z.number(), z.array(z.string())]))
        .describe(
          '要修改的镜头字段 → 新值（只写要改的字段）。允许字段：movement（运镜）、size（景别）、angle（角度）、duration（时长，秒）、visual（画面）、dialogue（台词）、sfx（音效）、music（音乐）、transition（转场）、prompt（最终提示词，填了就直接作为本次最终提示词）、negative（负面提示词）、notes（备注）、firstFrame（首帧图片素材 id，空字符串=清除）、lastFrame（尾帧图片素材 id，空字符串=清除）、refs（参考 id 数组：人物/地点/素材）',
        ),
      summary: z.string().optional().describe('一句人话说明这份提案改了什么（面板会显示在提案标题下）'),
    },
    _meta: UI_META,
  }, async ({ shotId, viewId, baseRevision, changes, summary }) => {
    try {
      const result = app.proposeShotChange({ shotId, viewId, baseRevision, changes, summary });
      return done(result, proposalText(result.proposal as ProposalView));
    } catch (error) {
      return toolError(error);
    }
  });

  server.registerTool('read_script', {
    description: '读取剧本（可读 Markdown，块与场景带 id 注释，便于后续编辑定位）。',
    inputSchema: {
      episodeIndex: z.number().int().min(1).optional().describe('只读这一集（1 起）；缺省读全部'),
      sceneNo: z.number().int().min(1).optional().describe('只读该集的第几场；需配合 episodeIndex'),
    },
    _meta: UI_META,
  }, async ({ episodeIndex, sceneNo }) => {
    try {
      const project = requireProject(app);
      const episode = episodeAt(app, episodeIndex);
      const scene = sceneAt(app, episode, sceneNo);
      const episodes = scene && episode
        ? [{ ...episode, scenes: [scene.id] }]
        : episode
          ? [episode]
          : project.episodes;
      const markdown = toScriptMarkdownWithIds(project, episodes as Episode[], app.custom.blockTypes);
      return done(
        { ok: true, markdown, path: app.store.activePath },
        markdown.length > 1500 ? `${markdown.slice(0, 1500)}…（完整内容在 structuredContent.markdown）` : markdown,
      );
    } catch (error) {
      return toolError(error);
    }
  });

  commitTool('edit_script', '对剧本执行一组操作（积木块/场景/集的增删改移），操作会被校验并立即保存。');
  commitTool(
    'edit_storyboard',
    '对分镜执行一组操作（镜头增删改移、拆分、改状态），操作会被校验并立即保存。注意：用户要求修改当前这一镜（如「改成慢推，再出一版」）默认先用 propose_shot_change 生成提案让用户在面板确认，不要直接用本工具改；只有用户明确要求直接改写或已确认写回时才用本工具。',
  );
  commitTool('edit_bible', '维护设定库（人物/地点增改删），操作会被校验并立即保存。');

  server.registerTool('import_assets', {
    description: '把本机文件（图片/视频/音频/文本）导入当前工程的素材库。',
    inputSchema: { paths: z.array(z.string().min(1)).min(1).describe('文件的绝对路径（或相对工作区）') },
    _meta: UI_META,
  }, async ({ paths }) => {
    try {
      const result = (await app.handle('assets.importPaths', { paths })) as { ok: true; assets: unknown[]; errors: { path: string; message: string }[] };
      const lines = [`已导入 ${result.assets.length} 个素材。`];
      if (result.errors.length) lines.push(`失败 ${result.errors.length} 个：${result.errors.map((e) => `${e.path}（${e.message}）`).join('、')}`);
      return done(result as unknown as Record<string, unknown>, lines.join(' '));
    } catch (error) {
      return toolError(error);
    }
  });

  server.registerTool('previz_requests', {
    description:
      '读取当前工程里的白模预演任务（预演台卡片点「生成/重新生成」后创建；排队中 / 处理中 / 已完成）。收到「处理 StoryDesk 预演任务」的指令、或想知道有没有待处理预演时先调用本工具。只读，不改工程。任务里带场次、每镜的镜号 / 时长 / 景别 / 角度 / 运镜 / 画面描述（以及首尾帧、参考素材）——按这些描述为整场搭一套共享白模空间，再逐镜生成机位运动与人物调度，渲染首尾帧 PNG 和预演视频 MP4。文件写到工程内 previz/<sceneId>/，每完成一镜（或一镜）就写一份 storydesk.previz@1 清单并调用 import_previz 写回。',
    inputSchema: { includeFinished: z.boolean().optional().describe('是否也列出已完成 / 失败 / 已取消的任务（默认只列排队中和处理中的）') },
    _meta: UI_META,
  }, async ({ includeFinished }) => {
    try {
      const { project, path, tasks } = app.previzRequests();
      const list = includeFinished ? tasks : tasks.filter((t) => t.status === 'pending' || t.status === 'active');
      const refName = (id: string): string => project.assets[id]?.label || project.assets[id]?.name || project.characters[id]?.name || project.locations[id]?.name || id;
      const view = list.map((t) => {
        const scene = project.scenes[t.sceneId];
        const ep = project.episodes.find((e) => e.scenes.includes(t.sceneId));
        const sceneNo = ep ? ep.scenes.indexOf(t.sceneId) + 1 : 0;
        const shots = t.shotIds.map((shotId) => {
          const shot = project.shots[shotId];
          const taskShot = t.shots[shotId];
          if (!shot) return { shotId, missing: true as const, status: taskShot?.status ?? 'pending' };
          const shotNo = scene ? scene.shots.indexOf(shotId) + 1 : 0;
          return {
            shotId,
            no: `${sceneNo}-${shotNo}`,
            status: taskShot?.status ?? 'pending',
            duration: shot.duration,
            size: shot.size,
            angle: shot.angle,
            movement: shot.movement,
            visual: shot.visual,
            dialogue: shot.dialogue,
            firstFrame: shot.firstFrame ? refName(shot.firstFrame) : '',
            lastFrame: shot.lastFrame ? refName(shot.lastFrame) : '',
            refs: shot.refs.map((id) => ({ id, name: refName(id), kind: project.characters[id] ? 'character' : project.locations[id] ? 'location' : 'asset' })),
          };
        });
        return {
          ...t,
          sceneNo,
          sceneTitle: scene?.title || '',
          sceneHeading: scene ? [scene.setting, locationName(project, scene), scene.time].filter(Boolean).join(' · ') : '',
          sceneSynopsis: scene?.synopsis || '',
          cast: scene ? castOf(project, scene).map((id) => ({ id, name: project.characters[id]?.name ?? id })) : [],
          previzShots: scene ? scene.shots.filter((id) => !!scene.previz?.shots[id]) : [],
          shots,
        };
      });
      const lines: string[] = [];
      if (!list.length) lines.push(`《${project.title}》当前没有待处理的预演任务。`);
      else lines.push(`《${project.title}》有 ${list.length} 个预演任务（工程路径：${path ?? '—'}）：`);
      for (const t of view) {
        lines.push(`· 任务 ${t.id}［${previzTaskStatusLabel(t.status)}］第 ${t.sceneNo || '?'} 场${t.sceneTitle ? `「${t.sceneTitle}」` : ''}（sceneId: ${t.sceneId}${t.sceneHeading ? `；${t.sceneHeading}` : ''}）：`);
        if (t.sceneSynopsis) lines.push(`  场次简介：${t.sceneSynopsis}`);
        for (const s of t.shots) {
          if ('missing' in s) lines.push(`  · ${s.shotId}（镜头已不存在）`);
          else {
            const refs = s.refs.length ? `；参考：${s.refs.map((r) => `${r.name}(${r.kind})`).join('、')}` : '';
            lines.push(
              `  · ${s.no}（shotId: ${s.shotId}）${s.duration} 秒 · ${s.size || '—'} · ${s.angle || '—'} · ${s.movement || '—'} — ${s.visual || '（未写画面）'}${refs}${s.firstFrame ? `；已有首帧：${s.firstFrame}` : ''}`,
            );
          }
        }
        lines.push(`  文件写到 previz/${t.sceneId}/，清单 schema ${'storydesk.previz@1'}，镜头条目里的 firstFrame / lastFrame（PNG）与 video（MP4）写相对清单目录的文件名，完成后调用 import_previz(manifestPath)。处理前先 update_previz_request 把任务标成 active。`);
      }
      return done({ ok: true, project: { id: project.id, title: project.title, path }, tasks: view }, lines.join('\n'));
    } catch (error) {
      return toolError(error);
    }
  });

  server.registerTool('update_previz_request', {
    description:
      '更新预演任务状态：认领（status: active）、报告某镜进度文字（shotId + message，如「正在渲染 3-2」）、标记某镜失败（shotId + status: failed + error）。每完成一镜的正式写回请用 import_previz（它会自动把该镜标成完成）。不能把已取消的任务改回来。',
    inputSchema: {
      id: z.string().min(1).describe('任务 id（来自 previz_requests）'),
      shotId: z.string().optional().describe('只更新这一镜的状态 / 进度 / 失败原因；不传则更新整个任务'),
      status: z.enum(['pending', 'active', 'working', 'done', 'failed']).optional().describe('镜头级：working / done / failed / pending；任务级：active / done / failed'),
      message: z.string().optional().describe('一句进度说明'),
      error: z.string().optional().describe('失败原因（配 status: failed 使用）'),
    },
    _meta: UI_META,
  }, async ({ id, shotId, status, message, error }) => {
    try {
      const task = app.updatePrevizTask({ id, shotId, status, message, error });
      const target = shotId ? `镜头 ${shotId}` : '任务';
      return done(
        { ok: true, task },
        `已更新预演任务 ${task.id}（${previzTaskStatusLabel(task.status)}）：${target}${status ? ` → ${status}` : ''}${message ? `；${message}` : ''}${error ? `；失败：${error}` : ''}`,
      );
    } catch (err) {
      return toolError(err);
    }
  });

  server.registerTool('import_previz', {
    description:
      '把 ZCode 渲染好的白模预演写回当前工程：传入 storydesk.previz@1 清单文件（如 previz/<sceneId>/previz.json）的路径。校验 schema、工程 / 场次归属；清单里每个 shotId 必须属于该场（不存在的跳过并告警），引用的 PNG / MP4 文件缺失会直接报错不写入。把首帧、尾帧、预演视频复制进素材库登记为素材（标签「预演」），写入 scene.previz（含当前镜头字段快照、机位 / 人物关键帧、源文件路径），并把对应预演任务的镜头标成完成。同一镜重复导入会替换它原来的预演条目。',
    inputSchema: {
      manifestPath: z.string().min(1).describe('预演清单路径：绝对路径，或相对工作区 / 工程的路径（如 previz/sc_xxx/previz.json）'),
    },
    _meta: UI_META,
  }, async ({ manifestPath }) => {
    try {
      const result = app.importPrevizManifest(manifestPath);
      const lines = [
        `已导入${result.sceneTitle || result.sceneId} 的预演：${result.shots.length} 镜（${result.shots.map((s) => s.no).join('、')}），登记 ${result.assets.length} 个素材，写入 scene.previz（第 ${result.revision} 版）。`,
      ];
      if (result.skipped.length) lines.push(`跳过 ${result.skipped.length} 条：${result.skipped.map((s) => `${s.shotId}（${s.reason}）`).join('、')}。`);
      if (result.warnings.length) lines.push(result.warnings.join('；'));
      lines.push('分镜台面板里的预演台卡片会自动刷新；把首尾帧采用到镜头（写 shot.firstFrame / shot.lastFrame）由用户在预演台面板点击确认。');
      return done({ ok: true, ...result }, lines.join(''));
    } catch (error) {
      return toolError(error);
    }
  });

  server.registerTool('run_skill', {
    description: '【使用自配 API】运行内置 AI 技能（normalize/architect/short_drama/scene_doctor/breakdown/prompt_writer/bible/budget/mv_mapper/audit/clip_review/pack）。需要用户在面板「设置 → AI 服务」里配好接口和 Key；没配会报错。原生对话修改这一镜请默认用 propose_shot_change（不需要 Key，只给提案），不要用本工具替代，也不要自动回退到本工具。',
    inputSchema: {
      skill: z.string().min(1).describe(`技能 id：${SKILLS.map((s) => s.id).join(' / ')}`),
      instruction: z.string().optional().describe('给技能的要求/素材文本（normalize、mv_mapper、clip_review 必填）'),
      episodeIndex: z.number().int().min(1).optional().describe('目标集（1 起），缺省第一集'),
      sceneNo: z.number().int().min(1).optional().describe('目标场（集内序号，1 起）；场景级技能（scene_doctor / breakdown / prompt_writer / clip_review）必须带上，不带会退回整集'),
      apply: z.boolean().optional().describe('把返回的操作应用到工程（默认只生成不应用）'),
    },
    _meta: UI_META,
  }, async ({ skill, instruction, episodeIndex, sceneNo, apply }) => {
    try {
      const episode = episodeAt(app, episodeIndex);
      const scene = sceneAt(app, episode, sceneNo);
      const envelope = (await app.handle('ai.run', {
        skill,
        instruction,
        episodeId: episode?.id,
        sceneId: scene?.id,
      })) as { ok: true; result: { skill: string; summary: string; ops?: unknown[]; report?: string; raw?: string } };
      const result = envelope.result;
      let applied: { changes: string[]; revision: number; warnings?: string[]; splits?: Record<string, string> } | undefined;
      if (apply === true && result.ops?.length) {
        const saved = app.store.commit(result.ops, { remap: true });
        applied = { changes: saved.changes, revision: saved.project.revision, ...(saved.warnings.length ? { warnings: saved.warnings } : {}), ...(saved.splits ? { splits: saved.splits } : {}) };
      }
      const parts: string[] = [result.summary || `技能 ${result.skill} 完成`];
      if (applied) {
        parts.push(`已应用 ${applied.changes.length} 个操作（第 ${applied.revision} 版，面板已刷新）`);
        if (applied.splits) parts.push(`后半段镜头 id：${Object.values(applied.splits).join('、')}`);
        if (applied.warnings?.length) parts.push(applied.warnings.join('；'));
      } else if (result.ops?.length) parts.push(`生成了 ${result.ops.length} 个操作（未应用；用 apply: true 或在面板里确认）`);
      if (result.report) parts.push(`报告已生成（${result.report.length} 字，全文在 structuredContent.report）`);
      return done({ ...envelope, applied }, parts.join('。'));
    } catch (error) {
      return toolError(error);
    }
  });

  server.registerTool('check_script', {
    description: '检查剧本（lint）：缺钩子、超时长镜头、未入库人物/地点等问题清单。',
    inputSchema: { episodeIndex: z.number().int().min(1).optional().describe('只检查这一集（1 起）') },
    _meta: UI_META,
  }, async ({ episodeIndex }) => {
    try {
      requireProject(app); // keeps the no-open-project guard; lint below needs an open project
      const episode = episodeAt(app, episodeIndex);
      const envelope = (await app.handle('lint.run', { episodeId: episode?.id })) as { ok: true; issues: { severity: string; message: string }[] };
      const errors = envelope.issues.filter((i) => i.severity === 'error').length;
      const warnings = envelope.issues.filter((i) => i.severity === 'warning').length;
      const head = envelope.issues.slice(0, 5).map((i) => `· ${i.message}`);
      return done(
        envelope as unknown as Record<string, unknown>,
        `发现 ${envelope.issues.length} 个问题（错误 ${errors} / 警告 ${warnings}）。${head.length ? `\n${head.join('\n')}` : '剧本很干净。'}`,
      );
    } catch (error) {
      return toolError(error);
    }
  });

  server.registerTool('export_project', {
    description: '导出 markdown / fountain / csv / xlsx / pipeline 到工程 exports/ 目录。',
    inputSchema: {
      formats: z.array(z.enum(['markdown', 'fountain', 'csv', 'xlsx', 'pipeline'])).min(1).describe('导出格式列表'),
      episodeIndex: z.number().int().min(1).optional().describe('只导出这一集（1 起）'),
    },
    _meta: UI_META,
  }, async ({ formats, episodeIndex }) => {
    try {
      const episode = episodeAt(app, episodeIndex);
      const envelope = (await app.handle('export.run', { formats, episodeId: episode?.id })) as {
        ok: true;
        files: { name: string; bytes: number; path: string }[];
      };
      const lines = envelope.files.map((f) => `· ${f.name}（${(f.bytes / 1024).toFixed(1)} KB）→ ${f.path}`);
      return done(envelope as unknown as Record<string, unknown>, `已导出 ${envelope.files.length} 个文件：\n${lines.join('\n')}`);
    } catch (error) {
      return toolError(error);
    }
  });

  server.registerTool('snapshot', {
    description: '给当前工程拍一个快照（可回滚）。',
    inputSchema: { note: z.string().optional().describe('快照备注') },
    _meta: UI_META,
  }, async ({ note }) => {
    try {
      const envelope = (await app.handle('snapshot.create', { note })) as { ok: true; snapshot: { id: string; note: string } };
      return done(envelope as unknown as Record<string, unknown>, `已创建快照 ${envelope.snapshot.id}${envelope.snapshot.note ? `（${envelope.snapshot.note}）` : ''}。`);
    } catch (error) {
      return toolError(error);
    }
  });

  server.registerTool('restore_snapshot', {
    description: '回滚到某个快照。',
    inputSchema: { id: z.string().min(1).describe('快照 id（来自 list_snapshots）') },
    _meta: UI_META,
  }, async ({ id }) => {
    try {
      const envelope = (await app.handle('snapshot.restore', { id })) as { ok: true; project: Project; path: string };
      return done(
        { ok: true, project: envelope.project, path: envelope.path },
        `已回滚到快照 ${id}，当前第 ${envelope.project.revision} 版，面板已刷新。`,
      );
    } catch (error) {
      return toolError(error);
    }
  });

  server.registerTool('list_snapshots', {
    description: '列出当前工程的快照（新的在前）。',
    inputSchema: {},
    _meta: UI_META,
  }, async () => {
    try {
      const envelope = (await app.handle('snapshot.list', {})) as { ok: true; snapshots: { id: string; note: string; savedAt: string }[] };
      const lines = envelope.snapshots.slice(0, 10).map((s) => `· ${s.id}${s.note ? `（${s.note}）` : ''} ${s.savedAt}`);
      return done(envelope as unknown as Record<string, unknown>, `共 ${envelope.snapshots.length} 个快照${lines.length ? `：\n${lines.join('\n')}` : ''}`);
    } catch (error) {
      return toolError(error);
    }
  });

  // The panel's private RPC channel — hidden from the model.
  server.registerTool('storydesk_app', {
    description: 'StoryDesk 面板专用 RPC 通道（模型请勿直接调用）。',
    inputSchema: {
      method: z.string().min(1).describe('RPC 方法名，如 bootstrap / project.commit / assets.read'),
      params: z.record(z.string(), z.unknown()).optional().describe('RPC 参数'),
    },
    _meta: APP_ONLY_META,
  }, async ({ method, params }) => {
    let envelope: unknown;
    try {
      envelope = await app.handle(method, params ?? {});
    } catch (error) {
      envelope = errorEnvelope(error);
    }
    const text = JSON.stringify(envelope);
    return { content: [{ type: 'text', text }], structuredContent: envelope as Record<string, unknown> };
  });

  await server.connect(new StdioServerTransport());
  log(`storydesk server ${VERSION} ready (mcp)`);
}

export function log(message: string): void {
  process.stderr.write(`[storydesk] ${message}\n`);
}
