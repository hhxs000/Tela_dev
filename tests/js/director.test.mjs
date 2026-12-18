import test from "node:test";
import assert from "node:assert/strict";

import { BoardStore, createNode } from "../../js/board-graph.js";
import { boxesFromSceneDoc, defaultSceneDoc } from "../../js/scene-doc.js";
import {
  ACT_RATIO,
  DirectorEngine,
  SHOT_SECONDS,
  decodeOutline,
  decodePrep,
  parseBeats,
  parseMarkdownImport,
  parseShots,
  planLongVideo,
  backfillMaterialNode,
  createShotVideoNodes,
  prepExport,
  prepRequest,
  rememberStoryboard,
  shotNumber,
  storyInstruction,
  storyboardBriefing,
  storyboardBudgetClause,
} from "../../js/director.js";

test("storyInstruction builds all 5 director stages with core rules", () => {
  for (const stage of ["ask", "draft", "inventory", "revise", "board"]) {
    const out = storyInstruction(stage, "CUSTOM_TASK");
    assert.match(out, /导演技能 · 剧本拆解 v1/);
    assert.match(out, /CUSTOM_TASK/);
  }
  assert.match(storyInstruction("board", "x"), /分镜 ·/);
  assert.doesNotMatch(storyInstruction("ask", "x"), /分镜 ·/);
});

test("parseShots & shotNumber handle Chinese, Markdown, bold, bracket & numbered formats", () => {
  assert.equal(shotNumber("12"), 12);
  assert.equal(shotNumber("一"), 1);
  assert.equal(shotNumber("十"), 10);
  assert.equal(shotNumber("十二"), 12);
  assert.equal(shotNumber("二十三"), 23);

  const s1 = parseShots("**镜头一：** A\n【分镜 02】 B");
  assert.deepEqual(
    s1.map((x) => [x.number, x.text]),
    [
      [1, "A"],
      [2, "B"],
    ],
  );

  const s2 = parseShots("第1镜：进站\r\nShot 02: Open");
  assert.deepEqual(
    s2.map((x) => [x.number, x.text]),
    [
      [1, "进站"],
      [2, "Open"],
    ],
  );

  const s3 = parseShots("```markdown\n## 镜头 1\nRain falls.\n## 镜头 2\nUmbrella opens.\n```");
  assert.deepEqual(
    s3.map((x) => x.text),
    ["Rain falls.", "Umbrella opens."],
  );

  assert.deepEqual(
    parseShots("1. One\n2. Two").map((x) => x.text),
    ["One", "Two"],
  );
  // Non-consecutive numbered list rejected.
  assert.deepEqual(parseShots("1. One\n3. Three"), []);
});

test("rememberStoryboard and decodePrep validate strictly and preserve rawReply on error", () => {
  const n = createNode("story", 0, 0);
  rememberStoryboard(n, "## 镜头 1\nShot A\n## 镜头 2\nShot B");
  const prevMd = n.md;
  assert.equal(n.rawReply, undefined);

  assert.throws(() => rememberStoryboard(n, "## 镜头 2\nOops"), /连续编号/);
  assert.equal(n.md, prevMd);
  assert.equal(n.rawReply, "## 镜头 2\nOops");

  assert.throws(() => rememberStoryboard(n, "Intro text\n## 镜头 1\nShot A"), /连续编号/);

  // 9 shots rejected for AI auto storyboard
  const nine = Array.from({ length: 9 }, (_, i) => `## 镜头 ${i + 1}\nText ${i}`).join("\n");
  assert.throws(() => rememberStoryboard(n, nine), /最多 8 镜/);

  // decodePrep handles fenced JSON, nested objects/arrays & empty array defaults
  decodePrep(
    n,
    "```json\n" +
      JSON.stringify({
        script: "第1场",
        inventory: [],
        missing: [{ item: "帽子", priority: "高" }],
      }) +
      "\n```",
  );
  assert.equal(n.script, "第1场");
  assert.match(n.inventory, /没有已识别/);
  assert.match(n.missing, /素材　帽子/);

  // Invalid JSON keeps rawReply
  assert.throws(() => decodePrep(n, "not json"), /未按分类返回/);
  assert.equal(n.rawReply, "not json");
});

test("prepRequest enforces readiness, 12-item and 12-frame limits; MD export/import roundtrips", () => {
  const story = createNode("story", 0, 0);
  const img = createNode("file", 0, 0);
  img.path = "a.png";
  const vid = createNode("file", 0, 0);
  vid.path = "b.mp4";
  const aud = createNode("file", 0, 0);
  aud.path = "c.wav";
  const txt = createNode("text", 0, 0);
  txt.text = "旁白";
  story.links = [img.id, vid.id, aud.id, txt.id];
  const map = new Map([img, vid, aud, txt].map((x) => [x.id, x]));
  const req = prepRequest(story, (id) => map.get(id));
  assert.equal(req.count, 4); // 1 image + 3 video frames + 0 audio
  assert.equal(req.refs.length, 3);
  assert.match(req.extra, /旁白/);

  // 5 videos = 15 frames > 12 -> rejected
  const videos = Array.from({ length: 5 }, (_, i) => {
    const f = createNode("file", 0, i);
    f.path = `v${i}.mp4`;
    return f;
  });
  story.links = videos.map((v) => v.id);
  const vmap = new Map(videos.map((v) => [v.id, v]));
  assert.throws(() => prepRequest(story, (id) => vmap.get(id)), /最多 12/);

  // Markdown export/import roundtrip
  const doc = createNode("story", 0, 0);
  doc.script = "S1";
  doc.md = "## 镜头 1\nHi";
  doc.inventory = "Inv";
  const exported = prepExport(doc);
  const target = createNode("story", 0, 0);
  parseMarkdownImport(target, exported);
  assert.equal(target.script, "S1");
  assert.equal(target.md, "## 镜头 1\nHi");
  assert.equal(target.inventory, "Inv");
});

test("DirectorEngine executes full 9-phase supervised batch with HD, gates, onNodeCompleted & AI rejection", async () => {
  const story = createNode("story", 0, 0);
  story.idea = "列车进站";
  story.hd = true;
  const board = { nodes: [story] };
  let seq = 1;
  const uid = () => `n${seq++}`;
  const notes = [];
  let aiReplyMode = "normal";

  const engine = new DirectorEngine({
    getBoard: () => board,
    uid,
    hasAnyBatchOrJob: () => board.nodes.some((a) => a.batch || a.job || a.busy),
    hasRunningJobs: () => board.nodes.some((a) => a.busy || a.job),
    confirm: () => true,
    toast: () => {},
    setNote: (n, t) => {
      n.note = t;
      notes.push(t);
    },
    draw: () => {},
    save: () => {},
    lines: () => {},
    jump: () => {},
    monitorBatch: () => {},
    updateNodeStatus: () => {},
    askDirector: async (instruction) => {
      if (aiReplyMode === "reject") {
        return JSON.stringify({ status: "返工", reason: "构图偏移" });
      }
      if (instruction.includes("分镜 ·")) {
        return "## 镜头 1\nA train arrives.\n## 镜头 2\nDoors open.";
      }
      return JSON.stringify({ script: "剧本正文", inventory: "无", missing: "无" });
    },
    splitShots: (n) => {
      const shots = parseShots(n.md);
      n.shots = [];
      for (const s of shots) {
        const t = createNode("text", 100, 0, [n.id], uid);
        t.text = s.text;
        t.shot = "镜头 " + s.number;
        const v = createNode("video", 300, 0, [t.id], uid);
        t.video = v.id;
        n.shots.push(t.id);
        board.nodes.push(t, v);
      }
    },
    runNode: async (id) => {
      const node = board.nodes.find((x) => x.id === id);
      node.completed = true;
      node.path = `out/${id}.mp4`;
      node.url = `/seed/output/${id}.mp4`;
    },
    renderCut: async (cut) => {
      cut.path = "edits/final.mp4";
    },
    focusNodes: () => {},
    downloadMarkdown: () => {},
    createSceneFromBrief: () => {},
    exportScene: async () => ({ file: "a.blend" }),
    suggestCutEdits: async () => {},
    sleep: async () => {},
    pollIntervalMs: 1,
  });

  // Phase 1: script -> pauses at scriptGate
  await engine.execute(story.id, "auto");
  assert.equal(story.batch.phase, "board");
  assert.equal(story.script, "剧本正文");

  // Phase 2: board -> splits 2 shots, pauses in selecting mode
  await engine.execute(story.id, "continue");
  assert.equal(story.batch.phase, "video");
  assert.equal(story.batch.selecting, true);
  assert.equal(story.shots.length, 2);

  // Phases 3..9: shot1 video -> hd -> shot2 video -> hd -> edit -> export -> done
  const phases = [];
  for (let i = 0; i < 6; i++) {
    await engine.execute(story.id, "continue");
    phases.push(story.batch?.phase || "done");
  }
  assert.deepEqual(phases, ["hd", "next", "hd", "next", "export", "done"]);
  const cut = board.nodes.at(-1);
  assert.equal(cut.k, "cut");
  assert.equal(cut.path, "edits/final.mp4");
  assert.deepEqual(
    cut.links.map((id) => board.nodes.find((x) => x.id === id).k),
    ["seedvr", "seedvr"],
  );

  // Explicit onNodeCompleted seam event transitions phase without external mutation
  const fakeVideo = createNode("video", 0, 0, [], uid);
  fakeVideo.managed = true;
  story.batch = { phase: "video", output: fakeVideo.id, queue: [] };
  assert.equal(engine.onNodeCompleted(board, fakeVideo), true);
  assert.equal(story.batch.phase, "review");
  story.batch.phase = "hd";
  assert.equal(engine.onNodeCompleted(board, fakeVideo), true);
  assert.equal(story.batch.phase, "reviewHD");
  fakeVideo.managed = false;
  assert.equal(engine.onNodeCompleted(board, fakeVideo), false);

  // AI review rejection pauses even when shotGate=false
  delete story.batch;
  story.hd = false;
  story.reviewAI = true;
  story.shotGate = false;
  story.cutGate = false;
  aiReplyMode = "reject";
  await engine.execute(story.id, "auto");
  assert.equal(story.batch.phase, "next");
  assert.equal(story.batch.index, 0);
  assert.match(story.note, /返工/);
  assert.equal(story.batch.audit.length, 1);

  await engine.execute(story.id, "end");
  assert.equal(story.batch, undefined);

  // Regression: referenceList must not pass Array.map index as 2nd arg to getNode
  const refImg = createNode("file", 0, 0, [], uid);
  refImg.path = "S:/media/hero.png";
  const s2 = createNode("story", 0, 0, [refImg.id], uid);
  const store = new BoardStore({ index: 0, boards: [{ title: "T", nodes: [refImg, s2], x: 0, y: 0, z: 1 }] });
  const twoArgGet = (id, b = store.current) => store.getNode(id, b);
  const refs = prepRequest(s2, twoArgGet);
  assert.equal(refs.refs.length, 1);
  assert.equal(refs.refs[0].path, "S:/media/hero.png");
});

test("DirectorEngine end aborts cleanly without error toast, layout enforces validateSceneBoxes, review guards missing target", async () => {
  const story = createNode("story", 0, 0);
  story.idea = "雨夜";
  const scene = createNode("scene", 0, 0);
  scene.idea = "广场";
  const board = { nodes: [story, scene] };
  const toasts = [];
  let capturedSignal = null;
  let releaseAi = null;

  const engine = new DirectorEngine({
    getBoard: () => board,
    uid: () => "id1",
    hasAnyBatchOrJob: () => false,
    hasRunningJobs: () => false,
    confirm: () => true,
    toast: (m) => toasts.push(m),
    setNote: (n, t) => {
      n.note = t;
    },
    draw: () => {},
    save: () => {},
    lines: () => {},
    jump: () => {},
    monitorBatch: () => {},
    updateNodeStatus: () => {},
    askDirector: async (_inst, _text, _path, _story, _split, signal) => {
      capturedSignal = signal;
      return new Promise((resolve, reject) => {
        releaseAi = resolve;
        signal?.addEventListener("abort", () => reject(Error("Aborted")), { once: true });
      });
    },
    splitShots: () => {},
    runNode: async () => {},
    renderCut: async () => {},
    focusNodes: () => {},
    downloadMarkdown: () => {},
    createSceneFromBrief: () => {},
    exportScene: async () => ({ file: "a.blend" }),
    suggestCutEdits: async () => {},
    sleep: async () => {},
  });

  // Start batch (will block in askDirector), then user clicks "end"
  const runPromise = engine.execute(story.id, "auto");
  await new Promise((r) => setTimeout(r, 10));
  assert.ok(capturedSignal);
  assert.equal(capturedSignal.aborted, false);
  await engine.execute(story.id, "end");
  await runPromise;
  assert.equal(capturedSignal.aborted, true);
  assert.equal(engine.isBusy, false);
  assert.deepEqual(toasts, []); // User-initiated end must NOT pop error toast!

  // Layout rejects coordinates > 100 via reused validateSceneBoxes
  engine.ports.askDirector = async () => JSON.stringify([[250, 0, 0, 1, 1, 1]]);
  await engine.execute(scene.id, "layout");
  assert.equal(scene.boxes, undefined);
  assert.match(toasts.at(-1), /有效场景/);

  const layout = defaultSceneDoc();
  layout.objects[1].name = "左楼";
  engine.ports.askDirector = async () => JSON.stringify(layout);
  await engine.execute(scene.id, "layout");
  assert.equal(scene.sceneDoc.version, 3);
  assert.equal(scene.sceneDoc.objects[1].name, "左楼");
  assert.deepEqual(scene.boxes, boxesFromSceneDoc(layout));
  const previous = structuredClone(scene.sceneDoc);
  engine.ports.askDirector = async () => "not json";
  await engine.execute(scene.id, "layout");
  assert.deepEqual(scene.sceneDoc, previous);

  // Review phase guards missing target node cleanly
  const shot = createNode("text", 100, 0, [story.id]);
  shot.shot = "镜头 1";
  const vid = createNode("video", 300, 0, [shot.id]);
  shot.video = vid.id;
  board.nodes.push(shot, vid);
  story.batch = {
    phase: "review",
    queue: [shot.id],
    index: 0,
    output: "deleted-node-id",
    done: [],
    audit: [],
    review: true,
    shotGate: true,
    cutGate: true,
  };
  await engine.execute(story.id, "continue");
  assert.match(toasts.at(-1), /产出节点已删除|缺少视频/);
  assert.equal(engine.isBusy, false);
});

const OUTLINE_MD =
  "主线：列车员找回丢失的车票。\n" +
  "## 第一幕 建置（150 秒）\n" +
  "- 1-1｜站台·夜｜38 秒｜列车进站，男人握紧车票\n" +
  "- 1-2｜车厢·夜｜42 秒｜车票被风卷走，他追出两步\n" +
  "## 第二幕 对抗\n" +
  "- 2-1｜餐车·夜｜80 秒｜他翻遍座位，被乘务员拦下\n" +
  "## 第三幕 结局\n" +
  "- 3-1｜车门·晨｜20 秒｜他把找回的车票交给孩子";

test("parseBeats and decodeOutline read three-act beats and keep rawReply on failure", () => {
  const parsed = parseBeats(OUTLINE_MD);
  assert.equal(parsed.logline, "列车员找回丢失的车票。");
  assert.equal(parsed.beats.length, 4);
  assert.deepEqual(parsed.beats[0], {
    act: 1,
    beat: 1,
    scene: "站台·夜",
    seconds: 38,
    text: "列车进站，男人握紧车票",
  });
  assert.deepEqual(
    parsed.beats.map((b) => b.act),
    [1, 1, 2, 3],
  );
  assert.equal(parsed.seconds, 180);

  const n = createNode("story", 0, 0);
  decodeOutline(n, OUTLINE_MD);
  assert.equal(n.outline, OUTLINE_MD);
  assert.equal(n.outlineSeconds, 180);
  assert.equal(n.prepTab, "outline");

  const previous = n.outline;
  assert.throws(() => decodeOutline(n, "只有一句话"), /大纲缺少主线或节拍/);
  assert.equal(n.outline, previous);
  assert.equal(n.rawReply, "只有一句话");

  assert.deepEqual(parseBeats(""), { logline: "", beats: [], seconds: 0 });
  assert.match(storyInstruction("outline", "X"), /大纲 ·/);
});

test("DirectorEngine outline stage sends the long-form budget and stores beats", async () => {
  const story = createNode("story", 0, 0);
  story.idea = "站台一夜";
  story.targetMinutes = "10";
  const board = { nodes: [story] };
  const instructions = [];
  const engine = new DirectorEngine({
    getBoard: () => board,
    uid: () => "out1",
    askDirector: async (instruction) => {
      instructions.push(instruction);
      return OUTLINE_MD;
    },
    setNote: (n, t) => {
      n.note = t;
    },
    draw: () => {},
    save: () => {},
    lines: () => {},
    toast: () => {},
    monitorBatch: () => {},
  });

  await engine.execute(story.id, "outline");
  assert.equal(story.outlineSeconds, 180);
  assert.match(story.note, /180 秒/);
  assert.equal(instructions.length, 1);
  assert.match(instructions[0], /全片规划/);
  assert.match(instructions[0], /120 镜/);
  assert.match(instructions[0], /大纲 ·/);
});

test("planLongVideo splits 10 minutes into three acts, shot count and batches", () => {
  const plan = planLongVideo({ targetSeconds: 600 });
  assert.equal(ACT_RATIO.length, 3);
  assert.equal(plan.shots, 120);
  assert.deepEqual(plan.acts.map((a) => a.seconds), [150, 360, 90]);
  assert.deepEqual(plan.acts.map((a) => a.shots), [30, 72, 18]);
  assert.equal(plan.acts.reduce((sum, a) => sum + a.shots, 0), plan.shots);
  assert.equal(plan.storyboardBatches, 15);
  assert.equal(plan.renderSegments, 4);
  assert.equal(plan.manualBatches, 4);
  assert.equal(plan.plannedSeconds, 600);
  assert.equal(plan.driftSeconds, 0);
  assert.equal(plan.fitsOneStoryboard, false);
});

test("planLongVideo accepts strings, keeps every act non-empty and reports drift", () => {
  const plan = planLongVideo({ targetSeconds: "90", shotSeconds: "4" });
  assert.equal(plan.shots, 23);
  assert.equal(plan.plannedSeconds, 92);
  assert.equal(plan.driftSeconds, 2);
  assert.equal(plan.acts.reduce((sum, a) => sum + a.shots, 0), 23);

  const tiny = planLongVideo({ targetSeconds: 60, shotSeconds: 10 });
  assert.equal(tiny.shots, 6);
  assert.ok(tiny.acts.every((a) => a.shots >= 1 && a.seconds >= 1));

  const exact = planLongVideo({ targetSeconds: 60, shotSeconds: 5 });
  assert.equal(exact.fitsOneStoryboard, false);
  assert.equal(exact.shots, 12);
});

test("planLongVideo returns null for unusable budgets so callers can hide the summary", () => {
  assert.equal(planLongVideo(), null);
  assert.equal(planLongVideo({ targetSeconds: 30 }), null);
  assert.equal(planLongVideo({ targetSeconds: "abc" }), null);
  assert.equal(planLongVideo({ targetSeconds: 600, shotSeconds: SHOT_SECONDS.min - 1 }), null);
  assert.equal(planLongVideo({ targetSeconds: 600, shotSeconds: SHOT_SECONDS.max + 1 }), null);
  assert.equal(planLongVideo({ targetSeconds: 5 * 3600 }), null);
});

test("storyboardBriefing and storyboardBudgetClause state the hard limits", () => {
  const plan = planLongVideo({ targetSeconds: 600 });
  const text = storyboardBriefing(plan);
  assert.match(text, /600 秒/);
  assert.match(text, /120 镜/);
  assert.match(text, /15 批/);
  assert.match(text, /4 段/);
  assert.match(text, /相差 0 秒/);

  const clause = storyboardBudgetClause(plan);
  assert.match(clause, /最多 8 镜/);
  assert.match(clause, /可续写的落点/);

  assert.equal(storyboardBriefing(null), "");
  assert.equal(storyboardBudgetClause(null), "");
});

test("DirectorEngine grouped ports, setPorts, suggestCutEdits, adoptExistingVideos & reviewNode", async () => {
  const txt = { id: "t1", k: "text", shot: "镜 1" };
  const vid = {
    id: "v1",
    k: "video",
    links: ["t1"],
    path: "v1.mp4",
    url: "/v1.mp4",
    last: { prompt: "rain" },
    takes: [{ path: "v1.mp4", url: "/v1.mp4" }],
    take: 0,
  };
  const cut = { id: "c1", k: "cut", links: ["v1"], trims: {}, feedback: "trim", note: "" };
  const board = { nodes: [txt, vid, cut] };
  let uidSeq = 0;
  let saved = 0;
  const engine = new DirectorEngine({
    board: {
      getBoard: () => board,
      uid: () => `id_${++uidSeq}`,
      hasRunningJobs: () => false,
      newWork: (k) => board.nodes.push({ id: `w_${++uidSeq}`, k, links: [] }),
      save: () => { saved++; },
    },
    ui: {
      dismissChoices: () => {},
      prompt: () => "核对构图",
      toast: () => {},
      setNote: (n, t) => { n.note = t; },
      draw: () => {},
      lines: () => {},
      jump: () => {},
      monitorBatch: () => {},
      updateNodeStatus: () => {},
    },
    services: {
      askDirector: async (_sys, _goal, path) => path ? "通过：主体清晰" : '[{"index":1,"start":0.5,"end":2.5}]',
    },
  });

  await engine.execute("c1", "suggest");
  assert.deepEqual(cut.trims, { v1: { start: 0.5, end: 2.5 } });

  engine.adoptExistingVideos();
  const story = board.nodes.at(-1);
  assert.equal(story.k, "story");
  assert.equal(story.targets.length, 1);

  await engine.reviewNode("v1");
  assert.equal(vid.audit, "通过：主体清晰");
  assert.equal(saved, 1);

  engine.setPorts({ askDirector: async () => "override-ok" });
  await engine.reviewNode("v1");
  assert.equal(vid.audit, "override-ok");
});

test("分镜一键生成：一镜一个视频节点，重复执行只更新自己建的那批", () => {
  const md = `## 镜头 1
- 时长：6 秒
- 画幅：9:16
- 分辨率：0.98
- 模式：多参合拍
- 素材：角色·林默｜必需｜参考｜1
- 键：S1

雨夜站台，林默回头。

## 镜头 2
- 时长：4 秒
- 画幅：16:9
- 分辨率：0.5
- 模式：首尾帧
- 素材：道具·黄铜钥匙｜必需｜参考｜1；角色·林默｜可选｜参考｜2
- 键：S2

钥匙在掌心转动。`;
  const story = {
    id: "story-1",
    k: "story",
    md,
    assets: [
      { key: "char.林默", role: "角色", name: "林默", aliases: [], requirement: "必需" },
      { key: "prop.黄铜钥匙", role: "道具", name: "黄铜钥匙", aliases: [], requirement: "必需" },
    ],
  };
  const ref = { id: "f1", k: "file", path: "D:/ref/linmo.png", assetKey: "char.林默", links: [], p: {} };
  const model = { id: "f2", k: "file", path: "D:/ref/key.blend", assetKey: "prop.黄铜钥匙", links: [], p: {} };
  const manual = { id: "manual", k: "video", x: 0, y: 0, links: [], p: {} };
  const board = { storyStrict: true, nodes: [story, ref, model, manual] };
  const set = { id: "set-1", k: "shotset", owner: "story-1" };
  const get = (id) => board.nodes.find((node) => node.id === id);
  let seq = 0;
  const uid = () => `v${++seq}`;

  const first = createShotVideoNodes(board, story, get, uid, set);
  assert.equal(first.summary.created, 2);
  assert.equal(first.summary.reused, 0);
  assert.equal(first.created.length, 2);
  assert.equal(board.nodes.filter((node) => node.k === "text").length, 0, "不建提示词节点");

  const v1 = board.nodes.find((node) => node.sbKey === "S1");
  assert.equal(v1.k, "video");
  assert.equal(v1.shot, "镜头 1");
  assert.equal(v1.owner, "story-1");
  assert.equal(v1.sbSource, "set-1");
  assert.equal(v1.createdBy, "storyboard");
  assert.equal(v1.sbFrom, "batch");
  assert.equal(v1.p.seconds, 6);
  assert.equal(v1.p.aspect, "9:16");
  assert.equal(v1.p.mp, "0.98");
  assert.equal(v1.p.video_submode, "multiref");
  assert.equal(v1.p.prompt, "雨夜站台，林默回头。");
  assert.deepEqual(v1.links, ["f1"]);
  assert.deepEqual(v1.materialRefs.map((item) => item.assetId), ["node:f1"]);
  assert.equal(v1.materialMissing.length, 0);

  const v2 = board.nodes.find((node) => node.sbKey === "S2");
  assert.equal(v2.p.video_submode, "fl2va");
  assert.equal(v2.p.seconds, 4);
  assert.deepEqual(v2.links, ["f1"], "可选素材仍自动填入");
  assert.equal(v2.materialMissing.length, 1);
  assert.match(v2.materialMissing[0].reason, /类型不兼容/);

  // 手动节点不受影响；给批量节点补的手动参考在重跑后仍保留。
  const extra = { id: "f3", k: "file", path: "D:/ref/extra.png", links: [], p: {} };
  board.nodes.push(extra);
  v1.links.push("f3");
  const second = createShotVideoNodes(board, story, get, uid, set);
  assert.equal(second.summary.created, 0);
  assert.equal(second.summary.reused, 2);
  assert.equal(board.nodes.filter((node) => node.sbFrom === "batch").length, 2, "不重复建节点");
  assert.deepEqual(v1.links, ["f3", "f1"], "手动参考优先保留");
  assert.deepEqual(manual.links, []);
  assert.equal(manual.sbKey, undefined);

  // 删掉一镜后只清理批量节点，手工节点保持。
  story.md = md.split("## 镜头 2")[0];
  const third = createShotVideoNodes(board, story, get, uid, set);
  assert.equal(third.summary.removed, 1);
  assert.equal(board.nodes.filter((node) => node.sbFrom === "batch").length, 1);
  assert.ok(board.nodes.includes(manual));
});

test("素材产出后回填视频参考，已有产物只标待同步", () => {
  const md = `## 镜头 1
- 时长：5 秒
- 模式：多参合拍
- 素材：角色·林默｜必需｜参考｜1
- 键：S1

雨夜站台，林默回头。

## 镜头 2
- 时长：5 秒
- 模式：多参合拍
- 素材：角色·林默｜必需｜参考｜1
- 键：S2

林默走进雨里。`;
  const story = {
    id: "story-1",
    k: "story",
    md,
    assets: [
      { key: "char.林默", role: "角色", name: "林默", aliases: [], requirement: "必需" },
    ],
  };
  const material = {
    id: "mat-1",
    k: "image",
    materialKey: "mat:story-1:char.林默",
    assetKey: "char.林默",
    assetName: "林默",
    owner: "story-1",
    createdBy: "material",
    path: "D:/gen/linmo.png",
    links: [],
    p: {},
  };
  const fresh = { id: "v1", k: "video", owner: "story-1", sbFrom: "batch", sbKey: "S1", links: [], materialRefs: [], p: {} };
  const done = {
    id: "v2", k: "video", owner: "story-1", sbFrom: "batch", sbKey: "S2",
    links: [], materialRefs: [], completed: true, path: "D:/out/shot2.mp4", p: {},
  };
  const board = { nodes: [story, material, fresh, done] };
  const result = backfillMaterialNode(board, story, material);
  assert.deepEqual(result, { updated: 1, stale: 1 });
  assert.deepEqual(fresh.links, ["mat-1"]);
  assert.equal(fresh.materialRefs.length, 1);
  assert.equal(fresh.materialMissing.length, 0);
  assert.equal(done.materialStale, true);
  assert.deepEqual(done.links, [], "已有产物不自动换参考");
  assert.equal(done.path, "D:/out/shot2.mp4");
});
