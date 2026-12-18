const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { createRequire } = require("node:module");
const { dirname, resolve } = require("node:path");
const { runInThisContext } = require("node:vm");
const test = require("node:test");
const ts = require("typescript");

function loadTs(relPath, { reducedMotion = false } = {}) {
  const effects = [];
  const springCalls = [];
  const timingCalls = [];

  const react = {
    Component: class Component {
      constructor(props) {
        this.props = props;
      }
    },
    useState: (initial) => [typeof initial === "function" ? initial() : initial, () => {}],
    useMemo: (fn) => fn(),
    useCallback: (fn) => fn,
    useEffect: (fn) => effects.push(fn),
    useRef: (value) => ({ current: value }),
    useSyncExternalStore: (_sub, get) => get(),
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
    Image: "Image",
    Modal: "Modal",
    Platform: { OS: "web", select: (m) => m.web ?? m.default },
    Easing: {
      quad: (t) => t * t,
      cubic: (t) => t * t * t,
      out: (fn) => fn,
      inOut: (fn) => fn,
    },
    StyleSheet: {
      create: (styles) => styles,
      flatten: (s) => (Array.isArray(s) ? Object.assign({}, ...s.filter(Boolean)) : s ?? {}),
    },
    Animated: {
      Value: class Value {
        constructor(v) {
          this.value = v;
        }
        setValue(v) {
          this.value = v;
        }
        interpolate(cfg) {
          return cfg;
        }
      },
      View: "Animated.View",
      spring: (val, cfg) => {
        springCalls.push({ from: val.value, ...cfg });
        return { start() {}, stop() {} };
      },
      timing: (val, cfg) => {
        timingCalls.push({ from: val.value, ...cfg });
        return { start() {}, stop() {} };
      },
      parallel: (anims) => ({
        start: () => anims.forEach((a) => a.start()),
        stop: () => anims.forEach((a) => a.stop()),
      }),
      sequence: () => ({ start() {}, stop() {} }),
      loop: () => ({ start() {}, stop() {} }),
    },
  };

  const prevMatchMedia = globalThis.matchMedia;
  globalThis.matchMedia = () => ({ matches: reducedMotion });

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
      if (id === "@getpaseo/plugin") {
        return {
          defineSettings: (x) => x,
          settingsRpc: (id) => ({ id }),
          defineRpc: (x) => x,
        };
      }
      if (id === "@getpaseo/plugin/client/ui") {
        return {
          Markdown: "Markdown",
          ScrollView: "ScrollView",
          useToast: () => ({ show() {}, error() {} }),
          useClipboard: () => ({ copy: async () => {} }),
        };
      }
      if (id === "@getpaseo/plugin/client/react-native") {
        return {
          useAgent: () => undefined,
          usePaseo: () => ({}),
          useRevealedText: (t) => t,
          useRpc: () => async () => ({}),
        };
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

  const exports = load(relPath);
  const cleanup = () => {
    if (prevMatchMedia === undefined) delete globalThis.matchMedia;
    else globalThis.matchMedia = prevMatchMedia;
  };
  return { exports, effects, springCalls, timingCalls, cleanup };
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

test("UserMessage applies Expressive Jelly Pop-In on Animated.View when animateEntrance is true", () => {
  const ctx = loadTs("client/components/user-message.tsx");
  try {
    const tree = ctx.exports.UserMessage({
      text: "hello world",
      tokens,
      variant: "glass",
      animateEntrance: true,
    });
    assert.equal(tree.type, "Animated.View");
    assert.ok(Array.isArray(tree.props.style));
    const animStyle = tree.props.style[1];
    assert.equal(animStyle.transformOrigin, "100% 100%");
    assert.equal(animStyle.opacity.value, 0);

    ctx.effects.forEach((fn) => fn());
    assert.equal(ctx.timingCalls.length, 1);
    assert.equal(ctx.timingCalls[0].duration, 70);
    assert.equal(ctx.springCalls.length, 3);
    assert.equal(ctx.springCalls[0].from, 76);
    assert.equal(ctx.springCalls[1].from, 0.76);
    assert.equal(ctx.springCalls[2].from, 0.56);
  } finally {
    ctx.cleanup();
  }
});

test("UserMessage uses bottom center origin for rail variant and plain View when disabled or reduced motion", () => {
  const railCtx = loadTs("client/components/user-message.tsx");
  try {
    const railTree = railCtx.exports.UserMessage({
      text: "rail prompt",
      tokens,
      variant: "rail",
      animateEntrance: true,
    });
    assert.equal(railTree.type, "Animated.View");
    assert.equal(railTree.props.style[1].transformOrigin, "50% 100%");

    const staticTree = railCtx.exports.UserMessage({
      text: "history prompt",
      tokens,
      variant: "glass",
      animateEntrance: false,
    });
    assert.equal(staticTree.type, "View");
  } finally {
    railCtx.cleanup();
  }

  const reducedCtx = loadTs("client/components/user-message.tsx", { reducedMotion: true });
  try {
    const reducedTree = reducedCtx.exports.UserMessage({
      text: "reduced motion prompt",
      tokens,
      variant: "glass",
      animateEntrance: true,
    });
    assert.equal(reducedTree.type, "View");
  } finally {
    reducedCtx.cleanup();
  }
});

test("shouldPopPrompt fires once for fresh messages when enabled and ignores history or disabled toggle", () => {
  const ctx = loadTs("client/live-renderers.tsx");
  try {
    const { shouldPopPrompt } = ctx.exports;
    const now = 1_700_000_000_000;
    assert.equal(shouldPopPrompt("a:1", now - 200, false, now), false);
    assert.equal(shouldPopPrompt("a:2", now - 20_000, true, now), false);
    assert.equal(shouldPopPrompt("a:3", now - 200, true, now), true);
    assert.equal(shouldPopPrompt("a:3", now - 200, true, now), false);
  } finally {
    ctx.cleanup();
  }
});

test("promptPopIn preference defaults to true and validates in schema", () => {
  const prefCtx = loadTs("client/preferences.ts");
  const schemaCtx = loadTs("shared/settings.ts");
  try {
    assert.equal(prefCtx.exports.DEFAULT_PREFERENCES.promptPopIn, true);
    assert.deepEqual(schemaCtx.exports.preferenceOverridesSchema.parse({ promptPopIn: false }), {
      promptPopIn: false,
    });
  } finally {
    prefCtx.cleanup();
    schemaCtx.cleanup();
  }
});
