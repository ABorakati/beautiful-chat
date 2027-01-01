const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { dirname, resolve } = require("node:path");
const test = require("node:test");
const { runInThisContext } = require("node:vm");
const ts = require("typescript");

function load(filename, localRequire = (id) => load(resolve(dirname(filename), id + ".ts"))) {
  const code = ts.transpileModule(readFileSync(filename, "utf8"), {
    fileName: filename,
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, jsx: ts.JsxEmit.ReactJSX },
  }).outputText;
  const exports = {};
  runInThisContext(`(function(require,exports){${code}\n})`, { filename })(localRequire, exports);
  return exports;
}

const { toolCardStartsExpanded } = load(resolve(__dirname, "../client/tool-collapse.ts"));
const { buildToolCallPayload, buildToolCalloutData } = load(resolve(__dirname, "../client/tool-call-data.ts"));
const preferences = {
  collapseFailedDetails: true, expandWhileRunning: true, collapseTools: ["shell", "other"], collapseLineLimit: 0,
};
const failure = {
  name: "task_notification", status: "failed", error: { message: "Build failed" },
  metadata: { source: "claude_task_notification", status: "failed" },
  detail: { type: "plain_text", label: "npm run build", text: "Error: exited with code 1" },
};

function startsExpanded(item, prefs = {}, phase = "complete") {
  const source = buildToolCallPayload(item, phase);
  return toolCardStartsExpanded(buildToolCalloutData(source), { ...preferences, ...prefs }, source);
}

test("failed detail visibility is independent of grouping, tool selection and length", () => {
  for (const smartGrouping of [true, false]) {
    for (const groupFailedCalls of [true, false]) {
      const prefs = { smartGrouping, groupFailedCalls, collapseTools: [], collapseLineLimit: 50 };
      assert.equal(startsExpanded(failure, prefs), false);
      assert.equal(startsExpanded(failure, { ...prefs, collapseFailedDetails: false }), true);
    }
  }
  const shell = { name: "Bash", status: "failed", detail: { type: "shell", exitCode: 7 } };
  assert.equal(startsExpanded(shell), false);
  assert.equal(startsExpanded({ ...shell, status: "running" }), true);
  assert.equal(startsExpanded({ ...shell, status: "completed", detail: { type: "shell" } }), false);
});

test("alerts, questions and streaming errors stay open even when drawn as notes", () => {
  for (const name of ["ask", "AskUserQuestion", "agent_needs_permission", "agent_errored", "plan_approval"]) {
    assert.equal(startsExpanded({ ...failure, name }), true, name);
  }
  for (const event of ["permission-required", "errored"]) {
    assert.equal(startsExpanded({ ...failure, name: "agent_message", agentMessage: { event } }), true);
  }
  assert.equal(startsExpanded({ ...failure, detail: { type: "plain_text", text: "Proceed?" } }), true);
  assert.equal(startsExpanded(failure, {}, "streaming"), true);
});

test("a collapsed failure keeps its red label and respects subsequent header clicks", () => {
  // Render the real note card while stubbing native controls and the other tool bodies.
  let chosen = null;
  const { ToolCallout } = load(resolve(__dirname, "../client/components/tool-callouts.tsx"), (id) => {
    if (id === "react") return { useMemo: (fn) => fn(), useState: () => [chosen, (next) => { chosen = next; }] };
    if (id === "react/jsx-runtime") return require(id);
    if (id === "react-native") return {
      View: "View", Text: "Text", Pressable: "Pressable", StyleSheet: { create: (styles) => styles },
    };
    return { radius: {}, glowing: () => ({}), surfaceProps: () => ({}) };
  });
  const tokens = { fs: (n) => n, danger: "#f2555a", leading: 1 };
  const data = buildToolCalloutData(buildToolCallPayload(failure, "complete"));
  function render(collapseFailedDetails) {
    const defaultExpanded = startsExpanded(failure, { collapseFailedDetails });
    const tree = ToolCallout({ data, tokens, defaultExpanded });
    const find = (node, match) => {
      if (Array.isArray(node)) return node.map((child) => find(child, match)).find(Boolean);
      if (!node?.props) return undefined;
      return match(node) ? node : find(node.props.children, match);
    };
    const text = (value) => find(tree, (node) => node.props.children === value);
    assert.equal(text("failed").props.style.color, tokens.danger);
    return { expanded: Boolean(text(data.text)), press: find(tree, (node) => node.type === "Pressable").props.onPress };
  }
  const folded = render(true);
  assert.equal(folded.expanded, false);
  folded.press();
  const opened = render(true);
  assert.equal(opened.expanded, true);
  opened.press();
  assert.equal(render(false).expanded, false);
});
