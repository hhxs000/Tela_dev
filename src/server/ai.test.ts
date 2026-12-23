import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ApiError, StoryDeskApp } from './api';
import { AiError } from './ai';

/** Install a fetch stub that plays an OpenAI-compatible endpoint. Returns the requests it saw. */
function fakeProvider(respond: (body: unknown) => { status: number; body: unknown }): { requests: { url: string; body: Record<string, unknown> }[]; restore: () => void } {
  const requests: { url: string; body: Record<string, unknown> }[] = [];
  const original = globalThis.fetch;
  globalThis.fetch = (async (input: unknown, init?: { body?: string }) => {
    const url = String(input);
    const body = JSON.parse(init?.body ?? '{}') as Record<string, unknown>;
    requests.push({ url, body });
    const outcome = respond(body);
    return new Response(JSON.stringify(outcome.body), { status: outcome.status, headers: { 'content-type': 'application/json' } });
  }) as typeof fetch;
  return {
    requests,
    restore: () => {
      globalThis.fetch = original;
    },
  };
}

function completion(content: string): unknown {
  return { choices: [{ message: { role: 'assistant', content } }] };
}

const VALID_MODEL_ANSWER = `好的，我为这场戏补两个镜头。\n\`\`\`json\n{"summary":"补了一个 5 秒镜头","ops":[{"op":"add_shot","sceneId":"sc_sample01","shot":{"id":"sh_fake0001","duration":5,"size":"特写","visual":"镜头缓缓推向窗台的水杯"}}]}\n\`\`\`\n需要的话我可以继续。`;

function appWithProject(): { app: StoryDeskApp; cleanup: () => void } {
  const dir = mkdtempSync(join(tmpdir(), 'storydesk-ai-'));
  const app = new StoryDeskApp({
    dataDir: join(dir, 'data'),
    pluginRoot: dir,
    workspace: dir,
  });
  // a minimal in-memory project; no disk writes needed for the dry paths we exercise
  const project = {
    schema: 1 as const,
    id: 'p_test00001',
    title: '假供应商测试',
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    revision: 0,
    logline: '',
    genre: '',
    format: '短剧',
    settings: { presetId: 'wan22', maxShotSeconds: 5, speechRate: 4, padSeconds: 0.5, targetSeconds: 60, aspect: '16:9' },
    characters: {},
    locations: {},
    assets: {},
    scenes: { sc_sample01: { id: 'sc_sample01', title: '车内', setting: '内' as const, locationText: '出租车', time: '夜', tag: '', synopsis: '', cast: [], blocks: [{ id: 'b_act00001', type: 'action', text: '雨夜开车。' }], shots: [] } },
    shots: {},
    episodes: [{ id: 'ep_test0001', title: '第 1 集', synopsis: '', hook: '', scenes: ['sc_sample01'], layout: { nodes: {}, viewport: { x: 0, y: 0, zoom: 1 } } }],
  };
  writeFileSync(join(dir, 'project.json'), JSON.stringify(project), 'utf8');
  app.store.open(join(dir, 'project.json'));
  return {
    app,
    cleanup: () => {
      try {
        rmSync(dir, { recursive: true, force: true });
      } catch {
        /* best effort */
      }
    },
  };
}

test('ai.run parses a fenced {"summary", "ops"} answer through a fake provider', async () => {
  const { app, cleanup } = appWithProject();
  // give the fake provider a key so the local-key guard passes
  app.config.ai.providers[0].apiKey = 'test-key';
  const fake = fakeProvider(() => ({ status: 200, body: completion(VALID_MODEL_ANSWER) }));
  try {
    const envelope = (await app.handle('ai.run', { skill: 'breakdown' })) as {
      ok: true;
      result: { skill: string; summary: string; ops: unknown[]; raw: string };
    };
    assert.equal(envelope.ok, true);
    assert.equal(envelope.result.skill, 'breakdown');
    assert.match(envelope.result.summary, /5 秒镜头/);
    assert.equal(envelope.result.ops.length, 1);
    assert.equal((envelope.result.ops[0] as { op: string }).op, 'add_shot');
    assert.ok(envelope.result.raw.includes('```json'), 'raw kept for debugging');
    assert.match(fake.requests[0].url, /\/chat\/completions$/);
    assert.equal(fake.requests[0].body.model, 'glm-4.6');
    assert.equal(fake.requests[0].body.stream, false);
    assert.ok((fake.requests[0].body.messages as { role: string }[])[0].role === 'system');
  } finally {
    fake.restore();
    cleanup();
  }
});

test('ai.run never applies ops (the project stays untouched)', async () => {
  const { app, cleanup } = appWithProject();
  app.config.ai.providers[0].apiKey = 'test-key';
  const fake = fakeProvider(() => ({ status: 200, body: completion(VALID_MODEL_ANSWER) }));
  try {
    await app.handle('ai.run', { skill: 'breakdown' });
    assert.equal(app.store.activeProject!.shots['sh_fake0001'], undefined, 'no shot materialised server-side');
  } finally {
    fake.restore();
    cleanup();
  }
});

test('ai.run wraps provider failures in an ai error with status + snippet', async () => {
  const { app, cleanup } = appWithProject();
  app.config.ai.providers[0].apiKey = 'test-key';
  const fake = fakeProvider(() => ({ status: 429, body: { error: { message: 'rate limited, slow down please' } } }));
  try {
    await assert.rejects(
      app.handle('ai.run', { skill: 'audit' }),
      (error: unknown) => error instanceof ApiError && error.code === 'ai' && /HTTP 429/.test(error.message) && /rate limited/.test(error.message),
    );
  } finally {
    fake.restore();
    cleanup();
  }
});

test('ai.run rejects ops the project cannot accept and returns the raw output in detail', async () => {
  const { app, cleanup } = appWithProject();
  app.config.ai.providers[0].apiKey = 'test-key';
  const fake = fakeProvider(() => ({
    status: 200,
    body: completion('{"summary":"删一场不存在的戏","ops":[{"op":"remove_scene","id":"sc_missing01"}]}'),
  }));
  try {
    await assert.rejects(
      app.handle('ai.run', { skill: 'normalize', instruction: '把这段整理成剧本' }),
      (error: unknown) => error instanceof ApiError && error.code === 'ai' && /无法应用/.test(error.message) && error.detail?.includes('remove_scene'),
    );
  } finally {
    fake.restore();
    cleanup();
  }
});

test('ai.run falls back to a report for mixed skills whose answer has no JSON', async () => {
  const { app, cleanup } = appWithProject();
  app.config.ai.providers[0].apiKey = 'test-key';
  const fake = fakeProvider(() => ({
    status: 200,
    body: completion('这场戏的问题：进出场都拖沓。建议把开场动作块删掉。'),
  }));
  try {
    const envelope = (await app.handle('ai.run', { skill: 'scene_doctor' })) as {
      ok: true;
      result: { summary: string; report?: string };
    };
    assert.equal(envelope.ok, true);
    assert.ok(envelope.result.report?.includes('进出场都拖沓'));
  } finally {
    fake.restore();
    cleanup();
  }
});

test('AiError messages carry provider label and status', () => {
  const error = new AiError('「智谱 GLM」返回 HTTP 401：bad key', 401, 'bad key');
  assert.equal(error.status, 401);
  assert.match(error.message, /智谱 GLM/);
});
