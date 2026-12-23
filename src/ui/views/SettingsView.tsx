// 自定义中心（设置）shell: the section nav (`.settings-nav`, in three groups) and the section switch
// (`.settings-body`). Each section lives in its own file under views/settings/ (ai, duration,
// blocks, vocab, prompts, frameworks, storage, about + their shared widgets); custom data persists
// through saveCustom, project duration through the set_settings op — see settings/shared.tsx.
import { useEffect, useState } from 'preact/hooks';
import { Icon } from '../chrome/icons';
import type { IconName } from '../chrome/icons';
import { AboutSection } from './settings/about';
import { AiSection } from './settings/ai';
import { BlocksSection } from './settings/blocks';
import { CanvasSection } from './settings/canvas';
import { ColumnsSection } from './settings/columns';
import { DurationSection, PresetsSection } from './settings/duration';
import { FrameworksSection } from './settings/frameworks';
import { PromptsSection } from './settings/prompts';
import { SnapshotsSection, StorageSection } from './settings/storage';
import { VocabSection } from './settings/vocab';

type SectionId = 'ai' | 'canvas' | 'duration' | 'presets' | 'columns' | 'blocks' | 'vocab' | 'prompts' | 'frameworks' | 'storage' | 'snapshots' | 'about';

/** the nav in three groups: the AI, everything that shapes a script or a storyboard, the rest */
const NAV: { title: string; items: { id: SectionId; label: string; icon: IconName }[] }[] = [
  { title: 'AI', items: [{ id: 'ai', label: 'AI 服务', icon: 'sparkle' }] },
  { title: '界面', items: [{ id: 'canvas', label: '画布', icon: 'layers' }] },
  {
    title: '时长与模板',
    items: [
      { id: 'duration', label: '本项目的时长', icon: 'clock' },
      { id: 'presets', label: '时长预设', icon: 'timer' },
      { id: 'columns', label: '分镜列', icon: 'columns' },
      { id: 'blocks', label: '积木类型', icon: 'blocks' },
      { id: 'vocab', label: '词表', icon: 'book' },
      { id: 'prompts', label: '提示词模板', icon: 'file-text' },
      { id: 'frameworks', label: '结构模板', icon: 'structure' },
    ],
  },
  {
    title: '存储与关于',
    items: [
      { id: 'storage', label: '存储', icon: 'storage' },
      { id: 'snapshots', label: '快照', icon: 'history' },
      { id: 'about', label: '关于', icon: 'info' },
    ],
  },
];

export function SettingsView() {
  const [section, setSection] = useState<SectionId>('ai');
  // all sections share one scroll container: switching sections must not leave it sideways
  useEffect(() => {
    const view = document.querySelector<HTMLElement>('.view');
    if (view) view.scrollLeft = 0;
  }, [section]);
  return (
    <div class="page page-wide">
      <div class="page-head">
        <h1 class="page-title">自定义中心</h1>
        <p class="page-desc">接口、时长与积木都按你的习惯来；自定义数据保存在本机，对所有项目生效。</p>
      </div>
      <div class="settings-layout">
        <nav class="settings-nav" aria-label="设置分区">
          {NAV.map((group) => (
            <div key={group.title} class="nav-group">
              <span class="nav-title">{group.title}</span>
              {group.items.map((s) => (
                <button key={s.id} type="button" class={section === s.id ? 'is-active' : ''} aria-current={section === s.id ? 'true' : undefined} onClick={() => setSection(s.id)}>
                  <Icon name={s.icon} size={16} stroke={1.7} />
                  {s.label}
                </button>
              ))}
            </div>
          ))}
        </nav>
        <div class="settings-body">
          {section === 'ai' && <AiSection />}
          {section === 'canvas' && <CanvasSection />}
          {section === 'duration' && <DurationSection />}
          {section === 'presets' && <PresetsSection />}
          {section === 'columns' && <ColumnsSection />}
          {section === 'blocks' && <BlocksSection />}
          {section === 'vocab' && <VocabSection />}
          {section === 'prompts' && <PromptsSection />}
          {section === 'frameworks' && <FrameworksSection />}
          {section === 'storage' && <StorageSection />}
          {section === 'snapshots' && <SnapshotsSection />}
          {section === 'about' && <AboutSection />}
        </div>
      </div>
    </div>
  );
}
