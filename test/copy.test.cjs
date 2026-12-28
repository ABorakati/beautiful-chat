const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { createRequire } = require("node:module");
const { resolve, dirname } = require("node:path");
const { runInThisContext } = require("node:vm");
const test = require("node:test");
const ts = require("typescript");

// Run the actual components/handlers, with native primitives and hooks supplied
// by a tiny host. No navigator exists: a native copy must go through the SDK.
function harness(file, name, copyText, platform = "ios", scale = 1, androidVersion = 35, fontScale = 1) {
  const state = [], stateSets = [], timers = new Map(), cleanups = [], calls = [], toasts = [], highlights = [];
  let cursor = 0, timerId = 0;
  const react = {
    Component: require("react").Component,
    useState(initial) {
      const i = cursor++;
      if (!(i in state)) state[i] = initial;
      return [state[i], value => {
        const next = typeof value === "function" ? value(state[i]) : value;
        stateSets.push({ index: i, changed: next !== state[i] });
        state[i] = next;
      }];
    },
    useRef(value) {
      const i = cursor++;
      return state[i] ??= { current: value };
    },
    useMemo: fn => fn(), useCallback: fn => fn,
    useEffect(fn) { const cleanup = fn(); if (cleanup) cleanups.push(cleanup); },
  };
  const sdk = {
    copyText(text) { calls.push(text); return copyText(text); },
    useToast: () => ({ show: (message, options) => toasts.push({ message, ...options }), error: message => toasts.push({ message, variant: "error" }) }),
    Modal: Object.assign(props => ({ type: "Modal", props }), { Content: "Modal.Content" }), TextInput: "SDK.TextInput",
    ScrollView: "SDK.ScrollView",
    Markdown: "Markdown",
  };
  const cache = new Map();
  function load(path) {
    const filename = resolve(__dirname, "..", path);
    if (cache.has(filename)) return cache.get(filename).exports;
    const mod = { exports: {} }; cache.set(filename, mod);
    const source = ts.transpileModule(readFileSync(filename, "utf8"), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, jsx: ts.JsxEmit.ReactJSX },
    }).outputText;
    const localRequire = id => {
      if (id === "react") return react;
      if (id === "react/jsx-runtime") return { jsx: (type, props) => ({ type, props }), jsxs: (type, props) => ({ type, props }), Fragment: "Fragment" };
      if (id === "react-native") return {
        View: "View", Text: "Text", ScrollView: "ScrollView", Pressable: "Pressable", Image: "Image",
        Platform: { OS: platform, Version: androidVersion }, useWindowDimensions: () => ({ fontScale }), StyleSheet: { create: x => x },
      };
      if (id === "@getpaseo/plugin/client/ui") return sdk;
      if (id === "./copy-feedback" || id === "./native-diagram" || id === "./web-diagram") {
        return load(resolve(dirname(filename), id + ".tsx"));
      }
      if (id === "./theme-tokens" || id === "../theme-tokens") return { radius: {}, withAlpha: value => value };
      if (id === "./parse") return load(resolve(dirname(filename), "parse.ts"));
      if (id === "../markdown-image-source") return load("client/markdown-image-source.ts");
      if (id === "../highlight") return load("client/highlight.ts");
      if (id === "@getpaseo/plugin/client") return { useRpc: () => async input => { highlights.push(input.code); } };
      if (id.startsWith(".")) return new Proxy({}, { get: (_, key) => key === "usePromptPopIn" ? () => undefined : key === "surfaceProps" || key === "glowing" || key === "detectFileType" ? () => ({}) : key });
      return createRequire(filename)(id);
    };
    runInThisContext(`(function(require,module,exports,setTimeout,clearTimeout,navigator){${source}\n})`, { filename })(
      localRequire, mod, mod.exports, fn => { timers.set(++timerId, fn); return timerId; }, id => timers.delete(id), undefined,
    );
    return mod.exports;
  }
  const Component = load(file)[name];
  const fs = n => Math.round(n * scale * 2) / 2;
  // Mirrors buildThemeTokens: one code size (12, scaled) at 1.5 leading.
  const tokens = new Proxy({ fs, textScale: scale, leading: 1, codeFontSize: fs(12), codeLineHeight: Math.round(fs(12) * 1.5) }, { get: (o, k) => o[k] ?? (k === "syntax" ? {} : "#aaaaaa") });
  const text = "Full text\n日本語 / 中文\n```ts\nconst a = 1;\n```\n  ";
  const props = { text, code: text, language: "typescript", tokens, at: new Date() };
  function render() { cursor = 0; return Component(props); }
  function nodes(tree, predicate) {
    if (!tree || typeof tree !== "object") return [];
    if (Array.isArray(tree)) return tree.flatMap(t => nodes(t, predicate));
    if (tree.type?.prototype?.isReactComponent) {
      const instance = new tree.type(tree.props);
      return predicate(tree) ? [tree] : nodes(instance.render(), predicate);
    }
    if (typeof tree.type === "function") return nodes(tree.type(tree.props), predicate);
    return [...(predicate(tree) ? [tree] : []), ...nodes(tree.props?.children, predicate)];
  }
  return { render, nodes, calls, toasts, text, props, timers, cleanups, highlights, stateSets };
}

const components = [
  ["client/components/turn-footer.tsx", "AssistantFooter", "Copy reply"],
  ["client/components/user-message.tsx", "UserMessage", "Copy prompt"],
  ["client/components/syntax-highlight.tsx", "SyntaxHighlightBlock", "Copy code"],
];

for (const platform of ["ios", "android"]) {
  test(`${platform}: diagram rows share a scroller and copy keeps the original columns`, async () => {
    const h = harness("client/components/syntax-highlight.tsx", "SyntaxHighlightBlock", async () => {}, platform);
    const code = "    ┌────┐\n    ▼    ▼\n    中文 A\n┌────┐\n▼    ▼\n";
    Object.assign(h.props, { code, language: "text" });
    const tree = h.render();
    const scrolls = h.nodes(tree, n => n.type === "SDK.ScrollView" && n.props.horizontal);
    assert.equal(scrolls.length, 1);
    const rows = h.nodes(scrolls[0], n => n.type === "Text" && n.props.selectable);
    assert.equal(rows.length, 5);
    assert.equal(rows[0].props.style.fontFamily, platform === "ios" ? "Menlo" : "monospace");
    assert.equal(rows[0].props.style.flex, 0);

    // Measured with Android 15 at 14 sp. The fallback glyphs are not monospace.
    const advances = { M: 8.51, "─": 10.04, "┌": 10.04, "┐": 10.04, "▼": 14.04, 中: 14.18 };
    const probe = h.nodes(scrolls[0], n => n.props.onTextLayout)[0];
    const lines = probe.props.children.split("\n").map(text => ({
      text: text + "\n", width: [...text].reduce((sum, glyph) => sum + advances[glyph], 0),
    }));
    probe.props.onTextLayout({ nativeEvent: { lines } });
    const measured = h.nodes(h.render(), n => n.type === "Text" && n.props.selectable);
    const edgeOffset = measured[3].props.style.marginLeft - measured[4].props.style.marginLeft;
    assert.ok(Math.abs(edgeOffset - (platform === "android" ? 2 : 0)) < 0.001);
    const runs = measured.flatMap(row => row.props.children);
    assert.equal(runs[0], "    ");
    for (const [text, expected] of [["────", -1.53], ["▼", -5.53], ["中文", 2.84]]) {
      const run = runs.find(r => r.props?.children === text);
      assert.ok(Math.abs(run.props.style.letterSpacing - expected) < 0.001, text);
    }
    const button = h.nodes(tree, n => n.props.accessibilityLabel === "Copy code")[0];
    await button.props.onPress();
    assert.deepEqual(h.calls, [code]);
  });
}

test("android diagram skips redundant spacing updates, guards fontScale 0, and limits half-tracking to API 35+", () => {
  const code = "┌────┐\n▼    ▼\n";
  const advances = { M: 8.51, "─": 10.04, "┌": 10.04, "┐": 10.04, "▼": 14.04 };
  const h = harness("client/components/syntax-highlight.tsx", "SyntaxHighlightBlock", async () => {}, "android", 1, 34, 0);
  Object.assign(h.props, { code, language: "text" });
  const probe = h.nodes(h.render(), n => n.props.onTextLayout)[0];
  const probeWidth = Object.assign({}, ...[probe.props.style].flat()).width;
  assert.ok(probeWidth > 0, "probe width stays positive when fontScale is 0");
  const lines = probe.props.children.split("\n").map(text => ({
    text: text + "\n", width: [...text].reduce((sum, glyph) => sum + advances[glyph], 0),
  }));
  probe.props.onTextLayout({ nativeEvent: { lines } });
  const afterFirst = h.nodes(h.render(), n => n.type === "Text" && n.props.selectable);
  assert.equal(afterFirst[0].props.style.marginLeft - afterFirst[1].props.style.marginLeft, 0);
  const countAfterFirst = h.stateSets.length;
  probe.props.onTextLayout({ nativeEvent: { lines } });
  assert.equal(h.stateSets.length, countAfterFirst + 1);
  assert.equal(h.stateSets.at(-1).changed, false, "identical layout keeps previous spacing object");
});

test("only native text diagrams use the SDK horizontal scroller", () => {
  const box = "+-----+\n| WWW |\n+-----+";
  for (const [platform, language, code, expected] of [
    ["android", "plaintext", box, 1],
    ["ios", "txt", box, 1],
    ["ios", "text", "输入\n  ↓\n输出", 1],
    ["android", "ascii", "A -> B", 1],
    ["web", "text", box, 0],
    ["ios", "typescript", box, 0],
    ["ios", "text", "A long sentence\nwith some more prose.", 0],
    ["android", "text", "diff --git a/x b/x\n+-----+", 0],
  ]) {
    const h = harness("client/components/syntax-highlight.tsx", "SyntaxHighlightBlock", async () => {}, platform);
    Object.assign(h.props, { code, language });
    assert.equal(h.nodes(h.render(), n => n.props.horizontal).length, expected, `${platform} ${language}`);
  }
});

test("web: diagram strokes retain their source text, line numbers and verbatim copy", async () => {
  const h = harness("client/components/syntax-highlight.tsx", "SyntaxHighlightBlock", async () => {}, "web");
  const code = "   调度 A\n   │\n┌──┼──┐\n▼  ▼  ▼\n甲 乙 丙\n│──▶│\n  |\n  v\n  ";
  Object.assign(h.props, { code, language: "text", showLineNumbers: true });
  const tree = h.render();
  const grids = h.nodes(tree, n => n.props.dataSet?.bcgrid);
  assert.equal(grids.length, 1);
  const rows = h.nodes(grids[0], n => n.props.selectable);
  assert.deepEqual(rows.map(row => row.props.children.map(x => x?.props?.children ?? x).join("")),
    code.trimEnd().split("\n"));
  assert.ok(rows[1].props.style.height < rows[0].props.style.height);
  assert.equal(h.nodes(grids[0], n => n.props.children === 8).length, 1);
  const strokes = h.nodes(grids[0], n => n.props.dataSet?.bcstroke);
  assert.deepEqual(strokes.map(n => n.props.dataSet.bcstroke), [
    "ud", "dr", "lr", "udlr", "lr", "dl", "u-tip", "u-tip", "u-tip",
    "ud", "lr", "east", "ud", "ud", "u-tip",
  ]);
  await h.nodes(tree, n => n.props.accessibilityLabel === "Copy code")[0].props.onPress();
  assert.deepEqual(h.calls, [code]);
});

test("web: ASCII boxes join around wide labels without replacing their source", () => {
  const h = harness("client/components/syntax-highlight.tsx", "SyntaxHighlightBlock", async () => {}, "web");
  const code = "+----+\n|中文| --> B\n+----+\n  |\n  v";
  Object.assign(h.props, { language: "text", code });
  const tree = h.render();
  const strokes = h.nodes(tree, n => n.props.dataSet?.bcstroke);
  assert.deepEqual(strokes.map(n => n.props.dataSet.bcstroke), [
    "dr", "lr", "dl", "ud", "ud", "lr", "east",
    "ur", "lr", "dlr", "lr", "ul", "ud", "u-tip",
  ]);
  assert.equal(strokes.map(n => n.props.children).join(""), "+----+||-->+----+|v");
});

test("web: folding a diagram keeps blank lines selectable and Copy includes hidden rows", async () => {
  const h = harness("client/components/syntax-highlight.tsx", "SyntaxHighlightBlock", async () => {}, "web");
  const code = "A\n│\n▼\nB\n\nC\n│\n▼\nD\n│\n▼\nE";
  Object.assign(h.props, { language: "text", code, foldAfterLines: 10 });
  const tree = h.render();
  const rows = h.nodes(tree, n => n.props.selectable && n.props.style?.height);
  assert.equal(rows.length, 10);
  assert.equal(rows[4].props.children, "\n");
  await h.nodes(tree, n => n.props.accessibilityLabel === "Copy code")[0].props.onPress();
  assert.deepEqual(h.calls, [code]);
  h.nodes(tree, n => n.props.accessibilityState?.expanded === false)[0].props.onPress();
  assert.equal(h.nodes(h.render(), n => n.props.selectable && n.props.style?.height).length, 12);
});

test("web: only diagram fences and structured plain text get the grid", () => {
  const h = harness("client/components/syntax-highlight.tsx", "SyntaxHighlightBlock", async () => {}, "web");
  const graph = "输入\n │\n ▼\n输出";
  for (const [language, code, filename, expected] of [
    ["txt", graph, undefined, 1], ["plaintext", graph, undefined, 1],
    ["ascii", "A -> B", undefined, 1], ["python", graph, undefined, 0],
    ["text", graph, "file.txt", 0], ["text", "diff --git a/x b/x\n" + graph, undefined, 0],
    ["text", "a | b\n| c | d |\nNext ▼", undefined, 0],
    ["text", "reading file\nA --> B in the log", undefined, 0],
  ]) {
    Object.assign(h.props, { code, language, filename });
    assert.equal(h.nodes(h.render(), n => n.props.dataSet?.bcgrid).length, expected, language);
  }
});

for (const [file, name, label] of components) {
  test(`${name}: native press copies verbatim, reports success only after SDK resolves`, async () => {
    let finish;
    const h = harness(file, name, () => new Promise(resolve => { finish = resolve; }));
    const button = h.nodes(h.render(), n => n.type === "Pressable" && n.props.accessibilityLabel === label)[0];
    assert.ok(button, "accessible copy control exists");
    const style = Object.assign({}, ...[button.props.style].flat());
    assert.ok(style.minWidth >= 44 && style.minHeight >= 44, "native touch target is at least 44 points");
    const pending = button.props.onPress();
    assert.deepEqual(h.calls, [h.text]);
    assert.equal(h.toasts.length, 0);
    finish(); await pending;
    assert.equal(h.toasts[0]?.variant, "success");
    assert.match(h.toasts[0]?.message, /copied/i);
    assert.equal(h.nodes(h.render(), n => n.type === "Modal").length, 0);
  });
  for (const synchronous of [false, true]) {
    test(`${name}: ${synchronous ? "throw" : "rejection"} shows error and readonly full-text fallback`, async () => {
      const h = harness(file, name, () => { if (synchronous) throw new Error("Unavailable"); return Promise.reject(new Error("Denied")); });
      const button = h.nodes(h.render(), n => n.type === "Pressable" && n.props.accessibilityLabel === label)[0];
      assert.ok(button);
      await button.props.onPress();
      assert.deepEqual(h.calls, [h.text]);
      assert.equal(h.toasts[0]?.variant, "error");
      assert.match(h.toasts[0]?.message, /could not copy/i);
      assert.equal(h.toasts.some(t => t.variant === "success"), false);
      const tree = h.render();
      const modal = h.nodes(tree, n => n.type === "Modal")[0];
      assert.equal(modal?.props.open, true);
      const input = h.nodes(tree, n => n.type === "SDK.TextInput")[0];
      assert.equal(input?.props.value, h.text, "includes unicode, markdown and trailing whitespace");
      assert.equal(input?.props.multiline, true);
      assert.equal(input?.props.readOnly, true);
      assert.equal(input?.props.selectTextOnFocus, true);
      h.props.text = h.props.code = "Changed during streaming";
      assert.equal(h.nodes(h.render(), n => n.type === "SDK.TextInput")[0]?.props.value, h.text, "fallback keeps the pressed text");
      modal.props.onOpenChange(false);
      assert.equal(h.nodes(h.render(), n => n.type === "Modal").length, 0);
    });
  }
}


test("local-only code skips the highlight RPC and still copies the entire block", async () => {
  const h = harness("client/components/syntax-highlight.tsx", "SyntaxHighlightBlock", async () => {});
  h.props.localOnly = true;
  await h.nodes(h.render(), n => n.props.accessibilityLabel === "Copy code")[0].props.onPress();
  assert.deepEqual(h.calls, [h.text]);
  assert.deepEqual(h.highlights, []);
  h.props.localOnly = false;
  h.render();
  assert.deepEqual(h.highlights, [h.text]);
});

test("User Markdown folds the source, expands the whole fence and always copies the prompt", async () => {
  for (const variant of ["panel", "accent", "glass", "rail"]) {
    const h = harness("client/components/user-message.tsx", "UserMessage", async () => {});
    const text = "# Task\n```py\n" + "    print('**literal**')\n".repeat(17) + "```\n  ";
    Object.assign(h.props, { text, variant, images: ["data:image/png;base64,AAAA"] });
    const markdown = tree => h.nodes(tree, n => n.type === "MarkdownView");
    assert.equal(markdown(h.render()).length, 0);
    Object.assign(h.props, { markdown: true, foldAfterLines: 15 });
    for (const folded of [true, false, true]) {
      const tree = h.render();
      const preview = h.nodes(tree, n => n.props.numberOfLines === 8);
      assert.equal(preview.length, folded ? 1 : 0);
      if (folded) assert.equal(preview[0].props.children, text);
      assert.equal(markdown(tree).length, folded ? 0 : 1);
      if (!folded) {
        assert.equal(markdown(tree)[0].props.text, text);
        assert.equal(markdown(tree)[0].props.prompt, true);
      }
      assert.equal(h.nodes(tree, n => n.type === "Markdown" && n.props.children === "![Attached image](data:image/png;base64,AAAA)").length, 1);
      await h.nodes(tree, n => n.props.accessibilityLabel === "Copy prompt")[0].props.onPress();
      h.nodes(tree, n => n.props.accessibilityState?.expanded === !folded)[0].props.onPress();
    }
    assert.deepEqual(h.calls, [text, text, text]);
    h.props.text = "";
    assert.equal(markdown(h.render()).length, 0);
    assert.equal(h.nodes(h.render(), n => n.type === "Markdown" && n.props.children === "![Attached image](data:image/png;base64,AAAA)").length, 1);
  }
});

test("a prompt render error falls back to selectable source and leaves Copy prompt available", async () => {
  const h = harness("client/components/user-message.tsx", "UserMessage", async () => {});
  h.props.markdown = true;
  const tree = h.render();
  const boundary = h.nodes(tree, n => n.type?.getDerivedStateFromError)[0];
  const instance = new boundary.type(boundary.props);
  instance.state = boundary.type.getDerivedStateFromError(new Error("Bad block"));
  const fallback = instance.render();
  assert.equal(fallback.props.selectable, true);
  assert.equal(fallback.props.children, h.text);
  await h.nodes(tree, n => n.props.accessibilityLabel === "Copy prompt")[0].props.onPress();
  assert.deepEqual(h.calls, [h.text]);
});

for (const [file, name] of components) {
  test(`${name}: Large and XL enlarge visible text and line heights without enlarging icons`, () => {
    const rendered = scale => {
      const h = harness(file, name, async () => {}, "ios", scale);
      const tree = h.render();
      const styles = h.nodes(tree, n => n.type === "Text").map(n => Object.assign({}, ...[n.props.style].flat())).filter(s => s.fontSize);
      const icons = h.nodes(tree, n => n.type === "Glyph").map(n => n.props.size);
      return { styles, icons };
    };
    const base = rendered(1);
    assert.ok(base.styles.length > 0);
    assert.ok(base.icons.length > 0);
    for (const scale of [1.15, 1.3]) {
      const large = rendered(scale);
      assert.deepEqual(large.icons, base.icons);
      assert.equal(large.styles.length, base.styles.length);
      large.styles.forEach((style, i) => {
        assert.ok(style.fontSize > base.styles[i].fontSize);
        if (base.styles[i].lineHeight) assert.ok(style.lineHeight > base.styles[i].lineHeight);
      });
    }
  });
}

for (const variant of ["document", "compact", "terminal"]) {
  test(`markdown ${variant}: body, heading and line heights scale, task icon stays the same size`, () => {
    const rendered = scale => {
      const h = harness("client/components/markdown/markdown-view.tsx", "MarkdownView", async () => {}, "ios", scale);
      h.props.variant = variant;
      h.props.text = "# Heading\n\nBody text\n\n- [x] Task text";
      const tree = h.render();
      const styles = h.nodes(tree, n => n.type === "Text").map(n => Object.assign({}, ...[n.props.style].flat())).filter(s => s.fontSize);
      return { styles, icons: h.nodes(tree, n => n.type === "Glyph").map(n => n.props.size) };
    };
    const base = rendered(1);
    assert.ok(base.styles.length >= 3);
    assert.ok(base.icons.length > 0);
    for (const scale of [1.15, 1.3]) {
      const large = rendered(scale);
      assert.deepEqual(large.icons, base.icons);
      large.styles.forEach((style, i) => {
        assert.ok(style.fontSize > base.styles[i].fontSize);
        if (base.styles[i].lineHeight) assert.ok(style.lineHeight > base.styles[i].lineHeight);
      });
    }
  });
}
