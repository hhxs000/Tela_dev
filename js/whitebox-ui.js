// Canvas-integrated whitebox shot panel. Pure presentation helpers are exported
// for Node tests; DOM wiring only runs when createWhiteboxUi() is called.

const STAGE_LABELS = Object.freeze({
  queued: "排队中",
  author: "AI 编写 Blender 程序",
  build: "Blender 建模",
  render: "Blender 白模渲染",
  review: "真实渲染复核",
  whitebox_ready: "白模已就绪，准备出片",
  generate_video: "本机 AI 生成视频",
  done: "已完成 · 白模与成片已就绪",
  failed: "失败",
  cancelled: "已取消",
  interrupted: "服务重启中断",
});

const ATTEMPT_LABELS = Object.freeze({
  authoring: "编写程序",
  building: "正在建模",
  rendering: "正在渲染",
  reviewing: "正在复核",
  kept: "通过",
  rejected: "需返工",
  failed: "失败",
  cancelled: "已取消",
});

const STATUS_LABELS = Object.freeze({
  queued: "排队中",
  running: "处理中",
  succeeded: "已完成",
  failed: "失败",
  cancelled: "已取消",
});

export const RECIPE_STAGE_LABELS = Object.freeze({
  queued: "排队中",
  modeling: "白模建模",
  visual_plan: "生成下游提示词",
  colorizing: "Tela 图片 · 彩色定妆",
  color_review: "静帧颜色复核",
  video: "Tela 视频 · 首帧续演",
  final_review: "成片颜色复核",
  finalizing: "裁剪 5 秒交付副本",
  done: "已完成 · 成片可交付",
  modeling_failed: "白模建模失败",
  visual_plan_failed: "下游提示词生成失败",
  colorizing_failed: "彩色定妆失败",
  color_review_failed: "静帧颜色复核未通过",
  video_failed: "视频生成失败",
  final_review_failed: "成片颜色复核未通过",
  finalize_failed: "交付裁剪失败",
  failed: "失败",
});

export function whiteboxRecipeStageLabel(recipe) {
  if (!recipe) return "尚未创建";
  if (recipe.status === "waiting") return "等待本机空闲";
  if (recipe.status === "done") return RECIPE_STAGE_LABELS.done;
  return RECIPE_STAGE_LABELS[recipe.stage] || recipe.stage || "排队中";
}

function recipeNodeState(node) {
  if (!node) return "—";
  if (node.job || node.busy || node.submissionId) return "运行中";
  if (node.failed || node.cancelled) return "失败";
  if (node.completed) return "已完成";
  return "待运行";
}

function recipeFocusNode(recipe) {
  const nodes = recipe?.nodes || {};
  switch (recipe?.stage) {
    case "modeling":
    case "modeling_failed":
    case "visual_plan_failed":
      return nodes.modelId || "";
    case "visual_plan":
    case "colorizing":
    case "colorizing_failed":
    case "color_review":
    case "color_review_failed":
      return nodes.colorImageId || "";
    default:
      return nodes.videoId || nodes.modelId || "";
  }
}

// Pure progress card for the one-click recipe: stage, failed reason/issues,
// per-node state, final export link and the explicit "open node graph" action
// (clicking it is the only way this recipe changes the current canvas).
export function whiteboxRecipeProgressHtml(board) {
  const recipe = board?.recipe;
  if (!recipe) return "";
  const id = board.id || recipe.id;
  const failed = recipe.status === "failed";
  const done = recipe.status === "done";
  const stageText = whiteboxRecipeStageLabel(recipe);
  const dot =
    recipe.status === "done" ? "succeeded" : recipe.status === "waiting" ? "queued" : recipe.status;
  const nodes = recipe.nodes || {};
  const states = [
    ["建模", nodes.modelId],
    ["彩色定妆", nodes.colorImageId],
    ["视频", nodes.videoId],
  ]
    .map(([label, nodeId]) => `${label}：${recipeNodeState((board.nodes || []).find((n) => n.id === nodeId))}`)
    .join(" · ");
  const issues = Array.isArray(recipe.issues) && recipe.issues.length
    ? `<ul class="wbRecipeIssues">${recipe.issues.map((item) => `<li>${esc(item)}</li>`).join("")}</ul>`
    : "";
  const finalReport = done && recipe.finalReport
    ? `<p class="wbSuccessNote">交付副本 ${esc(recipe.finalReport.frames ?? 120)} 帧 · ${esc(recipe.finalReport.seconds ?? 5)} 秒${recipe.finalReport.url ? ` · <a class="wbDownload" href="${esc(recipe.finalReport.url)}" download="final.mp4" target="_blank" rel="noopener">下载成片</a>` : ""}</p>`
    : "";
  const label = done ? "打开节点图" : failed ? "打开节点图处理" : "查看节点图";
  return `<div class="wbRecipeCard" data-recipe-status="${esc(recipe.status)}" data-recipe-stage="${esc(recipe.stage)}">
    <div class="wbProgressHead wbRecipeHead"><span class="wbDot wbDot-${esc(dot)}"></span><strong>${esc(stageText)}</strong><span class="wbMeta">${esc(recipe.id)}</span></div>
    ${recipe.msg ? `<p class="wbProgressMessage">${esc(recipe.msg)}</p>` : ""}
    ${recipe.error ? `<p class="wbError" role="alert">${esc(recipe.error)}</p>` : ""}
    ${issues}
    <p class="wbRecipeNodes">${esc(states)}</p>
    ${finalReport}
    <div class="wbRecipeActions"><button type="button" data-wb-action="open-recipe" data-board="${esc(id)}" data-focus="${esc(recipeFocusNode(recipe))}">${label}</button></div>
  </div>`;
}

function esc(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

export function isWhiteboxActive(job) {
  return job?.status === "queued" || job?.status === "running";
}

export function artifactUrl(jobId, relative) {
  const parts = String(relative || "")
    .split("/")
    .filter((part) => part && part !== "." && part !== "..")
    .map((part) => encodeURIComponent(part));
  return `/prod/whitebox/file/${encodeURIComponent(String(jobId || ""))}/${parts.join("/")}`;
}

export function whiteboxStageLabel(job) {
  if (!job) return "尚未生成";
  if (job.status === "failed") {
    const stage = job.stage ? ` · ${STAGE_LABELS[job.stage] || job.stage}` : "";
    return `失败${stage}`;
  }
  if (job.status === "cancelled") return "已取消";
  if (job.status === "succeeded") return STAGE_LABELS.done;
  if (job.status === "queued") return STAGE_LABELS.queued;
  return STAGE_LABELS[job.stage] || job.stage || STATUS_LABELS[job.status] || "处理中";
}

function formatTime(value) {
  const d = value ? new Date(value) : null;
  if (!d || Number.isNaN(d.getTime())) return "";
  return d.toLocaleString("zh-CN", { month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" });
}

function lastEvent(job) {
  const events = Array.isArray(job?.events) ? job.events : [];
  return events.length ? events[events.length - 1] : null;
}

function downloadLink(url, label, filename = "") {
  if (!url) return "";
  return `<a class="wbDownload" href="${esc(url)}" download="${esc(filename)}" target="_blank" rel="noopener">${esc(label)}</a>`;
}

function currentAttempt(job) {
  const attempts = Array.isArray(job?.attempts) ? job.attempts : [];
  if (!attempts.length) return null;
  const current = Number(job.currentAttempt || 0);
  return attempts.find((a) => Number(a.n) === current) || attempts[attempts.length - 1];
}

function artifactImages(job) {
  const artifacts = job?.artifacts || {};
  const labels = { first: "首帧白模", mid: "中间白模", last: "尾帧白模" };
  return ["first", "mid", "last"]
    .filter((key) => artifacts[key])
    .map(
      (key) => `<figure class="wbStill"><img src="${esc(artifacts[key])}" alt="${esc(labels[key])}" loading="lazy"><figcaption>${esc(labels[key])}</figcaption></figure>`,
    )
    .join("");
}

function artifactDownloads(job) {
  const a = job?.artifacts || {};
  const jobId = job?.id || "";
  const links = [
    downloadLink(a.blend, "下载可编辑 .blend", "scene.blend"),
    downloadLink(a.guide, "下载白模引导视频", "guide.mp4"),
    downloadLink(a.final, "下载最终成片", "final.mp4"),
    downloadLink(a.first, "下载首帧", "first.png"),
    downloadLink(a.last, "下载尾帧", "last.png"),
    downloadLink(a.mid, "下载中间帧", "mid.png"),
    downloadLink(a.script, "查看生成脚本", "script.py"),
    downloadLink(jobId ? artifactUrl(jobId, "attempt-01/script.py") : "", "", ""),
  ];
  return links.slice(0, -1).join("");
}

function renderAttempts(job) {
  const attempts = Array.isArray(job?.attempts) ? job.attempts : [];
  if (!attempts.length) return "";
  return attempts
    .map((attempt) => {
      const review = attempt.review || {};
      const issues = Array.isArray(review.issues) ? review.issues : [];
      const parts = [];
      if (attempt.summary) parts.push(`<p class="wbAttemptSummary">${esc(attempt.summary)}</p>`);
      if (issues.length) parts.push(`<ul class="wbIssues">${issues.map((item) => `<li>${esc(item)}</li>`).join("")}</ul>`);
      if (attempt.error) parts.push(`<p class="wbError">${esc(attempt.error)}</p>`);
      const files = [];
      if (attempt.artifacts?.script) files.push(downloadLink(attempt.artifacts.script, "程序"));
      if (attempt.artifacts?.first) files.push(downloadLink(attempt.artifacts.first, "首帧"));
      if (attempt.artifacts?.last) files.push(downloadLink(attempt.artifacts.last, "尾帧"));
      return `<li class="wbAttempt wbAttempt-${esc(attempt.status || "")}">
        <div class="wbAttemptHead"><strong>第 ${esc(attempt.n)} 轮</strong><span>${esc(ATTEMPT_LABELS[attempt.status] || attempt.status || "")}</span></div>
        ${parts.join("")}${files.length ? `<div class="wbAttemptLinks">${files.join("")}</div>` : ""}
      </li>`;
    })
    .join("");
}

function renderProgress(job) {
  if (!job) return "";
  const active = isWhiteboxActive(job);
  const last = lastEvent(job);
  const attemptCount = Array.isArray(job.attempts) ? job.attempts.length : 0;
  const parts = [
    `<div class="wbProgressHead"><span class="wbDot wbDot-${esc(job.status)}"></span><strong>${esc(whiteboxStageLabel(job))}</strong>`,
    `<span class="wbMeta">${esc(job.id)} · 尝试 ${attemptCount}/${esc(job.limits?.maxAttempts ?? "–")}</span></div>`,
  ];
  if (last?.message) parts.push(`<p class="wbProgressMessage">${esc(last.message)}</p>`);
  if (job.error) parts.push(`<p class="wbError" role="alert">${esc(job.error)}</p>`);
  if (job.video?.error && job.video.error !== job.error) parts.push(`<p class="wbError">${esc(job.video.error)}</p>`);
  if (active) {
    parts.push(
      `<div class="wbProgressRow"><small>正在后台执行，关闭窗口后可回来继续查看；每次尝试都会保存。</small><button type="button" data-wb-action="cancel" class="wbDanger">取消任务</button></div>`,
    );
  }
  return parts.join("");
}

function renderResult(job) {
  if (!job) {
    return `<div class="wbEmpty"><strong>还没有生成记录</strong><p>写一句镜头描述，点击“生成并出片”。白模只是空间底稿，最终画面由本机 AI 视频模型重新生成。</p></div>`;
  }
  const artifacts = job.artifacts || {};
  const videos = [];
  if (artifacts.guide) {
    videos.push(`<figure class="wbVideo"><video controls muted playsinline preload="metadata" src="${esc(artifacts.guide)}"></video><figcaption>5 秒白模引导视频（Blender 实际渲染）</figcaption></figure>`);
  }
  if (job.video?.status === "done" && artifacts.final) {
    videos.push(`<figure class="wbVideo wbFinal"><video controls playsinline preload="metadata" src="${esc(artifacts.final)}"></video><figcaption>最终 AI 成片（5 秒 · 本机模型）</figcaption></figure>`);
  } else if (isWhiteboxActive(job) && job.stage === "generate_video") {
    videos.push(`<div class="wbPending">白模已完成，正在等待本机视频模型返回成片。已有白模不会被删除。</div>`);
  }
  const warnings = [];
  if (job.status === "failed" && job.stage !== "generate_video") warnings.push("本次没有产出合格白模，因此没有提交视频模型；每轮脚本/预览和错误保留在下方，可重新生成。");
  if (job.status === "failed" && job.stage === "generate_video") warnings.push("白模已经保留；只有生成视频这一步失败或被阻止。修正后可用相同描述重试。");
  if (job.status === "cancelled") warnings.push("已取消。已完成的白模和尝试仍保留。");
  const errors = [...new Set([job.error, job.video?.error].filter((item) => typeof item === "string" && item.trim()))];
  const finalNote = job.status === "succeeded"
    ? `<p class="wbSuccessNote">成片与白模均已生成。下面同时保留两者，请对照检查是否仍是同一空间、人物数量和机位方向。</p>` : "";
  return `
    <div class="wbResultHead"><div><strong>${esc(job.source?.description || "导入的白模")}</strong><div class="wbMeta">${esc(formatTime(job.createdAt))}${job.source?.mode === "import" ? " · 导入 .blend" : ""}${job.source?.shot?.label ? " · " + esc(job.source.shot.label) : ""}</div></div></div>
    ${warnings.map((line) => `<p class="wbWarning" role="status">${esc(line)}</p>`).join("")}
    ${errors.map((line) => `<p class="wbError" role="alert">${esc(line)}</p>`).join("")}${finalNote}
    <div class="wbStills">${artifactImages(job)}</div>
    <div class="wbVideos">${videos.join("")}</div>
    <div class="wbDownloads">${artifactDownloads(job)}</div>
    <details class="wbAttemptDetails" ${job.status === "failed" ? "open" : ""}><summary>每轮尝试与复核 · ${Array.isArray(job.attempts) ? job.attempts.length : 0} 轮</summary><ol class="wbAttempts">${renderAttempts(job)}</ol></details>
    <div class="wbResultActions">
      ${job.status === "succeeded" ? `<button type="button" data-wb-action="retry" class="wbSecondary">用相同输入重新生成</button>` : ""}
      ${job.status === "failed" && job.stage === "generate_video" && job.currentAttempt ? `<button type="button" data-wb-action="retry-video" class="dark">只重新生成视频（复用白模）</button>` : ""}
      ${job.status === "cancelled" || (job.status === "failed" && job.stage !== "generate_video") ? `<button type="button" data-wb-action="retry" class="dark">重试</button>` : ""}
      ${!isWhiteboxActive(job) ? `<button type="button" data-wb-action="delete" class="wbDanger">删除此记录</button>` : ""}
    </div>`;
}

function renderHistory(jobs, currentId) {
  if (!jobs?.length) return `<p class="wbEmptySmall">暂无历史版本</p>`;
  return jobs
    .map(
      (job) => `<button type="button" class="wbHistoryItem ${job.id === currentId ? "active" : ""}" data-wb-action="select" data-job="${esc(job.id)}">
        <span class="wbDot wbDot-${esc(job.status)}"></span>
        <span class="wbHistoryText"><strong>${esc(job.source?.description || "导入 .blend").slice(0, 38)}</strong><small>${esc(formatTime(job.createdAt))} · ${esc(whiteboxStageLabel(job))}</small></span>
      </button>`,
    )
    .join("");
}

/**
 * @param {{
 *   api: Function,
 *   notify?: (message: string) => void,
 *   getShots?: () => Array<{key:string,label:string,text:string,aspect?:string}>,
 *   root?: Document,
 *   confirmFn?: ((message: string) => boolean) | null,
 *   runner?: any,
 *   getBoards?: () => any[],
 *   openRecipeBoard?: (boardId: string, focusNodeId?: string) => void,
 * }} options
 */
export function createWhiteboxUi({
  api,
  notify = (_message) => {},
  getShots = () => [],
  root = globalThis.document,
  confirmFn = null,
  runner = null,
  getBoards = () => [],
  openRecipeBoard = () => {},
}) {
  const listener = root?.defaultView || null;
  const timers = root?.defaultView || globalThis;
  const create = (tag) => root.createElement(tag);
  const state = {
    jobs: [],
    currentId: "",
    current: null,
    health: null,
    busy: false,
    timer: null,
    destroyed: false,
    error: "",
    shots: [],
    notified: new Set(),
    recipeBoardId: "",
    recipeTimer: null,
  };

  const dialog = create("dialog");
  dialog.id = "whiteboxDialog";
  dialog.className = "wbDialog";
  dialog.setAttribute("aria-labelledby", "whiteboxTitle");
  dialog.innerHTML = `
    <div class="wbShell">
      <header class="wbHeader">
        <div><h2 id="whiteboxTitle">AI 白模出片</h2><p>一句话 + 可选参考图 → Blender 建立真实白模 → 本机 AI 生成成片</p></div>
        <button type="button" class="wbClose" data-wb-action="close" aria-label="关闭白模出片">关闭</button>
      </header>
      <div class="wbBody">
        <section class="wbForm" aria-label="白模出片输入">
          <label class="wbField"><span>从当前画布分镜读取（可选）</span><select id="whiteboxShot"><option value="">直接输入描述（不绑定分镜）</option></select></label>
          <label class="wbField"><span>镜头描述 <em>必填</em></span><textarea id="whiteboxDescription" rows="4" placeholder="例如：一位女性从卧室门口走到床边停下，镜头缓慢推近"></textarea></label>
          <label class="wbField"><span>参考图（可选，最多 9 张）</span><input id="whiteboxRefs" type="file" accept="image/png,image/jpeg,image/webp,image/bmp" multiple><small>帮助 AI 按大形搭白模，也随成片参考图一起送给本机模型；不是照片级还原。</small></label>
          <div class="wbSpecRow"><span>首版规格</span><b>5 秒</b><b>单镜头</b><b>无声</b><b>16:9</b></div>
          <div class="wbFormActions"><button type="button" id="whiteboxGenerate" class="dark">生成并出片</button><span id="whiteboxHealth" class="wbHealth"></span></div>
          <details class="wbImport"><summary>已有 .blend？导入继续出片</summary><p>用独立后台 Blender 打开受管副本，不执行其中嵌入的脚本；需要文件里已有相机和可见网格。输出不会覆盖原文件。</p><input id="whiteboxBlend" type="file" accept=".blend"><button type="button" id="whiteboxImport" class="wbSecondary">导入并继续出片</button></details>
          <div id="whiteboxRecipe" class="wbRecipe" role="status" aria-live="polite"></div>
          <div id="whiteboxProgress" class="wbProgress" role="status" aria-live="polite"></div>
        </section>
        <section class="wbWorkspace" aria-label="白模出片结果">
          <div id="whiteboxResult" class="wbResult"></div>
          <aside class="wbHistoryPanel" aria-label="版本记录"><div class="wbSectionTitle"><strong>版本记录</strong><small>每次生成独立保留</small></div><div id="whiteboxHistory" class="wbHistory"></div></aside>
        </section>
      </div>
    </div>`;
  root.body.appendChild(dialog);
  const $ = (selector) => dialog.querySelector(selector);
  const descEl = $("#whiteboxDescription");
  const shotEl = $("#whiteboxShot");
  const refsEl = $("#whiteboxRefs");
  const blendEl = $("#whiteboxBlend");
  const generateEl = $("#whiteboxGenerate");
  const importEl = $("#whiteboxImport");
  const progressEl = $("#whiteboxProgress");
  const resultEl = $("#whiteboxResult");
  const historyEl = $("#whiteboxHistory");
  const healthEl = $("#whiteboxHealth");
  const recipeEl = $("#whiteboxRecipe");

  function stopTimer() {
    if (state.timer) clearTimeout(state.timer);
    state.timer = null;
  }

  function setBusy(busy) {
    state.busy = !!busy;
    generateEl.disabled = state.busy;
    importEl.disabled = state.busy;
    generateEl.textContent = state.busy ? "正在准备…" : "生成并出片";
  }

  function showError(error) {
    const message = error?.message || String(error || "请求失败");
    state.error = message;
    notify(message);
    progressEl.innerHTML += `<p class="wbError" role="alert">${esc(message)}</p>`;
  }

  function renderProgressView() {
    const job = state.current;
    progressEl.innerHTML = job
      ? renderProgress(job)
      : state.busy
        ? `<p class="wbProgressMessage">正在上传素材并创建任务…</p>`
        : "";
  }

  function recipeBoard() {
    let boards = [];
    try {
      boards = (getBoards() || []).filter((board) => board?.recipe);
    } catch {
      boards = [];
    }
    if (state.recipeBoardId) {
      const hit = boards.find((board) => (board.id || board.recipe.id) === state.recipeBoardId);
      if (hit) return hit;
    }
    const active = boards.find((board) => ["queued", "waiting", "running"].includes(board.recipe.status));
    if (active) {
      state.recipeBoardId = active.id || active.recipe.id;
      return active;
    }
    const latest = boards[boards.length - 1];
    if (latest) {
      state.recipeBoardId = latest.id || latest.recipe.id;
      return latest;
    }
    return null;
  }

  function renderRecipeView() {
    if (!recipeEl) return;
    const board = recipeBoard();
    recipeEl.innerHTML = board ? whiteboxRecipeProgressHtml(board) : "";
  }

  function startRecipeTimer() {
    if (state.recipeTimer) return;
    state.recipeTimer = timers.setInterval(renderRecipeView, 600);
  }

  function stopRecipeTimer() {
    if (!state.recipeTimer) return;
    timers.clearInterval(state.recipeTimer);
    state.recipeTimer = null;
  }

  function renderResultView() {
    resultEl.innerHTML = renderResult(state.current);
  }

  function renderHistoryView() {
    historyEl.innerHTML = (state.health ? renderHealth() : "") + renderHistory(state.jobs, state.currentId);
  }

  function renderHealth() {
    const h = state.health || {};
    const bits = [];
    bits.push(h.brain?.available ? `云端大脑 ${h.brain.model || "已配置"}` : "云端大脑未配置");
    bits.push(h.blender ? "Blender 可用" : "Blender 不可用");
    bits.push(h.studio?.available ? `Studio ${h.studio.version || "在线"}` : "Studio 未连接");
    return `<p class="wbHealthLine">${esc(bits.join(" · "))}</p>`;
  }

  function setCurrent(job) {
    state.current = job || null;
    state.currentId = job?.id || "";
    if (job?.id) {
      const index = state.jobs.findIndex((item) => item.id === job.id);
      if (index >= 0) state.jobs[index] = job;
      else state.jobs.unshift(job);
    }
    renderProgressView();
    renderResultView();
    renderHistoryView();
  }

  function maybeNotifyDone(job) {
    if (!job?.id || !isWhiteboxActive(job)) return;
    const key = `${job.id}:${job.status}`;
    if (state.notified.has(key)) return;
    state.notified.add(key);
    if (job.status === "succeeded") notify("白模与最终成片已生成");
    else if (job.status === "failed") notify("任务失败，已保留每一轮白模与错误");
    else if (job.status === "cancelled") notify("任务已取消");
  }

  async function fetchJob(jobId) {
    return api(`/prod/whitebox/jobs/${encodeURIComponent(jobId)}`);
  }

  function schedulePoll(jobId, delay = 1000) {
    stopTimer();
    state.timer = setTimeout(async () => {
      if (state.destroyed || state.currentId !== jobId) return;
      try {
        const job = await fetchJob(jobId);
        if (state.currentId !== jobId) return;
        // Detect transitions from the previous snapshot before replacing it.
        const wasActive = isWhiteboxActive(state.current);
        setCurrent(job);
        if (wasActive && !isWhiteboxActive(job)) maybeNotifyDone(job);
        if (isWhiteboxActive(job)) schedulePoll(jobId, 1000);
        else refreshJobs(true).catch(() => {});
      } catch (error) {
        if (state.currentId !== jobId) return;
        state.error = error?.message || String(error);
        if (state.current) {
          progressEl.innerHTML = renderProgress(state.current) + `<p class="wbError">暂时无法刷新任务，正在重试…</p>`;
        }
        schedulePoll(jobId, 1800);
      }
    }, delay);
  }

  async function selectJob(jobId) {
    if (!jobId) return;
    stopTimer();
    state.currentId = jobId;
    const cached = state.jobs.find((item) => item.id === jobId);
    if (cached) setCurrent(cached);
    try {
      const job = await fetchJob(jobId);
      if (state.currentId !== jobId) return;
      setCurrent(job);
      if (isWhiteboxActive(job)) schedulePoll(jobId, 600);
    } catch (error) {
      showError(error);
    }
  }

  async function refreshJobs(keepCurrent = true) {
    const res = await api("/prod/whitebox/jobs?limit=40");
    state.jobs = Array.isArray(res.jobs) ? res.jobs : [];
    if (!state.jobs.length) {
      if (!keepCurrent) setCurrent(null);
      renderHistoryView();
      return;
    }
    if (state.currentId) {
      const fresh = state.jobs.find((item) => item.id === state.currentId);
      if (fresh) setCurrent({ ...state.current, ...fresh });
    }
    if (!state.currentId) {
      const active = state.jobs.find(isWhiteboxActive);
      const initial = active || state.jobs[0];
      await selectJob(initial.id);
    } else {
      renderHistoryView();
    }
  }

  async function loadHealth() {
    try {
      state.health = await api("/prod/whitebox/health");
    } catch {
      state.health = null;
    }
    healthEl.textContent = state.health ? renderHealth().replace(/<[^>]*>/g, "") : "";
  }

  async function refreshAll() {
    await Promise.allSettled([loadHealth(), refreshJobs(true)]);
    renderRecipeView();
    if (state.current && isWhiteboxActive(state.current)) schedulePoll(state.current.id, 600);
  }

  function populateShots() {
    let shots = [];
    try {
      shots = (getShots() || []).filter((shot) => shot && shot.text);
    } catch {
      shots = [];
    }
    state.shots = shots;
    const previous = shotEl.value;
    shotEl.innerHTML =
      `<option value="">直接输入描述（不绑定分镜）</option>` +
      shots
        .map((shot, index) => `<option value="${esc(shot.key || index)}">${esc(shot.label || `分镜 ${index + 1}`)} · ${esc(String(shot.text).slice(0, 28))}</option>`)
        .join("");
    if (previous && shots.some((shot, i) => String(shot.key || i) === previous)) shotEl.value = previous;
  }

  function currentShot() {
    const key = shotEl.value;
    if (!key) return null;
    const shot = state.shots.find((item, index) => String(item.key || index) === key);
    return shot ? { key: shot.key || key, label: shot.label || "", text: shot.text || "" } : null;
  }

  async function startFromJob(job) {
    state.current = job;
    state.currentId = job.id || "";
    const existing = state.jobs.findIndex((item) => item.id === job.id);
    if (existing >= 0) state.jobs[existing] = job;
    else state.jobs.unshift(job);
    renderProgressView();
    renderResultView();
    renderHistoryView();
    if (isWhiteboxActive(job)) schedulePoll(job.id, 700);
  }

  async function doGenerate() {
    if (state.busy) return;
    const description = descEl.value.trim();
    if (!description) {
      descEl.focus();
      showError(new Error("请先填写镜头描述"));
      return;
    }
    if (!runner) return showError(new Error("白模配方编排器未连接"));
    const files = Array.from(refsEl.files || []);
    if (files.length > 9) return showError(new Error("参考图最多 9 张"));
    setBusy(true);
    state.error = "";
    progressEl.innerHTML = `<p class="wbProgressMessage">${files.length ? "正在上传参考图…" : "正在创建彩色白模节点图…"}</p>`;
    try {
      const refs = [];
      for (const file of files) {
        const form = new FormData();
        form.append("file", file);
        const uploaded = await api("/prod/whitebox/assets", form, "POST");
        const asset = uploaded?.asset || {};
        const id = asset.id || uploaded?.id || "";
        if (!id) throw new Error("参考图上传没有返回素材编号");
        refs.push({
          id,
          name: asset.name || file.name || "",
          path: uploaded?.path || asset.path || "",
          url: uploaded?.url || asset.url || "",
        });
      }
      const boardId = await runner.start({ description, refs }, { fromDialog: true });
      state.recipeBoardId = boardId || "";
      stopTimer();
      state.current = null;
      state.currentId = "";
      renderProgressView();
      renderResultView();
      renderHistoryView();
      renderRecipeView();
      refsEl.value = "";
      notify("已在后台创建彩色白模节点图 · 不切换当前画布");
    } catch (error) {
      showError(error);
    } finally {
      setBusy(false);
      renderRecipeView();
    }
  }

  async function doImport() {
    if (state.busy) return;
    const file = blendEl.files?.[0];
    if (!file) return showError(new Error("请选择一个 .blend 文件"));
    if (!runner) return showError(new Error("白模配方编排器未连接"));
    setBusy(true);
    progressEl.innerHTML = `<p class="wbProgressMessage">正在上传 .blend 并创建彩色白模节点图…</p>`;
    try {
      const form = new FormData();
      form.append("file", file);
      const uploaded = await api("/prod/whitebox/assets", form, "POST");
      const asset = uploaded?.asset || {};
      const id = asset.id || uploaded?.id || "";
      if (!id) throw new Error(".blend 上传没有返回素材编号");
      const boardId = await runner.start(
        {
          description: descEl.value.trim() || "导入 .blend 白模",
          refs: [],
          blend: {
            id,
            name: asset.name || file.name || "scene.blend",
            path: uploaded?.path || asset.path || "",
            url: uploaded?.url || asset.url || "",
          },
        },
        { fromDialog: true },
      );
      state.recipeBoardId = boardId || "";
      stopTimer();
      state.current = null;
      state.currentId = "";
      renderProgressView();
      renderResultView();
      renderHistoryView();
      renderRecipeView();
      blendEl.value = "";
      notify("已用 .blend 创建白模节点图 · 不切换当前画布");
    } catch (error) {
      showError(error);
    } finally {
      setBusy(false);
      renderRecipeView();
    }
  }

  async function doCancel() {
    if (!state.currentId) return;
    try {
      const job = await api(`/prod/whitebox/jobs/${encodeURIComponent(state.currentId)}/cancel`, {}, "POST");
      setCurrent(job);
      notify("已请求取消");
    } catch (error) {
      showError(error);
    }
  }

  async function doRetry() {
    if (!state.currentId || state.busy) return;
    setBusy(true);
    try {
      const job = await api(`/prod/whitebox/jobs/${encodeURIComponent(state.currentId)}/retry`, {}, "POST");
      await startFromJob(job);
    } catch (error) {
      showError(error);
    } finally {
      setBusy(false);
    }
  }

  async function doRetryVideo() {
    if (!state.currentId || state.busy) return;
    setBusy(true);
    try {
      const job = await api(`/prod/whitebox/jobs/${encodeURIComponent(state.currentId)}/retry-video`, {}, "POST");
      await startFromJob(job);
    } catch (error) {
      showError(error);
    } finally {
      setBusy(false);
    }
  }

  async function doDelete() {
    if (!state.currentId) return;
    const ask = confirmFn || ((message) => root.defaultView?.confirm ? root.defaultView.confirm(message) : true);
    if (!ask("删除这条白模出片记录及其所有产物？旧的其他记录不会受影响。")) return;
    try {
      await api(`/prod/whitebox/jobs/${encodeURIComponent(state.currentId)}`, undefined, "DELETE");
      state.jobs = state.jobs.filter((job) => job.id !== state.currentId);
      state.current = null;
      state.currentId = "";
      if (state.jobs.length) await selectJob(state.jobs[0].id);
      else {
        renderProgressView();
        renderResultView();
        renderHistoryView();
      }
      notify("已删除该记录");
    } catch (error) {
      showError(error);
    }
  }

  dialog.addEventListener("click", (event) => {
    const target = event.target instanceof Element ? event.target.closest("[data-wb-action]") : null;
    if (!target) return;
    const action = target.getAttribute("data-wb-action");
    if (action === "close") return dialog.close();
    if (action === "select") return selectJob(target.getAttribute("data-job") || "");
    if (action === "cancel") return doCancel();
    if (action === "retry") return doRetry();
    if (action === "retry-video") return doRetryVideo();
    if (action === "delete") return doDelete();
    if (action === "open-recipe") {
      const boardId = target.getAttribute("data-board") || "";
      const focus = target.getAttribute("data-focus") || "";
      try {
        openRecipeBoard(boardId, focus);
      } catch (error) {
        showError(error);
        return;
      }
      dialog.close();
      return;
    }
  });
  shotEl.addEventListener("change", () => {
    const shot = currentShot();
    if (shot?.text) descEl.value = shot.text;
  });
  generateEl.addEventListener("click", doGenerate);
  importEl.addEventListener("click", doImport);
  dialog.addEventListener("close", () => stopTimer());
  dialog.addEventListener("close", () => stopRecipeTimer());

  return {
    open() {
      populateShots();
      if (!dialog.open) dialog.showModal();
      startRecipeTimer();
      renderRecipeView();
      refreshAll().catch(showError);
    },
    close() {
      if (dialog.open) dialog.close();
    },
    refresh() {
      return refreshAll();
    },
    refreshRecipe() {
      renderRecipeView();
    },
    destroy() {
      state.destroyed = true;
      stopTimer();
      stopRecipeTimer();
      dialog.remove();
    },
  };
}

export { renderResult as whiteboxResultHtml, renderProgress as whiteboxProgressHtml };
