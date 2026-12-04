const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { createRequire } = require("node:module");
const { dirname, resolve } = require("node:path");
const test = require("node:test");
const { runInThisContext } = require("node:vm");
const ts = require("typescript");

// Loads theme-tokens with the platform stubbed, so the web and native font
// stacks can be checked without a renderer.
function loadTokens(platform) {
  const cache = new Map();
  function load(filename) {
    if (cache.has(filename)) return cache.get(filename).exports;
    const mod = { exports: {} };
    cache.set(filename, mod);
    const compiled = ts.transpileModule(readFileSync(filename, "utf8"), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, jsx: ts.JsxEmit.ReactJSX },
    }).outputText;
    const realRequire = createRequire(filename);
    const localRequire = (id) => {
      if (id === "react-native") return { Platform: { OS: platform } };
      if (id.startsWith(".")) {
        const base = resolve(dirname(filename), id);
        return load(base + (base.endsWith(".ts") || base.endsWith(".tsx") ? "" : ".ts"));
      }
      return realRequire(id);
    };
    runInThisContext(`(function(require,module,exports,globalThis){${compiled}\n})`, { filename })(
      localRequire, mod, mod.exports, {},
    );
    return mod.exports;
  }
  const tokens = load(resolve(__dirname, "..", "client/components/theme-tokens.ts"));
  const { DEFAULT_PREFERENCES } = load(resolve(__dirname, "..", "client/preferences.ts"));
  return { ...tokens, DEFAULT_PREFERENCES };
}

test("web stacks fall back to system faces for glyphs the embedded Latin subsets lack", () => {
  const { fontUiStack, fontMonoStack, fontCodeStack } = loadTokens("web");
  assert.match(fontUiStack, /^"OMP Inter", system-ui, .*sans-serif$/);
  assert.match(fontMonoStack, /^"OMP Iosevka", ui-monospace, .*monospace$/);
  assert.match(fontCodeStack, /^"OMP Iosevka Code", ui-monospace, .*monospace$/);
});

test("native keeps a single family name", () => {
  const { fontUiStack, withFontFallback, resolveUiFont, DEFAULT_PREFERENCES } = loadTokens("ios");
  assert.equal(fontUiStack, "OMP Inter");
  assert.equal(withFontFallback('"Fira Sans", Arial', "ui"), "Fira Sans");
  assert.equal(resolveUiFont({ ...DEFAULT_PREFERENCES, uiFont: "system" }), "System");
});

test("custom interface font is quoted, sanitised and followed by the fallback stack on web", () => {
  const { resolveUiFont, DEFAULT_PREFERENCES } = loadTokens("web");
  const font = resolveUiFont({ ...DEFAULT_PREFERENCES, uiFont: "custom", customUiFont: "IBM Plex Sans; color: red" });
  // The semicolon that would end the declaration is stripped.
  assert.match(font, /^"IBM Plex Sans color: red", system-ui, /);
  assert.ok(font.endsWith("sans-serif"));
  // An empty custom font keeps the embedded default.
  assert.match(resolveUiFont({ ...DEFAULT_PREFERENCES, uiFont: "custom", customUiFont: "  " }), /^"OMP Inter"/);
});

test("generic families stay unquoted and custom code fonts get the mono stack", () => {
  const { withFontFallback, resolveCodeFonts, DEFAULT_PREFERENCES } = loadTokens("web");
  assert.match(withFontFallback("monospace", "mono"), /^monospace, ui-monospace/);
  const { code, mono } = resolveCodeFonts({ ...DEFAULT_PREFERENCES, codeFont: "custom", customCodeFont: "JetBrains Mono" });
  assert.equal(code, mono);
  assert.match(code, /^"JetBrains Mono", ui-monospace, .*monospace$/);
});

test("only well-formed https stylesheets are loaded", () => {
  const filename = resolve(__dirname, "..", "client/components/embed-fonts.ts");
  const compiled = ts.transpileModule(readFileSync(filename, "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
  }).outputText;
  const mod = { exports: {} };
  runInThisContext(`(function(require,module,exports){${compiled}\n})`, { filename })(
    (id) => (id === "./font-data" ? { EMBEDDED_FONTS: [] } : { fontMono: "m", fontUi: "u" }), mod, mod.exports,
  );
  const { customFontStylesheetUrl } = mod.exports;
  assert.equal(
    customFontStylesheetUrl(" https://fonts.googleapis.com/css2?family=Inter:wght@400;700 "),
    "https://fonts.googleapis.com/css2?family=Inter:wght@400;700",
  );
  assert.equal(customFontStylesheetUrl("http://example.com/fonts.css"), null);
  assert.equal(customFontStylesheetUrl("javascript:alert(1)"), null);
  assert.equal(customFontStylesheetUrl('https://x.test/a.css") ;}'), null);
  assert.equal(customFontStylesheetUrl("https://"), null);
});
