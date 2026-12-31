const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { createRequire } = require("node:module");
const { resolve, dirname } = require("node:path");
const { runInThisContext } = require("node:vm");
const test = require("node:test");
const ts = require("typescript");

function loadTs(relPath, mocks = {}, globals = {}) {
  const cache = new Map();
  function load(target) {
    const filename = resolve(__dirname, "..", target);
    if (cache.has(filename)) return cache.get(filename).exports;
    const mod = { exports: {} };
    cache.set(filename, mod);
    const source = ts.transpileModule(readFileSync(filename, "utf8"), {
      fileName: filename,
      compilerOptions: {
        module: ts.ModuleKind.CommonJS,
        target: ts.ScriptTarget.ES2020,
        jsx: ts.JsxEmit.ReactJSX,
      },
    }).outputText;
    const localRequire = (id) => {
      if (id in mocks) return mocks[id];
      if (id.startsWith(".")) {
        const base = resolve(dirname(filename), id);
        for (const ext of [".ts", ".tsx"]) {
          try {
            readFileSync(base + ext, "utf8");
            return load(base + ext);
          } catch {
            // Try next extension.
          }
        }
        return new Proxy({}, { get: (_, key) => key });
      }
      return createRequire(filename)(id);
    };
    const keys = Object.keys(globals);
    const values = keys.map((k) => globals[k]);
    runInThisContext(`(function(require,module,exports${keys.length ? "," + keys.join(",") : ""}){${source}\n})`, {
      filename,
    })(localRequire, mod, mod.exports, ...values);
    return mod.exports;
  }
  return load(relPath);
}

const {
  parsePathLineSelector,
  toWorkspaceRelativePath,
  openInWorkspaceFilePanel,
  revealInWorkspaceFilesPanel,
  installWorkspaceFileClient,
} = loadTs("client/components/workspace-file-open.ts", {
  "@getpaseo/plugin/client/ui": { useToast: () => ({ error: () => {} }) },
});

const { isHeadlessLinux } = loadTs("server/path-launcher.ts");
const { parseMarkdown, isFilePathToken } = loadTs("client/components/markdown/parse.ts");
const { buildToolCalloutData } = loadTs("client/tool-call-data.ts");

test("parsePathLineSelector extracts line ranges while preserving Windows drive colons (#56/#57)", () => {
  assert.deepEqual(parsePathLineSelector("src/app.ts:42"), { path: "src/app.ts", lineStart: 42 });
  assert.deepEqual(parsePathLineSelector("src/app.ts:42:5"), { path: "src/app.ts", lineStart: 42 });
  assert.deepEqual(parsePathLineSelector("src/app.ts:10-20"), { path: "src/app.ts", lineStart: 10, lineEnd: 20 });
  assert.deepEqual(parsePathLineSelector("src/app.ts#L10-L20"), { path: "src/app.ts", lineStart: 10, lineEnd: 20 });
  assert.deepEqual(parsePathLineSelector("src/app.ts#L10-20"), { path: "src/app.ts", lineStart: 10, lineEnd: 20 });
  // Reversed range drops invalid lineEnd
  assert.deepEqual(parsePathLineSelector("src/app.ts#L20-L10"), { path: "src/app.ts", lineStart: 20 });
  assert.deepEqual(parsePathLineSelector("C:\\Users\\dev\\app.ts:15-25"), {
    path: "C:\\Users\\dev\\app.ts",
    lineStart: 15,
    lineEnd: 25,
  });
  assert.deepEqual(parsePathLineSelector("C:\\Users\\dev\\app.ts"), {
    path: "C:\\Users\\dev\\app.ts",
  });
});

test("toWorkspaceRelativePath normalizes workspace-relative and absolute paths", () => {
  assert.equal(toWorkspaceRelativePath("./src/index.ts:10", "/repo"), "src/index.ts");
  assert.equal(toWorkspaceRelativePath("/repo/src/index.ts#L5", "/repo"), "src/index.ts");
  assert.equal(toWorkspaceRelativePath("C:\\repo\\src\\index.ts", "C:\\repo"), "src/index.ts");
  assert.equal(toWorkspaceRelativePath("/other/file.ts", "/repo"), null);
  assert.equal(toWorkspaceRelativePath("../escape.ts", "/repo"), null);
  assert.equal(toWorkspaceRelativePath("~/notes.md", "/repo"), null);
});

test("openInWorkspaceFilePanel & revealInWorkspaceFilesPanel use Paseo >=0.19 workspaceLayout (#57/#59)", () => {
  const opened = [];
  const client = {
    workspaceLayout: (workspaceId) => ({
      open: (target, options) => {
        opened.push({ workspaceId, target, options });
      },
    }),
  };

  const dispose = installWorkspaceFileClient(client);
  try {
    assert.equal(openInWorkspaceFilePanel("wks_1", "src/foo.ts#L12-L24", "/repo"), true);
    assert.equal(revealInWorkspaceFilesPanel("wks_1", "/repo/src/foo.ts", "/repo"), true);
    assert.deepEqual(opened, [
      {
        workspaceId: "wks_1",
        target: { panelId: "paseo/file", params: { path: "src/foo.ts", lineStart: 12, lineEnd: 24 } },
        options: { placement: { type: "beside" } },
      },
      {
        workspaceId: "wks_1",
        target: { panelId: "paseo/files", params: { reveal: "src/foo.ts" } },
        options: { placement: { type: "explorer" } },
      },
    ]);

    // Older hosts without workspaceLayout return false so callers fall back cleanly
    assert.equal(openInWorkspaceFilePanel("wks_1", "src/foo.ts", "/repo", {}), false);
    assert.equal(openInWorkspaceFilePanel(null, "src/foo.ts", "/repo"), false);
  } finally {
    dispose();
  }
});

test("resolveOpenPath expands a leading home folder instead of joining it to the working folder", () => {
  const { expandHomePath, resolveOpenPath } = loadTs("server/path-open-policy.ts", {
    "node:os": { homedir: () => "/home/dev" },
  });
  assert.equal(resolveOpenPath("~/docs/notes.md", "/repo"), "/home/dev/docs/notes.md");
  assert.equal(resolveOpenPath("~/docs/notes.md", null), "/home/dev/docs/notes.md");
  assert.equal(expandHomePath("~\\docs"), "/home/dev\\docs");
  // Only `~` alone or before a separator means home.
  assert.equal(resolveOpenPath("~draft.md", "/repo"), "/repo/~draft.md");
  assert.equal(resolveOpenPath("src/~/a.ts", "/repo"), "/repo/src/~/a.ts");
  assert.equal(resolveOpenPath("/tmp/a.ts", "/repo"), "/tmp/a.ts");
});

test("isHeadlessLinux detects headless Linux daemon sessions (#59)", () => {
  assert.equal(isHeadlessLinux("linux", {}), true);
  assert.equal(isHeadlessLinux("linux", { DISPLAY: "  " }), true);
  assert.equal(isHeadlessLinux("linux", { DISPLAY: ":0" }), false);
  assert.equal(isHeadlessLinux("linux", { WAYLAND_DISPLAY: "wayland-0" }), false);
  assert.equal(isHeadlessLinux("darwin", {}), false);
  assert.equal(isHeadlessLinux("win32", {}), false);
});

test("parseMarkdown & isFilePathToken recognize Windows relative paths, line ranges, extensionless files, and bare inline-code files (#56)", () => {
  const blocks = parseMarkdown("Edited src\\utils\\path.ts:10-20 and docker/Dockerfile and src/app.ts#L5-L9.");
  assert.equal(blocks[0].kind, "paragraph");
  const paths = blocks[0].spans.filter((s) => s.kind === "filePath").map((s) => s.path);
  assert.deepEqual(paths, ["src\\utils\\path.ts:10-20", "docker/Dockerfile", "src/app.ts#L5-L9"]);

  // Bare root filenames allowed in inline code spans, rejected in plain prose
  assert.equal(isFilePathToken("package.json"), null);
  assert.equal(isFilePathToken("package.json", { allowBare: true }), "package.json");
  assert.equal(isFilePathToken("README.md:12", { allowBare: true }), "README.md:12");
  assert.equal(isFilePathToken("Makefile", { allowBare: true }), "Makefile");
  assert.equal(isFilePathToken(".gitignore", { allowBare: true }), ".gitignore");

  // False positives remain rejected even with allowBare
  assert.equal(isFilePathToken("console.log", { allowBare: true }), null);
  assert.equal(isFilePathToken("0.20.2", { allowBare: true }), null);
  assert.equal(isFilePathToken("item.data", { allowBare: true }), null);
  assert.equal(isFilePathToken("and/or", { allowBare: true }), null);
  assert.equal(isFilePathToken("2024/01", { allowBare: true }), null);
});

test("buildToolCalloutData extracts snake_case file_path and filePaths arrays (#56)", () => {
  const snake = buildToolCalloutData({
    name: "write",
    status: "completed",
    detail: { input: { file_path: "src\\new-file.ts" } },
  });
  assert.equal(snake.filePath, "src\\new-file.ts");

  const multi = buildToolCalloutData({
    name: "edit",
    status: "completed",
    detail: { filePaths: ["src/a.ts", "src/b.ts"] },
  });
  assert.equal(multi.filePath, "src/a.ts");
});
