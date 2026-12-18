const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { createRequire } = require("node:module");
const { dirname, resolve } = require("node:path");
const { runInThisContext } = require("node:vm");
const test = require("node:test");
const ts = require("typescript");

function loadComponent(relPath) {
  const react = {
    useState: (initial) => [typeof initial === "function" ? initial() : initial, () => {}],
    useMemo: (fn) => fn(),
    useCallback: (fn) => fn,
    useEffect() {},
    useRef: (value) => ({ current: value }),
  };

  const reactJsx = {
    Fragment: Symbol("Fragment"),
    jsx: (type, props) => ({ type, props: props ?? {} }),
    jsxs: (type, props) => ({ type, props: props ?? {} }),
  };

  const rn = {
    View: "View",
    Text: "Text",
    Pressable: "Pressable",
    ScrollView: "ScrollView",
    Image: "Image",
    Platform: { OS: "web", select: (m) => m.web ?? m.default },
    StyleSheet: {
      create: (styles) => styles,
      flatten: (s) => (Array.isArray(s) ? Object.assign({}, ...s.filter(Boolean)) : s ?? {}),
    },
    Animated: {
      Value: class Value {
        constructor(v) {
          this.v = v;
        }
        setValue(v) {
          this.v = v;
        }
      },
      View: "Animated.View",
      loop: () => ({ start() {}, stop() {} }),
      sequence: () => ({}),
      timing: () => ({}),
    },
  };

  const cache = new Map();
  function resolveModule(base) {
    for (const candidate of [base, `${base}.ts`, `${base}.tsx`]) {
      try {
        readFileSync(candidate, "utf8");
        return candidate;
      } catch {
        // try next extension
      }
    }
    return base;
  }

  function load(relative) {
    const filename = resolveModule(resolve(__dirname, "..", relative));
    if (cache.has(filename)) return cache.get(filename).exports;
    const mod = { exports: {} };
    cache.set(filename, mod);
    const compiled = ts.transpileModule(readFileSync(filename, "utf8"), {
      fileName: filename,
      compilerOptions: {
        module: ts.ModuleKind.CommonJS,
        target: ts.ScriptTarget.ES2020,
        jsx: ts.JsxEmit.ReactJSX,
      },
    }).outputText;
    const localRequire = (id) => {
      if (id === "react") return react;
      if (id === "react/jsx-runtime") return reactJsx;
      if (id === "react-native") return rn;
      if (id === "@getpaseo/plugin/client/react-native") {
        return { useRevealedText: (t) => t };
      }
      if (id.startsWith(".")) {
        return load(resolve(dirname(filename), id));
      }
      return createRequire(filename)(id);
    };
    runInThisContext(`(function(require,module,exports){${compiled}\n})`, { filename })(
      localRequire,
      mod,
      mod.exports,
    );
    return mod.exports;
  }

  return load(relPath);
}

const tokens = new Proxy(
  {
    fs: (n) => n,
    textScale: 1,
    leading: 1.4,
    isDark: true,
    boxShadow: {},
    fontUi: "Inter",
    fontMono: "Iosevka",
    fontCode: "Iosevka",
  },
  { get: (o, k) => (k in o ? o[k] : "#aaaaaa") },
);

function walk(node, visit) {
  if (!node || typeof node !== "object") return;
  if (Array.isArray(node)) {
    for (const item of node) walk(item, visit);
    return;
  }
  visit(node);
  if (node.props && node.props.children !== undefined) {
    walk(node.props.children, visit);
  }
}

function findTextNode(tree, text) {
  let found = null;
  walk(tree, (node) => {
    if (!found && node.type === "Text" && node.props?.children === text) {
      found = node;
    }
  });
  return found;
}

test("ToolCallout keeps toolPill single-line and non-shrinking beside long shell commands", () => {
  const { ToolCallout } = loadComponent("client/components/tool-callouts.tsx");
  const longCommand = '$ Get-ChildItem -Path "$env:TEMP" -Recurse -ErrorAction SilentlyContinue';
  const tree = ToolCallout({
    data: {
      tool: "shell",
      title: longCommand,
      status: "completed",
      shell: { command: longCommand.slice(2), stdout: "" },
    },
    tokens,
    defaultExpanded: false,
  });

  const pill = findTextNode(tree, "shell");
  assert.ok(pill, "expected shell tool pill");
  assert.equal(pill.props.numberOfLines, 1);
  assert.equal(pill.props.style.flexShrink, 0);

  const title = findTextNode(tree, longCommand);
  assert.ok(title, "expected command title text");
  assert.equal(title.props.numberOfLines, 1);
  assert.equal(title.props.style.flex, 1);
  assert.equal(title.props.style.minWidth, 0);
});

test("PaseoToolCallout keeps toolPill single-line and non-shrinking beside long titles", () => {
  const { PaseoToolCallout } = loadComponent("client/components/paseo-tool-callouts.tsx");
  const longTitle = "Create a very long agent title that would otherwise compress the tool pill";
  const tree = PaseoToolCallout({
    data: {
      tool: "create_agent",
      createAgent: {
        provider: "claude",
        title: longTitle,
        initialPrompt: "hello",
      },
    },
    tokens,
    defaultExpanded: false,
  });

  const pill = findTextNode(tree, "create_agent");
  assert.ok(pill, "expected create_agent tool pill");
  assert.equal(pill.props.numberOfLines, 1);
  assert.equal(pill.props.style.flexShrink, 0);

  const title = findTextNode(tree, longTitle);
  assert.ok(title, "expected title text");
  assert.equal(title.props.numberOfLines, 1);
  assert.equal(title.props.style.flex, 1);
  assert.equal(title.props.style.minWidth, 0);
});

test("WaitStandaloneCard keeps wait toolPill single-line and non-shrinking", () => {
  const { WaitStandaloneCard } = loadComponent("client/components/wait-callout.tsx");
  const summary = "Interrupted while waiting for a long background command to finish";
  const tree = WaitStandaloneCard({
    data: {
      outcome: "interrupted",
      summary,
      jobs: [],
    },
    running: false,
    tokens,
  });

  const pill = findTextNode(tree, "wait");
  assert.ok(pill, "expected wait tool pill");
  assert.equal(pill.props.numberOfLines, 1);
  assert.equal(pill.props.style.flexShrink, 0);

  const label = findTextNode(tree, summary);
  assert.ok(label, "expected summary text");
  assert.equal(label.props.numberOfLines, 1);
  assert.equal(label.props.style.flex, 1);
  assert.equal(label.props.style.minWidth, 0);
});
