// Run with esbuild on PATH and CHROME_BIN pointing to a Chromium browser.
// Uses the existing showcase shims. Never starts Paseo or installs the plugin.
const { execFileSync } = require("node:child_process");
const { mkdtempSync, writeFileSync, rmSync } = require("node:fs");
const { resolve, join } = require("node:path");
const { tmpdir } = require("node:os");
const { pathToFileURL } = require("node:url");

const dir = mkdtempSync(join(tmpdir(), "smart-grouping-"));
try {
  execFileSync("esbuild", [
    ".showcase/smart-grouping.tsx", "--bundle", "--jsx=automatic", "--define:global=globalThis",
    "--alias:react-native=react-native-web", "--alias:@getpaseo/plugin/client=./.showcase/shims/plugin-client.tsx",
    "--alias:@getpaseo/plugin/client/react-native=./.showcase/shims/plugin-react-native.tsx",
    "--alias:@getpaseo/plugin/client/ui=./.showcase/shims/plugin-react-native.tsx",
    "--outfile=" + join(dir, "test.js"),
  ], { cwd: resolve(__dirname, "..") });
  const page = join(dir, "index.html");
  writeFileSync(page, `<!doctype html><html lang="en"><title>Test did not finish</title>
    <body style="background:#191b1b;color:white;font:14px system-ui"><div id="root"></div>
    <script>window.onerror = message => { document.title = String(message) }</script>
    <script src="test.js"></script></body></html>`);
  for (const width of [960, 375]) {
    const dom = execFileSync(process.env.CHROME_BIN || "google-chrome", [
      "--headless", "--no-first-run", "--disable-background-networking", "--disable-dev-shm-usage",
      "--user-data-dir=" + join(dir, String(width)), "--window-size=" + width + ",780",
      "--virtual-time-budget=3000", "--dump-dom", pathToFileURL(page).href,
    ], { encoding: "utf8", timeout: 30000, maxBuffer: 8 * 1024 * 1024, stdio: ["ignore", "pipe", "pipe"] });
    const title = dom.match(/<title>(.*?)<\/title>/s)?.[1];
    if (title !== "PASS") throw new Error(`Chrome ${width}px: ${title}`);
    console.log(`PASS — smart grouping at ${width}px`);
  }
} finally {
  rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
}
