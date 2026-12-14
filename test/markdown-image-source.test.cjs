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


test("a plain data URI is written bare, with no `<` anywhere", () => {
  const out = markdownImage("data:image/png;base64,iVBORw0KGgo=", "shot.png");
  assert.equal(out, "![shot\\.png](data:image/png;base64,iVBORw0KGgo=)");
  assert.ok(!out.includes("<"));
});

test("alt punctuation, backslashes and line breaks cannot change the markdown", () => {
  assert.equal(
    markdownImage("x.png", "a`b*c_d~e$f|g&amp;h[i]j\\k\nl\r\nm"),
    "![a\\`b\\*c\\_d\\~e\\$f\\|g\\&amp\\;h\\[i\\]j\\\\k l m](x.png)",
  );
});

test("an alt `<` becomes an entity so a plain source leaves no `<` in the output", () => {
  const out = markdownImage("x.png", "<!--x");
  assert.equal(out, "![&lt;\\!\\-\\-x](x.png)");
  assert.ok(!out.includes("<"));
});

test("a source with a space or parenthesis uses the angle form verbatim", () => {
  assert.equal(markdownImage("a b.png", "i"), "![i](<a b.png>)");
  assert.equal(markdownImage("a)c.png", "i"), "![i](<a)c.png>)");
});

test("a source cannot terminate the destination early", () => {
  assert.equal(markdownImage("a>b<c\nd.png", "i"), "![i](<a%3Eb%3Cc%0Ad.png>)");
  assert.equal(markdownImage("dir\\", "i"), "![i](<dir%5C>)");
});

test("an ampersand in the source forces the angle form with `\\&`", () => {
  assert.equal(markdownImage("a&b.png", "i"), "![i](<a\\&b.png>)");
});
