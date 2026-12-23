import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { StoryDeskApp } from './api';

test('publicConfig: the projects root reaches the panel with long path names (no Windows 8.3 short names)', () => {
  const base = mkdtempSync(join(tmpdir(), 'storydesk-api-'));
  try {
    // the displayed paths must exist for the 8.3 expansion to have a real target
    mkdirSync(join(base, 'ws', 'storydesk'), { recursive: true });
    mkdirSync(join(base, 'data'), { recursive: true });
    const app = new StoryDeskApp({ dataDir: join(base, 'data'), pluginRoot: base, workspace: join(base, 'ws') });
    const cfg = app.publicConfig();
    assert.ok(!cfg.projectsRoot.includes('~'), `projectsRoot shown to the panel has no 8.3 names: ${cfg.projectsRoot}`);
    assert.ok(cfg.projectsRoot.toLowerCase().endsWith('storydesk'), `root still points at the projects folder: ${cfg.projectsRoot}`);
    assert.ok(!cfg.dataDir.includes('~'), `dataDir shown to the panel has no 8.3 names: ${cfg.dataDir}`);
    // the raw root used for filesystem work is untouched
    assert.equal(app.projectsRoot(), join(app.paths.workspace, 'storydesk'));
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});
