// Single source of truth for official Studio and Mie workflows.
// One entry describes everything the canvas and the adapters need:
//   - label / title / accepts : node titles, picker and inspector copy
//   - param / value           : which node parameter selects the workflow
//   - refs                    : how linked media become payload fields
//   - requires / limits       : reference gates before submitting
//   - restore                 : whether history can rebuild a board from it
// Adding an official workflow only needs one entry in WORKFLOW_GROUPS below.

export const WORKFLOW_GROUPS = [
  {
    id: "video",
    kind: "video",
    label: "Tela 视频",
    param: "video_submode",
    defaultValue: "standard",
    // Missing or unknown submodes resolve to the same default the card shows.
    payloadDefault: "standard",
    workflows: [
      {
        id: "standard",
        kind: "video",
        value: "standard",
        label: "文生 / 单图",
        title: "Tela 视频（文生 / 单图）",
        accepts: "可接 1 图 · 0 视频 · 0 音频参考",
        refs: { source: "images", fields: [["ref_image", 0]], rest: null },
        requires: [],
        limits: [
          {
            source: "images",
            max: 1,
            message: "文生 / 单图只接受 1 张参考图，多图请用多参合拍",
          },
        ],
        restore: true,
        restoreGuard: null,
      },
      {
        id: "multiref",
        kind: "video",
        value: "multiref",
        label: "多参合拍",
        title: "Tela 视频（多参合拍）",
        accepts: "可接 9 图 · 16 视频 · 16 音频参考",
        refs: { source: "all", fields: [], rest: { field: "ref_items", from: 0 } },
        requires: [],
        limits: [],
        restore: true,
        restoreGuard: null,
      },
      {
        id: "fl2va",
        kind: "video",
        value: "fl2va",
        label: "首尾帧",
        title: "Tela 视频（首尾帧）",
        accepts: "可接 2 图（首/尾帧）· 0 视频 · 0 音频参考",
        refs: {
          source: "images",
          fields: [
            ["first_frame", 0],
            ["last_frame", 1],
          ],
          rest: null,
        },
        requires: [{ fields: ["first_frame", "last_frame"], message: "请为 FL2VA 连接首帧图片" }],
        limits: [
          {
            source: "all",
            max: 2,
            message: "FL2VA 只接受首尾两帧，多张参考图请使用 Pika 4+2",
          },
        ],
        restore: true,
        restoreGuard: {
          when: "last_frame",
          requires: "first_frame",
          message: "仅尾帧任务请在 Studio 中复用",
        },
      },
      {
        id: "inpaint",
        kind: "video",
        value: "inpaint",
        label: "局部重绘",
        title: "Tela 视频（局部重绘）",
        accepts: "可接 6 图 · 1 视频 · 1 音频参考",
        refs: {
          source: "all",
          fields: [
            ["canvas_path", 0],
            ["mask_path", 1],
          ],
          rest: null,
        },
        requires: [],
        limits: [],
        restore: false,
        restoreGuard: null,
      },
      {
        id: "shots",
        kind: "video",
        value: "shots",
        label: "故事板",
        title: "Tela 视频（故事板）",
        accepts: "可接 9 图 · 16 视频 · 16 音频参考",
        refs: { source: "all", fields: [], rest: { field: "ref_items", from: 0 } },
        requires: [],
        limits: [],
        restore: false,
        restoreGuard: null,
      },
      {
        id: "extend",
        kind: "video",
        value: "extend",
        label: "视频续写",
        title: "Tela 视频（视频续写）",
        accepts: "可接 0 图 · 1 视频 · 0 音频参考",
        refs: { source: "videos", fields: [["extend_clip", 0]], rest: null },
        requires: [{ fields: ["extend_clip"], message: "视频续写需要接入 1 段已有视频" }],
        limits: [],
        restore: true,
        restoreGuard: null,
      },
      {
        id: "dub",
        kind: "video",
        value: "dub",
        label: "无损配音",
        title: "Tela 视频（无损配音）",
        accepts: "可接 0 图 · 1 视频 · 0 音频参考",
        refs: { source: "videos", fields: [["dub_video", 0]], rest: null },
        requires: [{ fields: ["dub_video"], message: "无损配音需要接入 1 段待配音视频" }],
        limits: [],
        restore: true,
        restoreGuard: null,
      },
      {
        id: "scene_ref",
        kind: "video",
        value: "scene_ref",
        label: "场景参考（首尾帧+视频）",
        title: "Tela 视频（场景参考）",
        accepts: "由场景接入：首尾帧 + 引导视频 + 原始人物/场景参考图",
        refs: null,
        requires: [],
        limits: [],
        restore: false,
        restoreGuard: null,
      },
    ],
  },
  {
    id: "image",
    kind: "image",
    label: "Tela 图片",
    param: "image_submode",
    defaultValue: "standard",
    payloadDefault: null,
    workflows: [
      {
        id: "standard",
        kind: "image",
        value: "standard",
        label: "文生 / 多图参考",
        title: "Tela 图片（文生 / 多图参考）",
        accepts: "可接 9 图 · 0 视频 · 0 音频参考",
        refs: { source: "images", fields: [], rest: { field: "ref_images", from: 0 } },
        requires: [],
        limits: [],
        restore: false,
        restoreGuard: null,
      },
      {
        id: "inpaint",
        kind: "image",
        value: "inpaint",
        label: "局部重绘 / FaceFix",
        title: "Tela 图片（局部重绘 / FaceFix）",
        accepts: "可接 9 图（1 原图 / 2 遮罩）· 0 视频 · 0 音频参考",
        refs: {
          source: "images",
          fields: [
            ["canvas_path", 0],
            ["mask_path", 1],
          ],
          rest: { field: "ref_images", from: 2 },
        },
        requires: [{ fields: ["canvas_path"], message: "局部重绘需要先接入待修改的原图" }],
        limits: [],
        restore: false,
        restoreGuard: null,
      },
    ],
  },
  {
    id: "mie",
    kind: null,
    label: "Mie 二阶段",
    param: null,
    defaultValue: null,
    payloadDefault: null,
    workflows: [
      {
        id: "preview",
        kind: "mie",
        value: null,
        label: "低清预览抽卡",
        title: "Mie 预览抽卡（低清预览）",
        accepts: "可接 9 图 · 0 视频 · 0 音频参考",
        refs: null,
        requires: [],
        limits: [],
        restore: false,
        restoreGuard: null,
      },
      {
        id: "refine",
        kind: "hd",
        value: null,
        label: "高清重建（二采）",
        title: "Mie 高清重建（二采）",
        accepts: "可接 0 图 · 1 条 Mie 预览 · 0 音频参考",
        refs: null,
        requires: [],
        limits: [],
        restore: false,
        restoreGuard: null,
      },
    ],
  },
];

const WORKFLOW_BY_GROUP = new Map(WORKFLOW_GROUPS.map((group) => [group.id, group]));
const WORKFLOW_GROUP_BY_KIND = new Map();
for (const group of WORKFLOW_GROUPS) {
  if (group.kind) WORKFLOW_GROUP_BY_KIND.set(group.kind, group);
  for (const workflow of group.workflows) {
    if (!group.kind) WORKFLOW_GROUP_BY_KIND.set(workflow.kind, group);
  }
}

export function workflowGroup(id) {
  return WORKFLOW_BY_GROUP.get(String(id)) || null;
}

export function workflowForKind(kind) {
  return WORKFLOW_GROUP_BY_KIND.get(kind) || null;
}

export function workflowForNode(node) {
  const group = workflowForKind(node?.k);
  if (!group) return null;
  if (!group.param) {
    return group.workflows.find((workflow) => workflow.kind === node.k) || group.workflows[0] || null;
  }
  const value = node.p?.[group.param] ?? group.defaultValue;
  return (
    group.workflows.find((workflow) => workflow.value === value) ||
    group.workflows.find((workflow) => workflow.value === group.defaultValue) ||
    group.workflows[0] ||
    null
  );
}

export function workflowTitle(node) {
  return workflowForNode(node)?.title || "";
}

export function workflowHint(node) {
  return workflowForNode(node)?.accepts || "";
}

// Workflow that shapes the outgoing payload. Missing or unknown values fall back
// to the group's wire default, which is not always the display default.
export function payloadWorkflowForNode(node) {
  const group = workflowForKind(node?.k);
  if (!group) return null;
  if (!group.param) {
    return group.workflows.find((workflow) => workflow.kind === node.k) || group.workflows[0] || null;
  }
  const value = node.p?.[group.param];
  const found = group.workflows.find((workflow) => workflow.value === value);
  if (found) return found;
  if (group.payloadDefault) {
    return group.workflows.find((workflow) => workflow.value === group.payloadDefault) || null;
  }
  return workflowForNode(node);
}

// Validation runs on the built payload, so resolve from payload values.
export function workflowForPayload(kind, payload = {}) {
  const group = workflowForKind(kind);
  if (!group) return null;
  if (!group.param) {
    return group.workflows.find((workflow) => workflow.kind === kind) || null;
  }
  const value = payload[group.param];
  return group.workflows.find((workflow) => workflow.value === value) || null;
}

// Allowed values for a node parameter, used by the inspector dropdown.
export function workflowValues(param) {
  for (const group of WORKFLOW_GROUPS) {
    if (group.param !== param) continue;
    return group.workflows.map((workflow) => workflow.value);
  }
  return [];
}

// Payload fields holding reference media, in declaration order.
export function workflowPayloadFields(workflow) {
  const spec = workflow?.refs;
  if (!spec) return [];
  return [
    ...spec.fields.map(([field]) => field),
    ...(spec.rest ? [spec.rest.field] : []),
  ];
}

// Union of every workflow-owned media field, derived from the same entries.
export function workflowMediaFields() {
  const fields = [];
  for (const group of WORKFLOW_GROUPS) {
    for (const workflow of group.workflows) {
      for (const field of workflowPayloadFields(workflow)) {
        if (!fields.includes(field)) fields.push(field);
      }
    }
  }
  return fields;
}

// Copy linked references into the payload fields declared by the workflow.
export function applyWorkflowRefs(payload, workflow, refs) {
  const spec = workflow?.refs;
  if (!spec) return payload;
  const list = refs?.[spec.source] || [];
  for (const [field, at] of spec.fields) {
    if (list[at]) payload[field] = list[at];
  }
  if (spec.rest) {
    const from = spec.rest.from || 0;
    const value = list.slice(from);
    if (value.length || (from === 0 && refs.all.length)) payload[spec.rest.field] = value;
  }
  return payload;
}

// Reference gates declared by the workflow, checked against built payload + counts.
export function validateWorkflowRefs(workflow, payload, counts = {}) {
  for (const rule of workflow?.requires || []) {
    if (!rule.fields.some((field) => payload[field])) return rule.message;
  }
  for (const rule of workflow?.limits || []) {
    if ((counts[rule.source] || 0) > rule.max) return rule.message;
  }
  return null;
}

// Payload field behind a failed requirement, so the canvas can point at it.
export function workflowMissingField(workflow, payload = {}) {
  for (const rule of workflow?.requires || []) {
    if (!rule.fields.some((field) => payload[field])) return rule.fields[0];
  }
  return null;
}

// History rebuild support. Returns the video workflow able to restore a board.
export function workflowForRestore(value) {
  const group = workflowGroup("video");
  if (!group) return null;
  const wanted = value || group.defaultValue;
  const workflow = group.workflows.find((item) => item.value === wanted) || null;
  return workflow?.restore ? workflow : null;
}

// Reference slots stripped from task params when rebuilding a board: the union
// of every restorable workflow, so stray fields never duplicate the new nodes.
export function workflowRestoreStripFields() {
  const fields = [];
  for (const group of WORKFLOW_GROUPS) {
    for (const workflow of group.workflows) {
      if (!workflow.restore) continue;
      for (const field of workflowPayloadFields(workflow)) {
        if (!fields.includes(field)) fields.push(field);
      }
    }
  }
  return fields;
}
