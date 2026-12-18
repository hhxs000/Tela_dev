// M1-001 存储可靠性回归（Agent E）
// 覆盖：加载分级、写入保护、损坏存档不覆盖、原始字符串导出、旧版兼容与容量失败。
// 仅使用 node:test，不引入新依赖；不修改产品模块与既有测试。
import test from "node:test";
import assert from "node:assert/strict";

import {
  BoardArchive,
  LOAD_STATUS,
  RECOVERY_KEY,
  STORAGE_KEY,
  inspectBoardArchive,
  isWriteProtected,
  loadBoardArchive,
  normalizeBoardArchive,
  readRawArchive,
  validateBoardArchive,
  writeBoards,
} from "../../js/persistence.js";

// 可观测的内存 storage：统计调用次数，并保留原始字符串以便逐字节核对。
function createMemoryStorage(initial = {}) {
  const data = new Map(Object.entries(initial));
  const calls = { getItem: 0, setItem: 0, removeItem: 0 };
  const storage = {
    data,
    calls,
    getItem(key) {
      calls.getItem += 1;
      return data.has(key) ? data.get(key) : null;
    },
    setItem(key, value) {
      calls.setItem += 1;
      data.set(key, String(value));
    },
    removeItem(key) {
      calls.removeItem += 1;
      data.delete(key);
    },
    key(index) {
      return [...data.keys()][index] ?? null;
    },
    get length() {
      return data.size;
    },
  };
  return storage;
}

function validDb() {
  return {
    index: 1,
    boards: [
      {
        title: "视频画布",
        z: 1,
        x: 0,
        y: 0,
        artifacts: [],
        nodes: [
          { id: "a1", k: "text", x: 0, y: 0, links: [], p: {} },
          { id: "b2", k: "video", x: 455, y: 0, links: ["a1"], p: { aspect: "16:9" } },
        ],
      },
      {
        title: "图片画布",
        z: 1,
        x: 0,
        y: 0,
        artifacts: [],
        nodes: [{ id: "c3", k: "image", x: 0, y: 0, links: [], p: {} }],
      },
    ],
  };
}

function assertUntouched(storage, raw) {
  assert.equal(storage.calls.setItem, 0, "保护态不得调用 setItem");
  assert.equal(storage.calls.removeItem, 0, "保护态不得删除原键");
  const stored = storage.data.get(STORAGE_KEY);
  assert.equal(stored, raw, "原键必须逐字符保持不变");
  assert.equal(stored.length, raw.length);
  assert.equal(
    Buffer.from(stored, "utf8").equals(Buffer.from(raw, "utf8")),
    true,
    "原键必须逐字节保持不变",
  );
}

// 场景 1：首次启动，键不存在 → EMPTY（唯一允许的缺失态）
test("场景 01：首次启动无键为 EMPTY，且允许首次写入", () => {
  const storage = createMemoryStorage();
  const archive = new BoardArchive(storage);

  assert.equal(archive.status, LOAD_STATUS.EMPTY);
  assert.equal(archive.protected, false);
  assert.equal(archive.db, null);
  assert.equal(archive.raw, null);
  assert.equal(archive.exportRaw(), null);
  assert.equal(isWriteProtected(LOAD_STATUS.EMPTY), false);

  // getItem 返回 undefined 同样视为键不存在。
  const undefinedStorage = { getItem: () => undefined, setItem() {} };
  assert.equal(readRawArchive(undefinedStorage).raw, null);
  assert.equal(inspectBoardArchive(undefined).status, LOAD_STATUS.EMPTY);

  const save = archive.save(validDb());
  assert.equal(save.ok, true);
  assert.equal(save.status, LOAD_STATUS.VALID);
});

// 场景 2：正常有效画布 → VALID，默认不进入保护态
test("场景 02：正常有效画布为 VALID，结构完整无修复项", () => {
  const db = validDb();
  const storage = createMemoryStorage({ [STORAGE_KEY]: JSON.stringify(db) });
  const archive = new BoardArchive(storage);

  assert.equal(archive.status, LOAD_STATUS.VALID);
  assert.equal(archive.protected, false);
  assert.deepEqual(archive.issues, []);
  assert.equal(archive.db.index, 1);
  assert.equal(archive.db.boards.length, 2);
  assert.deepEqual(archive.db, db);
  assert.equal(archive.raw, JSON.stringify(db));
});

// 场景 3：旧版本合法画布 → 仍为 VALID，缺失字段被修复并记录 issues
test("场景 03：旧版本合法画布为 VALID，修复项记录到 issues 而不拦截", () => {
  const legacy = {
    boards: [
      {
        title: "旧画布",
        nodes: [
          { id: "n1", k: "text" },
          { id: "n2", k: "video", links: ["n1", "gone", "n1"] },
        ],
      },
    ],
    legacyTopLevel: { keep: true },
  };
  const storage = createMemoryStorage({ [STORAGE_KEY]: JSON.stringify(legacy) });
  const archive = new BoardArchive(storage);

  assert.equal(archive.status, LOAD_STATUS.VALID);
  assert.equal(archive.protected, false);
  assert.equal(archive.db.index, 0);
  assert.equal(archive.db.legacyTopLevel.keep, true);
  assert.equal(archive.db.boards[0].z, 1);
  assert.equal(archive.db.boards[0].x, 0);
  assert.equal(archive.db.boards[0].y, 0);
  assert.deepEqual(archive.db.boards[0].nodes[0].links, []);
  assert.deepEqual(archive.db.boards[0].nodes[0].p, {});
  assert.deepEqual(archive.db.boards[0].nodes[1].links, ["n1"]);
  assert.ok(archive.issues.includes("index-normalized"));
  assert.ok(archive.issues.includes("board-0.node-1.links.dangling"));

  // VALID 不隐式回写；显式保存才写。
  assert.equal(storage.calls.setItem, 0);
  assert.equal(archive.save(archive.db).ok, true);
});

// 场景 4：空字符串 / 纯空白 → INVALID_JSON（绝不能当首次启动）
test("场景 04：空字符串与纯空白必须是 INVALID_JSON 并进入保护态", () => {
  for (const raw of ["", "   ", "\n\t \r\n"]) {
    const storage = createMemoryStorage({ [STORAGE_KEY]: raw });
    const archive = new BoardArchive(storage);

    assert.equal(archive.status, LOAD_STATUS.INVALID_JSON, JSON.stringify(raw));
    assert.equal(archive.protected, true);
    assert.equal(archive.db, null);
    assert.equal(archive.raw, raw);
    assert.equal(archive.exportRaw(), raw);

    const save = archive.save(validDb());
    assert.equal(save.ok, false);
    assert.equal(save.reason, "PROTECTED");
    assert.equal(save.status, LOAD_STATUS.INVALID_JSON);
    assert.equal(save.error.reason, "PROTECTED");

    const viaWrite = writeBoards(storage, validDb());
    assert.equal(viaWrite.ok, false);
    assert.equal(viaWrite.reason, "PROTECTED");

    assertUntouched(storage, raw);
  }
});

// 场景 5：截断 JSON → INVALID_JSON
test("场景 05：截断 JSON 为 INVALID_JSON，原始片段可原样导出", () => {
  const raw = '{"index":0,"boards":[{"title":"测试",  "nodes":[{"id":"a",';
  const storage = createMemoryStorage({ [STORAGE_KEY]: raw });
  const archive = new BoardArchive(storage);

  assert.equal(archive.status, LOAD_STATUS.INVALID_JSON);
  assert.equal(archive.protected, true);
  assert.equal(archive.exportRaw(), raw);
  assert.equal(archive.save(validDb()).reason, "PROTECTED");
  assertUntouched(storage, raw);
});

// 场景 6：JSON null → INVALID_STRUCTURE
test("场景 06：顶层 JSON null 为 INVALID_STRUCTURE 并保护原键", () => {
  const storage = createMemoryStorage({ [STORAGE_KEY]: "null" });
  const archive = new BoardArchive(storage);

  assert.equal(archive.status, LOAD_STATUS.INVALID_STRUCTURE);
  assert.equal(archive.protected, true);
  assert.equal(archive.db, null);
  assert.equal(archive.exportRaw(), "null");
  assert.ok(archive.issues.includes("root-not-object"));
  assert.equal(archive.save(validDb()).reason, "PROTECTED");
  assert.equal(writeBoards(storage, validDb()).reason, "PROTECTED");
  assertUntouched(storage, "null");
});

// 场景 7：错误顶层对象（数组 / 标量 / 字符串）
test("场景 07：错误顶层对象（数组、标量、字符串）为 INVALID_STRUCTURE", () => {
  for (const raw of ["[]", "0", "true", '"text"', "{}"]) {
    const storage = createMemoryStorage({ [STORAGE_KEY]: raw });
    const archive = new BoardArchive(storage);

    assert.equal(archive.status, LOAD_STATUS.INVALID_STRUCTURE, raw);
    assert.equal(archive.protected, true);
    assert.equal(archive.exportRaw(), raw);
    assert.equal(archive.save(validDb()).reason, "PROTECTED");
    assertUntouched(storage, raw);
  }
});

// 场景 8：boards 字段异常
test("场景 08：boards 缺失或非数组为 INVALID_STRUCTURE", () => {
  for (const bad of [
    { index: 0 },
    { index: 0, boards: {} },
    { index: 0, boards: "boards" },
    { index: 0, boards: 3 },
  ]) {
    const raw = JSON.stringify(bad);
    const storage = createMemoryStorage({ [STORAGE_KEY]: raw });
    const archive = new BoardArchive(storage);

    assert.equal(archive.status, LOAD_STATUS.INVALID_STRUCTURE, raw);
    assert.ok(archive.issues.includes("boards-not-array"), raw);
    assert.equal(archive.save(validDb()).reason, "PROTECTED");
    assertUntouched(storage, raw);
  }
});

// 场景 9：nodes 字段异常（缺 nodes / 节点非对象 / id / k / links / p）
test("场景 09：nodes 及节点字段异常为 INVALID_STRUCTURE", () => {
  const cases = [
    { bad: { index: 0, boards: [{ title: "t" }] }, issue: "board-0-nodes-not-array" },
    { bad: { index: 0, boards: [{ title: "t", nodes: {} }] }, issue: "board-0-nodes-not-array" },
    { bad: { index: 0, boards: [{ title: "t", nodes: [null] }] }, issue: "board-0-node-0-not-object" },
    {
      bad: { index: 0, boards: [{ title: "t", nodes: [{ k: "text" }] }] },
      issue: "board-0-node-0-id-missing",
    },
    {
      bad: { index: 0, boards: [{ title: "t", nodes: [{ id: "a" }] }] },
      issue: "board-0-node-0-kind-missing",
    },
    {
      bad: {
        index: 0,
        boards: [{ title: "t", nodes: [{ id: "a", k: "text" }, { id: "a", k: "file" }] }],
      },
      issue: "board-0-node-1-id-duplicate",
    },
    {
      bad: { index: 0, boards: [{ title: "t", nodes: [{ id: "a", k: "text", links: "b" }] }] },
      issue: "board-0-node-0-links-not-array",
    },
    {
      bad: { index: 0, boards: [{ title: "t", nodes: [{ id: "a", k: "text", p: 3 }] }] },
      issue: "board-0-node-0-p-not-object",
    },
  ];
  for (const { bad, issue } of cases) {
    const raw = JSON.stringify(bad);
    const storage = createMemoryStorage({ [STORAGE_KEY]: raw });
    const archive = new BoardArchive(storage);

    assert.equal(archive.status, LOAD_STATUS.INVALID_STRUCTURE, raw);
    assert.ok(archive.issues.includes(issue), `${raw} -> ${archive.issues.join(",")}`);
    assert.equal(archive.save(validDb()).reason, "PROTECTED");
    assertUntouched(storage, raw);
  }
});

// 场景 10：当前索引异常 → 钳制到合法范围，仍为 VALID
test("场景 10：index 越界/非整数/缺失被钳制，画布仍为 VALID", () => {
  const boards = [
    { title: "a", z: 1, x: 0, y: 0, nodes: [] },
    { title: "b", z: 1, x: 0, y: 0, nodes: [] },
    { title: "c", z: 1, x: 0, y: 0, nodes: [] },
  ];
  const cases = [
    [99, 2],
    [-5, 0],
    [1.9, 1],
    [1, 1],
    ["1", 1],
    ["abc", 0],
    [null, 0],
  ];
  for (const [index, expected] of cases) {
    const raw = JSON.stringify({ index, boards });
    const storage = createMemoryStorage({ [STORAGE_KEY]: raw });
    const archive = new BoardArchive(storage);

    assert.equal(archive.status, LOAD_STATUS.VALID, `index=${index}`);
    assert.equal(archive.protected, false);
    assert.equal(archive.db.index, expected, `index=${index}`);
    if (index !== expected) {
      assert.ok(archive.issues.includes("index-normalized"), `index=${index}`);
    }
  }

  // index 缺失同样钳制到 0。
  const missing = normalizeBoardArchive({ boards });
  assert.equal(missing.db.index, 0);
  assert.ok(missing.issues.includes("index-normalized"));
});

// 场景 11：读取 storage 抛异常 → READ_FAILED，绝不写
test("场景 11：getItem 抛异常为 READ_FAILED，save/writeBoards 均不写", () => {
  const storage = {
    calls: 0,
    getItem() {
      throw new Error("SecurityError");
    },
    setItem() {
      this.calls += 1;
    },
  };
  const archive = new BoardArchive(storage);

  assert.equal(archive.status, LOAD_STATUS.READ_FAILED);
  assert.equal(archive.protected, true);
  assert.equal(archive.db, null);
  assert.equal(archive.exportRaw(), null);

  const save = archive.save(validDb());
  assert.equal(save.ok, false);
  assert.equal(save.reason, "PROTECTED");
  assert.equal(save.status, LOAD_STATUS.READ_FAILED);

  const viaWrite = writeBoards(storage, validDb());
  assert.equal(viaWrite.ok, false);
  assert.equal(viaWrite.reason, "PROTECTED");
  assert.equal(storage.calls, 0, "读失败时不得尝试写入");

  const read = readRawArchive(storage);
  assert.equal(read.ok, false);
  assert.equal(read.raw, null);
  assert.equal(read.error, "SecurityError");
});

// 场景 12：损坏数据写入保护（setItem 0 次、原键逐字节不变）
test("场景 12：损坏存档在 load 前后都不会被覆盖，setItem 次数为 0", () => {
  const brokenList = [
    '{"index":0,"boards":[{"title":"测"',
    "",
    "   ",
    "null",
    "{}",
    "[]",
    JSON.stringify({ index: 0, boards: [{ title: "t", nodes: [{ id: "a", k: "text" }, { id: "a", k: "x" }] }] }),
  ];
  for (const raw of brokenList) {
    const storage = createMemoryStorage({ [STORAGE_KEY]: raw });

    // 未经 load 的首次写入入口也必须自检并拒绝。
    const first = writeBoards(storage, validDb());
    assert.equal(first.ok, false, JSON.stringify(raw));
    assert.equal(first.reason, "PROTECTED");
    assertUntouched(storage, raw);

    // load 后同样拒绝，保护态粘性。
    const archive = new BoardArchive(storage);
    assert.equal(archive.protected, true);
    const second = archive.save(validDb());
    assert.equal(second.ok, false);
    assert.equal(second.reason, "PROTECTED");
    assertUntouched(storage, raw);

    assert.equal(storage.data.size, 1, "除原键外不得产生任何写入");
  }
});

// 场景 13：正常数据写入成功
test("场景 13：正常画布写入成功且内容为 JSON.stringify(db)", () => {
  const db = validDb();
  const storage = createMemoryStorage();

  const result = writeBoards(storage, db);
  assert.equal(result.ok, true);
  assert.equal(result.status, LOAD_STATUS.VALID);
  assert.equal(storage.calls.setItem, 1);
  assert.equal(storage.data.get(STORAGE_KEY), JSON.stringify(db));

  const archive = new BoardArchive(storage);
  assert.equal(archive.status, LOAD_STATUS.VALID);
  assert.deepEqual(archive.db, db);

  const again = archive.save(db);
  assert.equal(again.ok, true);
  assert.equal(storage.data.get(STORAGE_KEY), JSON.stringify(db));
});

// 场景 14：写入容量不足（QuotaExceededError）
test("场景 14：容量不足保留 {ok:false} 语义且不落盘", () => {
  function quotaStorage() {
    const storage = createMemoryStorage();
    storage.setItem = function setItem() {
      this.calls.setItem += 1;
      const error = new Error("QuotaExceededError: The quota has been exceeded.");
      error.name = "QuotaExceededError";
      throw error;
    };
    return storage;
  }

  const viaWriteStorage = quotaStorage();
  const viaWrite = writeBoards(viaWriteStorage, validDb());
  assert.equal(viaWrite.ok, false);
  assert.equal(viaWrite.reason, "WRITE_FAILED");
  assert.equal(viaWrite.error.name, "QuotaExceededError");
  assert.match(viaWrite.error.message, /Quota/);
  assert.equal(viaWriteStorage.data.has(STORAGE_KEY), false);

  const archiveStorage = quotaStorage();
  const archive = new BoardArchive(archiveStorage);
  assert.equal(archive.status, LOAD_STATUS.EMPTY);
  const save = archive.save(validDb());
  assert.equal(save.ok, false);
  assert.equal(save.reason, "WRITE_FAILED");
  assert.match(save.error.message, /Quota/);
  assert.equal(archiveStorage.data.has(STORAGE_KEY), false);
});

// 场景 15：未知兼容字段保留（db / board / node 三级）
test("场景 15：未知兼容字段在加载与回写后都原样保留", () => {
  const raw = JSON.stringify({
    index: 0,
    futureTop: { a: 1, nested: ["keep"] },
    boards: [
      {
        title: "兼容",
        z: 1,
        x: 0,
        y: 0,
        futureBoard: "board-level",
        nodes: [
          {
            id: "n1",
            k: "text",
            x: 0,
            y: 0,
            links: [],
            p: {},
            futureNode: [1, 2, 3],
            futureObj: { deep: true },
          },
        ],
      },
    ],
  });
  const storage = createMemoryStorage({ [STORAGE_KEY]: raw });
  const archive = new BoardArchive(storage);

  assert.equal(archive.status, LOAD_STATUS.VALID);
  assert.deepEqual(archive.db.futureTop, { a: 1, nested: ["keep"] });
  assert.equal(archive.db.boards[0].futureBoard, "board-level");
  assert.deepEqual(archive.db.boards[0].nodes[0].futureNode, [1, 2, 3]);
  assert.deepEqual(archive.db.boards[0].nodes[0].futureObj, { deep: true });

  assert.equal(archive.save(archive.db).ok, true);
  const stored = JSON.parse(storage.data.get(STORAGE_KEY));
  assert.deepEqual(stored.futureTop, { a: 1, nested: ["keep"] });
  assert.equal(stored.boards[0].futureBoard, "board-level");
  assert.deepEqual(stored.boards[0].nodes[0].futureNode, [1, 2, 3]);
});

// 场景 16：原始字符串导出一致性（不 parse / 格式化 / 截断）
test("场景 16：exportRaw 与原始字符串逐字节一致，保留空白、转义与顺序", () => {
  const validRaw =
    '{\n  "index" : 0,\n  "boards" : [ { "title" : "视频", "z" : 1, "x" : 0, "y" : 0, "nodes" : [ { "id" : "a", "k" : "text", "x" : 1.5000, "y" : 0, "links" : [], "p" : {} } ] } ]\n}\n   ';
  const validStorage = createMemoryStorage({ [STORAGE_KEY]: validRaw });
  const validArchive = new BoardArchive(validStorage);
  assert.equal(validArchive.status, LOAD_STATUS.VALID);
  assert.equal(validArchive.exportRaw(), validRaw);
  assert.equal(validArchive.exportRaw().length, validRaw.length);

  const brokenRaw = '{"index":0, "boards": [ {"title":"\\u4e2d\\u6587" , "nodes": [';
  const brokenStorage = createMemoryStorage({ [STORAGE_KEY]: brokenRaw });
  const brokenArchive = new BoardArchive(brokenStorage);
  assert.equal(brokenArchive.status, LOAD_STATUS.INVALID_JSON);
  assert.equal(brokenArchive.exportRaw(), brokenRaw);
  assert.equal(
    Buffer.from(brokenArchive.exportRaw(), "utf8").equals(Buffer.from(brokenRaw, "utf8")),
    true,
  );
});

// 额外：保护态粘性，只有重新 load() 才能解除
test("额外 17：保护态粘性，重新 load 到有效存档后才恢复写入", () => {
  const broken = '{"boards": [';
  const storage = createMemoryStorage({ [STORAGE_KEY]: broken });
  const archive = new BoardArchive(storage);

  assert.equal(archive.status, LOAD_STATUS.INVALID_JSON);
  assert.equal(archive.save(validDb()).reason, "PROTECTED");
  assert.equal(writeBoards(storage, validDb()).reason, "PROTECTED");
  assertUntouched(storage, broken);

  // 模拟外部修复（例如恢复界面写回）后再 load，保护态解除。
  storage.data.set(STORAGE_KEY, JSON.stringify(validDb()));
  const reloaded = archive.load();
  assert.equal(reloaded.status, LOAD_STATUS.VALID);
  assert.equal(archive.protected, false);
  assert.equal(archive.save(archive.db).ok, true);
});

// 额外：preserveProtectedCopy 只写独立恢复键，绝不动原键
test("额外 18：preserveProtectedCopy 只在保护态写恢复键，原键保持不变", () => {
  const raw = '{"index":0,"boards":[' + "\n";
  const storage = createMemoryStorage({ [STORAGE_KEY]: raw });
  const archive = new BoardArchive(storage);
  assert.equal(archive.protected, true);

  const copy = archive.preserveProtectedCopy();
  assert.deepEqual(copy, { ok: true, key: RECOVERY_KEY });
  assert.equal(storage.data.get(RECOVERY_KEY), raw);
  assert.equal(storage.data.get(STORAGE_KEY), raw);
  assert.equal(storage.calls.setItem, 1, "只允许写一次独立恢复键");

  // 原键仍然受保护。
  assert.equal(archive.save(validDb()).reason, "PROTECTED");

  // 非保护态不允许写恢复副本。
  const okStorage = createMemoryStorage({ [STORAGE_KEY]: JSON.stringify(validDb()) });
  const okArchive = new BoardArchive(okStorage);
  assert.equal(okArchive.preserveProtectedCopy().reason, "NOT_PROTECTED");
  assert.equal(okStorage.calls.setItem, 0);

  // READ_FAILED 没有原始串可导出。
  const failArchive = new BoardArchive({
    getItem() {
      throw new Error("SecurityError");
    },
    setItem() {},
  });
  assert.equal(failArchive.protected, true);
  assert.equal(failArchive.exportRaw(), null);
  assert.equal(failArchive.preserveProtectedCopy().reason, "NO_RAW");
});

// 额外：状态与保护映射、loadBoardArchive 返回值
test("额外 19：isWriteProtected 映射与 loadBoardArchive 的 protected 标记", () => {
  assert.equal(isWriteProtected(LOAD_STATUS.EMPTY), false);
  assert.equal(isWriteProtected(LOAD_STATUS.VALID), false);
  assert.equal(isWriteProtected(LOAD_STATUS.INVALID_JSON), true);
  assert.equal(isWriteProtected(LOAD_STATUS.INVALID_STRUCTURE), true);
  assert.equal(isWriteProtected(LOAD_STATUS.READ_FAILED), true);

  const empty = loadBoardArchive(createMemoryStorage());
  assert.equal(empty.status, LOAD_STATUS.EMPTY);
  assert.equal(empty.protected, false);

  const broken = loadBoardArchive(createMemoryStorage({ [STORAGE_KEY]: "{" }));
  assert.equal(broken.status, LOAD_STATUS.INVALID_JSON);
  assert.equal(broken.protected, true);
  assert.equal(broken.raw, "{");

  assert.equal(validateBoardArchive(validDb()).ok, true);
});
