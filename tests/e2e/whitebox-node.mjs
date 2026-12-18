// Targeted Chrome run for the whitebox node card:
//   node tests/e2e/whitebox-node.mjs
// CHROME_PATH / FFMPEG_PATH may be set when the binaries are not on PATH.
import { createMockHost } from "./mock-host.mjs";
import { runWhiteboxNodeSuite } from "./whitebox-node.spec.mjs";

const chromePath = process.env.CHROME_PATH || "";
const host = createMockHost();
const server = await host.listen(0);
const base = `http://127.0.0.1:${server.address().port}`;
console.log(`whitebox e2e host ${base}`);
try {
  const counts = await runWhiteboxNodeSuite({ base, chromePath });
  console.log(`whitebox node cases ${counts.cases} · assertions ${counts.assertions}`);
} finally {
  await host.close();
}
