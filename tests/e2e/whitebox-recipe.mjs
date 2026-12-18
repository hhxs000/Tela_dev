// Targeted Chrome run for the one-click colored recipe:
//   node tests/e2e/whitebox-recipe.mjs
import { createMockHost } from "./mock-host.mjs";
import { runWhiteboxRecipeSuite } from "./whitebox-recipe.spec.mjs";

const chromePath = process.env.CHROME_PATH || "";
const host = createMockHost();
const server = await host.listen(0);
const base = `http://127.0.0.1:${server.address().port}`;
console.log(`whitebox recipe e2e host ${base}`);
try {
  const counts = await runWhiteboxRecipeSuite({ base, chromePath });
  console.log(`whitebox recipe cases ${counts.cases} · assertions ${counts.assertions}`);
} finally {
  await host.close();
}
