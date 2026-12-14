const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { createRequire } = require("node:module");
const { resolve, dirname } = require("node:path");
const { runInThisContext } = require("node:vm");
const test = require("node:test");
const ts = require("typescript");

function loadTs(relPath, mocks = {}) {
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
    runInThisContext(`(function(require,module,exports){${source}\n})`, { filename })(
      localRequire,
      mod,
      mod.exports,
    );
    return mod.exports;
  }
  return load(relPath);
}

const { parseMarkdown, hasMathSpan } = loadTs("client/components/markdown/parse.ts");

test("parseMarkdown parses single-line and multi-line $$ and \\[ \\] display math blocks (#55)", () => {
  const md = [
    "Intro text.",
    "",
    "$$",
    "\\int_0^\\infty e^{-x^2}\\,dx = \\frac{\\sqrt{\\pi}}{2}",
    "$$",
    "",
    "$$ E = mc^2 $$",
    "",
    "\\[",
    "a^2 + b^2 = c^2",
    "\\]",
    "",
    "\\[ \\nabla \\cdot E = \\frac{\\rho}{\\varepsilon_0} \\]",
  ].join("\n");

  const blocks = parseMarkdown(md);
  const mathBlocks = blocks.filter((b) => b.kind === "math");
  assert.equal(mathBlocks.length, 4);
  assert.equal(mathBlocks[0].tex, "\\int_0^\\infty e^{-x^2}\\,dx = \\frac{\\sqrt{\\pi}}{2}");
  assert.equal(mathBlocks[1].tex, "E = mc^2");
  assert.equal(mathBlocks[2].tex, "a^2 + b^2 = c^2");
  assert.equal(mathBlocks[3].tex, "\\nabla \\cdot E = \\frac{\\rho}{\\varepsilon_0}");
});

test("parseMarkdown degrades unterminated streaming math blocks to plain text without losing content (#55)", () => {
  const blocks = parseMarkdown("$$\n\\sum_{i=1}^n i");
  assert.equal(blocks.length, 1);
  assert.equal(blocks[0].kind, "plain");
  assert.equal(blocks[0].text, "$$\n\\sum_{i=1}^n i");
});

test("parseMarkdown parses inline $...$ and \\(...\\) math while ignoring currency and env vars (#55)", () => {
  const mathPara = parseMarkdown("Given $E = mc^2$ and \\(\\alpha + \\beta = \\gamma\\) for $x$.");
  assert.equal(mathPara[0].kind, "paragraph");
  assert.equal(hasMathSpan(mathPara[0].spans), true);
  assert.equal(typeof mathPara[0].raw, "string");
  const mathSpans = mathPara[0].spans.filter((s) => s.kind === "math");
  assert.deepEqual(
    mathSpans.map((s) => s.tex),
    ["E = mc^2", "\\alpha + \\beta = \\gamma", "x"],
  );

  // Currency and shell variables must NOT trigger math delegation
  const currencyCases = [
    "It costs $5 and $10 depending on tier.",
    "Price is $5.00 or $10.00 per seat.",
    "Check $HOME and $PATH in your shell.",
    "Plain $5.00$ stays literal.",
  ];
  for (const text of currencyCases) {
    const blocks = parseMarkdown(text);
    assert.equal(blocks[0].kind, "paragraph");
    assert.equal(hasMathSpan(blocks[0].spans), false, `false positive on: ${text}`);
    assert.equal(blocks[0].raw, undefined);
  }
});

test("MarkdownView delegates math blocks and math paragraphs to Paseo host <Markdown> (#55)", () => {
  const renderedHostSources = [];
  const FakeHostMarkdown = ({ children }) => {
    renderedHostSources.push(children);
    return { type: "HostMarkdownNode", props: { children } };
  };

  const { MarkdownView } = loadTs("client/components/markdown/markdown-view.tsx", {
    react: {
      useState: (initial) => [initial, () => {}],
      useMemo: (fn) => fn(),
      useCallback: (fn) => fn,
    },
    "react/jsx-runtime": {
      jsx: (type, props) => ({ type, props }),
      jsxs: (type, props) => ({ type, props }),
      Fragment: "Fragment",
    },
    "react-native": {
      View: "View",
      Text: "Text",
      ScrollView: "ScrollView",
      Platform: { OS: "web" },
      StyleSheet: { create: (x) => x },
    },
    "@getpaseo/plugin/client/ui": { Markdown: FakeHostMarkdown },
    "../glyph": { Glyph: "Glyph" },
    "../theme-tokens": { radius: { chip: 4 }, withAlpha: (value) => value },
    "../selection": { selectableSurface: {}, unselectable: {} },
    "../selection-actions": { selectionSurface: {} },
    "../syntax-highlight": { SyntaxHighlightBlock: "SyntaxHighlightBlock" },
    "../open-link": { openLink: () => {} },
    "../path-link-menu": { pathTargetProps: () => null, openPathLinkMenu: () => false },
    "./markdown-image": { MarkdownImage: "MarkdownImage" },
  });

  const tokens = new Proxy(
    { fs: (n) => n, textScale: 1, leading: 1, codeFontSize: 12, codeLineHeight: 18, isDark: true },
    { get: (o, k) => o[k] ?? "#aaaaaa" },
  );

  const expand = (node) => {
    if (!node || typeof node !== "object") return node;
    if (Array.isArray(node)) return node.map(expand);
    if (typeof node.type === "function") return expand(node.type(node.props));
    if (node.props && "children" in node.props) {
      return { ...node, props: { ...node.props, children: expand(node.props.children) } };
    }
    return node;
  };

  const md = [
    "Regular paragraph stays native.",
    "",
    "Inline $x^2 + y^2 = r^2$ delegates.",
    "",
    "$$",
    "e^{i\\pi} + 1 = 0",
    "$$",
  ].join("\n");

  expand(MarkdownView({ text: md, tokens, variant: "document" }));
  assert.deepEqual(renderedHostSources, [
    "Inline $x^2 + y^2 = r^2$ delegates.",
    "$$\ne^{i\\pi} + 1 = 0\n$$",
  ]);
});
