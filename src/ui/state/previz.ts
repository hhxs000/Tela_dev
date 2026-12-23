// 预演台 state: server-side previz tasks and the hand-off to the ZCode conversation
// (ui/message with a copy-instruction fallback).
import { signal } from '@preact/signals';
import type { Project } from '../../core/types';
import type { PrevizTask } from '../../core/previz';
import { toast } from '../chrome/Toast';
import { call } from '../lib/transport';
import { S } from './state';

/** Every previz task of the active project (newest last), polled from the server. */
export const previzTasks = signal<PrevizTask[]>([]);
/** How the instruction for a task was handed to ZCode: sending / sent / manual (copy + paste). */
export const previzHandoffs = signal<Record<string, { state: 'sending' | 'sent' | 'manual'; text: string }>>({});

let timer: ReturnType<typeof setInterval> | null = null;

export function startPrevizSync(): void {
  if (timer) return;
  timer = setInterval(() => {
    if (document.visibilityState === 'visible' && S.project.value) void refreshPrevizTasks();
  }, 1500);
  void refreshPrevizTasks();
}

export async function refreshPrevizTasks(): Promise<void> {
  if (!S.project.value) return;
  try {
    const res = await call<{ tasks: PrevizTask[] }>('previz.tasks.list');
    previzTasks.value = res.tasks ?? [];
  } catch {
    /* transient network error: keep the last known tasks until the next poll */
  }
}

/** The instruction sent to ZCode for one task. */
export function previzInstruction(task: PrevizTask, project: Project): string {
  const scene = project.scenes[task.sceneId];
  const ep = project.episodes.find((e) => e.scenes.includes(task.sceneId));
  const sceneNo = ep ? ep.scenes.indexOf(task.sceneId) + 1 : 0;
  const nos = task.shotIds.map((id) => {
    const idx = scene ? scene.shots.indexOf(id) : -1;
    return idx >= 0 ? `${sceneNo}-${idx + 1}` : id;
  });
  const where = scene ? `第 ${sceneNo} 场${scene.title ? `「${scene.title}」` : ''}${scene.locationText ? `（${scene.locationText}）` : ''}` : `场次 ${task.sceneId}`;
  return [
    `请处理 StoryDesk 预演任务 ${task.id}：${where}，为镜头 ${nos.join('、')} 生成白模预演。`,
    `先调用 storydesk 的 previz_requests 读取任务与镜头描述；同场共用一套白模空间，逐镜按描述生成机位运动与人物调度，首尾帧 PNG（1280×720）和预演视频 MP4（960×540 / 24fps，时长取镜头 duration）写到工程内 previz/${task.sceneId}/；每完成一镜写 storydesk.previz@1 清单并调用 import_previz 写回，进度 / 失败用 update_previz_request 报告。`,
  ].join('\n');
}

function setHandoff(taskId: string, value: { state: 'sending' | 'sent' | 'manual'; text: string }): void {
  previzHandoffs.value = { ...previzHandoffs.value, [taskId]: value };
}

/** Send the task instruction to the ZCode conversation; falls back to copy-paste when the host cannot. */
export async function sendPrevizInstruction(task: PrevizTask): Promise<void> {
  const project = S.project.value;
  if (!project) return;
  const text = previzInstruction(task, project);
  setHandoff(task.id, { state: 'sending', text });
  let ok = false;
  try {
    ok = S.transport ? await S.transport.sendMessage(text) : false;
  } catch {
    ok = false;
  }
  setHandoff(task.id, { state: ok ? 'sent' : 'manual', text });
  if (ok) toast('已把预演任务发给 ZCode，等它建模渲染（进度会显示在卡片上）');
  else toast('没能自动发到对话：点卡片上的「复制指令」，粘贴到右下角对话发送');
}

export async function copyPrevizInstruction(task: PrevizTask): Promise<void> {
  const project = S.project.value;
  if (!project) return;
  const text = previzInstruction(task, project);
  setHandoff(task.id, { state: 'manual', text });
  try {
    await navigator.clipboard.writeText(text);
    toast('已复制指令，粘贴到右下角 ZCode 对话发送');
  } catch {
    toast('复制失败，请手动复制指令');
  }
}

/** Create a pending task for these shots and hand it to ZCode. */
export async function createPrevizTask(sceneId: string, shotIds: string[]): Promise<PrevizTask | null> {
  try {
    const res = await call<{ task: PrevizTask | null; tasks: PrevizTask[]; skipped: string[] }>('previz.task.create', { sceneId, shotIds });
    previzTasks.value = res.tasks ?? [];
    if (res.task) {
      void sendPrevizInstruction(res.task);
      return res.task;
    }
    if (res.skipped?.length) toast('这些镜头已经在排队或生成中了');
    return null;
  } catch (e) {
    toast(e instanceof Error ? e.message : String(e), 'err');
    return null;
  }
}

export async function cancelPrevizTask(id: string): Promise<void> {
  try {
    const res = await call<{ tasks: PrevizTask[] }>('previz.task.cancel', { id });
    previzTasks.value = res.tasks ?? [];
  } catch (e) {
    toast(e instanceof Error ? e.message : String(e), 'err');
  }
}
