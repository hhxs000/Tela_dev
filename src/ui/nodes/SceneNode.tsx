// Scene card: heading, cast, blocks, and the footer that leads to the storyboard and the AI console.
import { NODE_H, boardNode, freeSpot, nodeKey } from '../../core/layout';
import type { NodeBox } from '../../core/types';
import { estimateSceneSeconds, isOverLimit, sceneSummary, shotsOf } from '../../core/selectors';
import { Icon } from '../chrome/icons';
import { IconBtn } from '../chrome/fields';
import { Popover, confirmDialog, pushModal } from '../chrome/Modal';
import { MenuItem, NodeFrame, revealOnCanvas } from '../canvas/CanvasView';
import { S, blockTypes, commit, commitLive, episode, flushLive, sceneNo } from '../state/store';
import { fmtSeconds } from '../lib/format';
import { openConsoleModal } from './ConsoleNode';
import { addBlockTo, BlockEditor, CastRow, SceneMeta, SceneTextFields } from './SceneParts';

export function SceneBody({ sceneId, page }: { sceneId: string; page?: boolean }) {
  const scene = S.project.value!.scenes[sceneId];
  if (!scene) return null;
  return (
    <>
      <SceneMeta scene={scene} />
      <CastRow scene={scene} />
      <SceneTextFields scene={scene} />
      <BlockEditor sceneId={sceneId} page={page} />
    </>
  );
}

export function SceneNode({ id, box }: { id: string; box: NodeBox }) {
  const key = nodeKey(id);
  const project = S.project.value!;
  const scene = project.scenes[key];
  const ep = episode.value!;
  if (!scene) return null;
  const no = sceneNo(project, key);
  const secs = estimateSceneSeconds(project, scene, blockTypes());
  const shots = shotsOf(project, scene);
  const over = shots.filter((s) => isOverLimit(project, s)).length;
  const boardOnCanvas = !!ep.layout.nodes[boardNode(key)];

  const openBoard = () => {
    const bid = boardNode(key);
    if (!ep.layout.nodes[bid]) {
      const spot = freeSpot(structuredClone(ep.layout), box.x + (box.w ?? 400) + 80, box.y, 780, NODE_H.board, bid);
      const nb: NodeBox = { x: spot.x, y: spot.y, w: 780 };
      commit([{ op: 'set_layout', episodeId: ep.id, nodes: { [bid]: nb } }]);
      revealOnCanvas(bid, nb);
    }
    S.selection.value = [bid];
  };

  const focusEdit = () =>
    pushModal({
      title: (
        <span class="row wrap">
          第 {no} 场{scene.title ? ` · ${scene.title}` : ''}
          <span class="muted small" style="fontWeight: 400">
            {scene.setting}景 · {scene.locationText || '未写地点'} · {scene.time}
          </span>
        </span>
      ),
      size: 'lg',
      render: (close) => ({
        body: <SceneBody sceneId={key} page />,
        foot: (
          <>
            <span class="muted small">Enter 加一块 · Tab 换类型 · Alt+↑↓ 移动 · 空块按退格删除</span>
            <span class="spacer" />
            <button class="btn btn-primary" onClick={close}>
              完成
            </button>
          </>
        ),
      }),
    });

  const removeScene = async () => {
    const ok = await confirmDialog({
      title: `删除第 ${no} 场？`,
      body: '这场戏的积木和分镜会一起删除，可用 Ctrl+Z 撤销。',
      okLabel: '删除这场戏',
      danger: true,
    });
    if (ok) commit([{ op: 'remove_scene', id: key }]);
  };

  return (
    <NodeFrame
      id={id}
      box={box}
      icon="film"
      summary={sceneSummary(project, scene)}
      title={
        <span class="scene-title">
          <span class="scene-no">第 {no} 场</span>
          <input
            class="node-title-input"
            value={scene.title}
            placeholder="起个名字…"
            onInput={(e) => commitLive(`scene:${key}:title`, [{ op: 'update_scene', id: key, patch: { title: (e.currentTarget as HTMLInputElement).value } }])}
            onBlur={() => flushLive()}
          />
        </span>
      }
      menu={
        <>
          <MenuItem icon="table" on={boardOnCanvas} onClick={openBoard}>
            分镜表（放到旁边）
          </MenuItem>
          <MenuItem icon="maximize" onClick={focusEdit}>
            展开专注编辑
          </MenuItem>
          <MenuItem icon="sparkle" onClick={() => openConsoleModal({ skill: 'scene_doctor', sceneId: key })}>
            AI 改写这场
          </MenuItem>
          <div class="menu-sep" />
          <MenuItem icon="trash" danger onClick={() => void removeScene()}>
            删除这场戏
          </MenuItem>
        </>
      }
      foot={
        <>
          <span class="meta">
            {shots.length ? `${shots.length} 镜 · ${fmtSeconds(secs)} 秒` : `约 ${fmtSeconds(secs)} 秒`}
            {over > 0 && <span class="badge bad">{over} 镜超时</span>}
          </span>
          <span class="spacer" />
          <IconBtn small icon="plus" title="加一块积木" onClick={() => addBlockTo(key, scene.blocks[scene.blocks.length - 1] ?? null)} />
          <IconBtn small icon="table" title="分镜表" active={boardOnCanvas} onClick={openBoard} />
          <Popover
            align="right"
            trigger={(open) => (
              <button class="icon-btn icon-btn-sm is-ai" title="AI" onClick={open}>
                <Icon name="sparkle" size={13} />
              </button>
            )}
          >
            {(close) => (
              <div class="menu">
                <div class="menu-label">让 AI 处理这场戏</div>
                <MenuItem icon="wand" onClick={() => (openConsoleModal({ skill: 'scene_doctor', sceneId: key }), close())}>
                  改写这场
                </MenuItem>
                <MenuItem icon="table" onClick={() => (openConsoleModal({ skill: 'breakdown', sceneId: key }), close())}>
                  拆分镜
                </MenuItem>
                <MenuItem icon="type" onClick={() => (openConsoleModal({ skill: 'prompt_writer', sceneId: key }), close())}>
                  写提示词
                </MenuItem>
              </div>
            )}
          </Popover>
        </>
      }
    >
      <SceneBody sceneId={key} />
    </NodeFrame>
  );
}
