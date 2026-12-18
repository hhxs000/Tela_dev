// One-command browser regression run against the mock host.
//   npm ci
//   CHROME_PATH=/path/to/chrome node tests/e2e/run.mjs
// Optional:
//   TELA_E2E_PORT=18777              mock host port (default random)
//   TELA_E2E_BASELINE_ROOT=<dir>     optional 5d43e7f tree for shallow clones
//   TELA_E2E_BASELINE_PORT=18778     baseline mock host port

import { createMockHost } from "./mock-host.mjs";
import { runGlassSuite } from "./glass.spec.mjs";
import { runInspectorSuite } from "./inspector.spec.mjs";
import { runHistorySuite } from "./history.spec.mjs";
import { runImportRetrySuite } from "./import-retry.spec.mjs";
import { runTakeCompareSuite } from "./take-compare.spec.mjs";
import { runServiceSuite } from "./service.spec.mjs";
import { runCreationSuite } from "./creation.spec.mjs";
import { runWorkspaceSuite } from "./workspace.spec.mjs";
import { runPreferencesSuite } from "./preferences.spec.mjs";
import { runJobFeedbackSuite } from "./job-feedback.spec.mjs";
import { runDockSuite } from "./dock.spec.mjs";
import { runShellUiSuite } from "./shell-ui.spec.mjs";
import { runRenderingSuite } from "./rendering.spec.mjs";
import { runSnapshotSuite } from "./snapshots.spec.mjs";
import { runSubmissionSuite } from "./submission.spec.mjs";
import { runWriterSuite } from "./writer.spec.mjs";
import { runRecoverySuite } from "./recovery.spec.mjs";
import { runCanvasUiSuite } from "./canvas-ui.spec.mjs";
import { runDay3Suite } from "./day3.spec.mjs";
import { runReviewSuite } from "./review.spec.mjs";
import { runWhiteboxNodeSuite } from "./whitebox-node.spec.mjs";
import { runWhiteboxRecipeSuite } from "./whitebox-recipe.spec.mjs";
import { runStorageRecoverySuite } from "./storage-recovery.spec.mjs";
import { runVisualSuite } from "./visual.spec.mjs";
import { resetArtifacts, writeIndex } from "./artifacts.mjs";

const chromePath = process.env.CHROME_PATH || "";
const startedAt = new Date().toISOString();

const host = createMockHost();
const server = await host.listen();
const base = `http://127.0.0.1:${server.address().port}`;
console.log(`mock host ${base}`);

await resetArtifacts();

const baselineHost = createMockHost({ root: process.env.TELA_E2E_BASELINE_ROOT, baseline: true });
const baselineServer = await baselineHost.listen(Number(process.env.TELA_E2E_BASELINE_PORT || 0));
const baselineBase = `http://127.0.0.1:${baselineServer.address().port}`;
console.log(`baseline host ${baselineBase}`);

let existing;
let storage;
let visual;
try {
  existing = { cases: 0, assertions: 0 };
  for (const suite of [runGlassSuite, runShellUiSuite, runDockSuite, runInspectorSuite, runServiceSuite, runCreationSuite, runHistorySuite, runImportRetrySuite, runTakeCompareSuite, runWorkspaceSuite, runPreferencesSuite, runJobFeedbackSuite,
    runRenderingSuite, runWriterSuite, runSubmissionSuite, runSnapshotSuite, runRecoverySuite, runCanvasUiSuite,
    runDay3Suite,
    runReviewSuite,
    runWhiteboxNodeSuite,
    runWhiteboxRecipeSuite]) {
    const { cases, assertions } = await suite({ base, chromePath });
    if (!(cases > 0 && assertions > 0)) throw Error(suite.name + " 没有返回用例或断言");
    existing.cases += cases;
    existing.assertions += assertions;
  }
  storage = await runStorageRecoverySuite({ base, chromePath });
  visual = await runVisualSuite({ base, baselineBase, chromePath });
} finally {
  await host.close();
  await baselineHost.close();
}

const failures = [...storage.failures, ...visual.failures];
await writeIndex({ base, baselineBase, existing, storage, visual, startedAt, chromePath });

console.log(`functional ${existing.cases} cases · ${existing.assertions} assertions`);
console.log(`new E01–E12 ${storage.counts.cases} cases · ${storage.counts.assertions} assertions`);
console.log(`visual S01–S10 ${visual.counts.cases} screenshots · ${visual.counts.assertions} assertions`);
console.log(
  `cases ${existing.cases + storage.counts.cases + visual.counts.cases} · assertions ${
    existing.assertions + storage.counts.assertions + visual.counts.assertions
  }`,
);
if (failures.length) {
  console.log(`failed ${failures.length}`);
  process.exitCode = 1;
}
