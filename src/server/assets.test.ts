import assert from 'node:assert/strict';
import { test } from 'node:test';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { assetReadMeta, readAssetChunk, storeBytes, UploadManager } from './assets';
import type { Upload } from './assets';

function scratchProjectDir(): { dir: string; cleanup: () => void } {
  const dir = mkdtempSync(join(tmpdir(), 'storydesk-assets-test-'));
  return { dir, cleanup: () => rmSync(dir, { recursive: true, force: true }) };
}

/** The in-progress map is private; the test only needs to age one session past the TTL. */
function uploadsOf(mgr: UploadManager): Map<string, Upload> {
  return (mgr as unknown as { uploads: Map<string, Upload> }).uploads;
}

test('sweep drops uploads older than a day and unlinks their tmp files', () => {
  const { dir, cleanup } = scratchProjectDir();
  try {
    const mgr = new UploadManager();
    const staleId = mgr.begin(dir, 'note.md', 100);
    const freshId = mgr.begin(dir, 'note.md', 100);
    const stale = uploadsOf(mgr).get(staleId)!;
    writeFileSync(stale.tmpPath, 'partial');
    stale.startedAt = Date.now() - 25 * 60 * 60 * 1000; // 25 h ago

    const nextId = mgr.begin(dir, 'note.md', 0); // any access runs the sweep
    assert.equal(uploadsOf(mgr).has(staleId), false, 'stale session is gone');
    assert.equal(existsSync(stale.tmpPath), false, 'stale tmp file is unlinked');
    assert.ok(uploadsOf(mgr).has(freshId), 'fresh session survives');
    assert.ok(uploadsOf(mgr).has(nextId), 'new session survives');
    assert.throws(() => mgr.chunk(staleId, 0, 'aGk='), /上传会话不存在或已过期/);
  } finally {
    cleanup();
  }
});

test('sweep tolerates a stale session whose tmp file is already missing', () => {
  const { dir, cleanup } = scratchProjectDir();
  try {
    const mgr = new UploadManager();
    const id = mgr.begin(dir, 'note.md', 0);
    uploadsOf(mgr).get(id)!.startedAt = Date.now() - 25 * 60 * 60 * 1000;
    mgr.begin(dir, 'note.md', 0); // must not throw even though the tmp file never existed
    assert.equal(uploadsOf(mgr).has(id), false);
  } finally {
    cleanup();
  }
});

test('chunked read-back reassembles a multi-chunk asset byte-for-byte', () => {
  const { dir, cleanup } = scratchProjectDir();
  try {
    const bytes = new Uint8Array(600 * 1024);
    for (let i = 0; i < bytes.length; i++) bytes[i] = i % 251;
    const { asset } = storeBytes(dir, 'big.png', bytes, 'a_chunktest');
    assert.deepEqual(assetReadMeta(dir, asset), { size: bytes.length, tooLarge: false });

    const parts: Buffer[] = [];
    let offset = 0;
    let calls = 0;
    for (;;) {
      const chunk = readAssetChunk(dir, asset, offset);
      calls += 1;
      parts.push(Buffer.from(chunk.dataBase64, 'base64'));
      assert.ok(Buffer.byteLength(chunk.dataBase64, 'base64') <= 256 * 1024, 'each chunk stays small');
      if (chunk.done) break;
      assert.ok(chunk.nextOffset > offset, 'offset advances');
      offset = chunk.nextOffset;
    }
    assert.ok(calls >= 3, 'transferred in several chunks');
    assert.deepEqual(new Uint8Array(Buffer.concat(parts)), bytes);
  } finally {
    cleanup();
  }
});

test('chunked read-back handles empty and out-of-range offsets', () => {
  const { dir, cleanup } = scratchProjectDir();
  try {
    const { asset } = storeBytes(dir, 'empty.txt', new Uint8Array(0), 'a_empty');
    assert.deepEqual(assetReadMeta(dir, asset), { size: 0, tooLarge: false });
    assert.deepEqual(readAssetChunk(dir, asset, 0), { dataBase64: '', nextOffset: 0, done: true, size: 0 });
    const past = readAssetChunk(dir, asset, 999);
    assert.equal(past.dataBase64, '');
    assert.equal(past.done, true);
  } finally {
    cleanup();
  }
});
