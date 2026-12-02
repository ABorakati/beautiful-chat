const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { resolve } = require("node:path");
const { runInThisContext } = require("node:vm");
const test = require("node:test");
const ts = require("typescript");

function loadTs(relPath) {
  const filename = resolve(__dirname, "..", relPath);
  const source = ts.transpileModule(readFileSync(filename, "utf8"), {
    fileName: filename,
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
  }).outputText;
  const mod = { exports: {} };
  runInThisContext(`(function(module,exports){${source}\n})`, { filename })(mod, mod.exports);
  return mod.exports;
}

const { markdownImage } = loadTs("client/markdown-image-source.ts");

test("a plain data URI keeps its shape", () => {
  assert.equal(
    markdownImage("data:image/png;base64,iVBORw0KGgo=", "shot.png"),
    "![shot.png](<data:image/png;base64,iVBORw0KGgo=>)",
  );
});

test("alt brackets, backslashes and line breaks cannot close the label", () => {
  assert.equal(markdownImage("x.png", "a]b[c\\d\ne\r\nf"), "![a\\]b\\[c\\\\d e f](<x.png>)");
});

test("a source cannot terminate the destination early", () => {
  assert.equal(markdownImage("a b)c.png", "i"), "![i](<a b)c.png>)");
  assert.equal(markdownImage("a>b<c\nd.png", "i"), "![i](<a%3Eb%3Cc%0Ad.png>)");
  assert.equal(markdownImage("dir\\", "i"), "![i](<dir%5C>)");
});
