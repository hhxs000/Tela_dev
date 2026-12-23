// Which way 创作台 (the AI console) produces drafts, switchable at any time:
//   native — ZCode 对话（默认）: no Key; the console prepares one instruction the user pastes into
//            ZCode's own chat, and ZCode does the work with storydesk tools.
//   custom — 使用自配 API: the console calls the provider configured in 设置 → AI 服务 (Key needed).
// Stored as a local UI preference, never in project.json.
import { signal } from '@preact/signals';

export type AiMode = 'native' | 'custom';

const KEY = 'storydesk:ai-mode:v1';

function load(): AiMode {
  try {
    return localStorage.getItem(KEY) === 'custom' ? 'custom' : 'native';
  } catch {
    return 'native';
  }
}

export const aiMode = signal<AiMode>(load());

export function setAiMode(mode: AiMode): void {
  aiMode.value = mode;
  try {
    localStorage.setItem(KEY, mode);
  } catch {
    /* storage may be unavailable */
  }
}
