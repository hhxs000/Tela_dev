// 「提示词模板」section of the 自定义中心: the t2v / i2v prompt templates with the placeholder
// chips and a live preview rendered against the project's first shot (composeShotPrompt).
import { useEffect, useMemo, useState } from 'preact/hooks';
import { composeShotPrompt } from '../../../core/prompts';
import { AutoGrow } from '../../chrome/fields';
import { toast } from '../../chrome/Toast';
import { blockTypes, S } from '../../state/store';
import { editCustom, Group, Row, SaveBtn, Section } from './shared';

const PLACEHOLDERS = ['size', 'sizeEn', 'angle', 'movement', 'visual', 'visualShort', 'dialogue', 'sfx', 'music', 'transition', 'aspect', 'duration', 'looks', 'cast', 'location', 'audio', 'negative', 'notes', 'refs'];

export function PromptsSection() {
  const tpl = S.custom.value.promptTemplates;
  const [draft, setDraft] = useState(() => ({ t2v: tpl.t2v, i2v: tpl.i2v }));
  // the saved templates are the truth: when they change elsewhere — or our own save lands — follow them
  useEffect(() => setDraft({ t2v: tpl.t2v, i2v: tpl.i2v }), [tpl.t2v, tpl.i2v]);
  const dirty = draft.t2v !== tpl.t2v || draft.i2v !== tpl.i2v;
  const project = S.project.value;
  const firstShot = useMemo(() => {
    if (!project) return null;
    for (const e of project.episodes) {
      for (const sceneId of e.scenes) {
        for (const shotId of project.scenes[sceneId]?.shots ?? []) {
          const shot = project.shots[shotId];
          if (shot) return shot;
        }
      }
    }
    return null;
  }, [project]);
  const preview = project && firstShot ? composeShotPrompt(project, firstShot, draft.t2v, blockTypes()) : null;
  return (
    <>
      <Section
        title="提示词模板"
        actions={<SaveBtn dirty={dirty} onClick={() => editCustom((c) => ({ ...c, promptTemplates: { ...draft } }), () => toast('提示词模板已保存'))} />}
      >
        <Group>
          <div class="set-block">
            <span class="field-label">文生视频（t2v）</span>
            <AutoGrow value={draft.t2v} minHeight={64} onInput={(v) => setDraft((d) => ({ ...d, t2v: v }))} />
          </div>
          <div class="set-block">
            <span class="field-label">图生视频（i2v，首帧参考）</span>
            <AutoGrow value={draft.i2v} minHeight={64} onInput={(v) => setDraft((d) => ({ ...d, i2v: v }))} />
          </div>
          <Row label="占位符" class="is-grow is-top">
            <div class="row wrap set-chips">
              {PLACEHOLDERS.map((p) => (
                <span key={p} class="chip">
                  {'{{'}
                  {p}
                  {'}}'}
                </span>
              ))}
            </div>
          </Row>
        </Group>
      </Section>
      <Section title="预览" sub="当前项目第一个镜头">
        <Group>
          <div class="set-pad">{preview !== null ? <div class="prompt-preview">{preview}</div> : <span class="set-label muted">当前项目还没有镜头；生成一个分镜后，这里会按模板实时出一条提示词。</span>}</div>
        </Group>
      </Section>
    </>
  );
}
