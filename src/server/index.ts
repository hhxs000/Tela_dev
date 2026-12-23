// StoryDesk server entry: MCP mode (default) and/or --web[=port] mode.
// Any fatal error lands on stderr with a non-zero exit — never on stdout.
import { StoryDeskApp } from './api';
import { loadOrCreateWebToken, VERSION } from './env';
import { log, startMcp } from './mcp';
import { startWeb } from './web';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';

interface CliOptions {
  web: boolean;
  webPort: number;
  open: boolean;
}

function parseArgs(argv: string[]): CliOptions {
  const options: CliOptions = { web: false, webPort: 17899, open: false };
  for (const arg of argv.slice(2)) {
    if (arg === '--web') {
      options.web = true;
      options.webPort = 17899;
    } else if (arg.startsWith('--web=')) {
      options.web = true;
      const port = Number(arg.slice('--web='.length));
      options.webPort = Number.isFinite(port) && port >= 0 ? Math.floor(port) : 17899;
    } else if (arg === '--open') {
      options.open = true;
    }
  }
  return options;
}

function openBrowser(url: string): void {
  try {
    const cmd = process.platform === 'win32' ? 'cmd' : process.platform === 'darwin' ? 'open' : 'xdg-open';
    const args = process.platform === 'win32' ? ['/c', 'start', '', url] : [url];
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    import('node:child_process').then(({ spawn }) => {
      const child = spawn(cmd, args, { detached: true, stdio: 'ignore', windowsHide: true });
      child.unref();
    });
  } catch {
    /* opening the browser is a convenience; the URL is already printed */
  }
}

async function main(): Promise<void> {
  const options = parseArgs(process.argv);
  const app = new StoryDeskApp();
  log(`storydesk ${VERSION} starting (data=${app.paths.dataDir}, workspace=${app.paths.workspace})`);

  if (options.web) {
    // web-only mode: no stdio, serve the panel on the requested port with a stable local token
    const token = loadOrCreateWebToken(app.paths.dataDir);
    const web = await startWeb(app, options.webPort, { token });
    app.setWebUrl(web.url);
    try {
      writeFileSync(join(app.paths.dataDir, 'web-url.txt'), `${web.url}\n`, 'utf8');
    } catch {
      /* best effort for launchers reading the URL */
    }
    log(`panel ready at ${web.url}`);
    log(`press Ctrl+C to stop`);
    if (options.open) openBrowser(web.url);
  } else {
    // MCP mode over stdio; an ephemeral web side-server is a bonus for the panel's file flows.
    try {
      const web = await startWeb(app, 0);
      app.setWebUrl(web.url);
      log(`web side-server at ${web.url}`);
    } catch (error) {
      log(`web side-server unavailable: ${error instanceof Error ? error.message : error}`);
    }
    await startMcp(app);
  }
}

main().catch((error) => {
  process.stderr.write(`[storydesk] fatal: ${error instanceof Error ? (error.stack ?? error.message) : String(error)}\n`);
  process.exitCode = 1;
});
