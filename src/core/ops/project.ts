// Project-level ops: set_project (title / logline / genre / format) and set_settings (duration and
// aspect settings, clamped against the project cap; a preset id resolves against the caller's presets).
import { round1 } from '../selectors';
import { MAX_SHOT_SECONDS, MIN_SHOT_SECONDS } from '../types';
import type { SettingsPatch } from '../types';
import { clamp, num, str } from './shared';
import type { OpContext } from './shared';

export function setProject(o: Record<string, unknown>, index: number, ctx: OpContext): void {
  const { p, changes } = ctx;
  const patch = (o.patch ?? {}) as Record<string, unknown>;
  for (const key of ['title', 'logline', 'genre', 'format'] as const) {
    if (patch[key] != null) p[key] = str(patch[key]);
  }
  changes.push('更新了项目信息');
}

export function setSettings(o: Record<string, unknown>, index: number, ctx: OpContext): void {
  const { p, changes, presets } = ctx;
  const patch = (o.patch ?? {}) as SettingsPatch;
  if (patch.presetId != null) {
    p.settings.presetId = str(patch.presetId);
    const preset = presets.find((x) => x.id === patch.presetId);
    if (preset && patch.maxShotSeconds == null) p.settings.maxShotSeconds = preset.seconds;
  }
  if (patch.maxShotSeconds != null) {
    p.settings.maxShotSeconds = round1(clamp(num(patch.maxShotSeconds) || p.settings.maxShotSeconds, MIN_SHOT_SECONDS, MAX_SHOT_SECONDS));
    p.settings.presetId = 'custom';
  }
  if (patch.speechRate != null) p.settings.speechRate = round1(clamp(num(patch.speechRate) || 4, 1, 12));
  if (patch.padSeconds != null) p.settings.padSeconds = round1(clamp(num(patch.padSeconds) || 0, 0, 5));
  if (patch.targetSeconds != null) p.settings.targetSeconds = round1(Math.max(0, num(patch.targetSeconds) || 0));
  if (patch.aspect != null) p.settings.aspect = str(patch.aspect);
  changes.push('更新了时长与画幅设置');
}
