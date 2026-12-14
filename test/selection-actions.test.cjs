const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { resolve } = require("node:path");
const { runInThisContext } = require("node:vm");
const test = require("node:test");
const ts = require("typescript");

function loadSelectionActions(globals = {}) {
  const filename = resolve(__dirname, "..", "client/components/selection-actions.ts");
  const source = ts.transpileModule(readFileSync(filename, "utf8"), {
    fileName: filename,
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2020,
      jsx: ts.JsxEmit.ReactJSX,
    },
  }).outputText;
  const mod = { exports: {} };
  const mocks = {
    react: { useEffect: () => {} },
    "react-native": { Platform: { OS: "web" } },
    "@getpaseo/plugin/client/ui": { copyText: async () => {} },
    "./theme-tokens": { radius: { block: 8, chip: 4 } },
  };
  const keys = Object.keys(globals);
  const values = keys.map((k) => globals[k]);
  runInThisContext(`(function(require,module,exports${keys.length ? "," + keys.join(",") : ""}){${source}\n})`, {
    filename,
  })((id) => mocks[id], mod, mod.exports, ...values);
  return mod.exports;
}

class FakeTextArea {
  constructor(value = "") {
    this.value = value;
    this.selectionStart = value.length;
    this.selectionEnd = value.length;
    this.focused = false;
    this.events = [];
  }
  focus() {
    this.focused = true;
  }
  setSelectionRange(start, end) {
    this.selectionStart = start;
    this.selectionEnd = end;
  }
  dispatchEvent(ev) {
    this.events.push(ev);
    return true;
  }
  querySelectorAll() {
    return [];
  }
}

function makeNode(parent, composers = []) {
  return {
    parentElement: parent,
    querySelectorAll: (sel) => (sel === "[data-composer-input]" ? composers : []),
  };
}

test("insertQuotedIntoComposer targets the owning agent via SDK client.composers (#49)", () => {
  const inserted = [];
  const focused = [];
  const composersByAgent = {
    "agent-a": [
      {
        prompt: "draft on A",
        insertText: (text) => inserted.push({ agent: "agent-a", text }),
        focus: async () => { focused.push("agent-a"); },
      },
    ],
    "agent-b": [
      {
        prompt: "",
        insertText: (text) => inserted.push({ agent: "agent-b", text }),
        focus: async () => { focused.push("agent-b"); },
      },
    ],
  };

  const { installSelectionActions, insertQuotedIntoComposer } = loadSelectionActions({
    HTMLTextAreaElement: FakeTextArea,
    HTMLInputElement: class {},
    document: { querySelectorAll: () => [] },
  });

  const dispose = installSelectionActions({
    composers: ({ agentId }) => composersByAgent[agentId] ?? [],
  });

  assert.equal(insertQuotedIntoComposer("> hello\n\n", { agentId: "agent-b", anchor: null }), true);
  assert.equal(insertQuotedIntoComposer("> world\n\n", { agentId: "agent-a", anchor: null }), true);
  assert.deepEqual(inserted, [
    { agent: "agent-b", text: "> hello\n\n" },
    { agent: "agent-a", text: "\n\n> world\n\n" },
  ]);
  assert.deepEqual(focused, ["agent-b", "agent-a"]);

  dispose();
});

test("findScopedComposer selects the pane's own composer and refuses ambiguous multi-tab DOM fallback (#49)", () => {
  const composerA = new FakeTextArea("tab A");
  const composerB = new FakeTextArea("tab B");

  const fakeDocument = {
    querySelectorAll: (sel) => (sel === "[data-composer-input]" ? [composerA, composerB] : []),
    execCommand: () => false,
  };

  const { findScopedComposer, insertQuotedIntoComposer } = loadSelectionActions({
    HTMLTextAreaElement: FakeTextArea,
    HTMLInputElement: class {},
    Event: class { constructor(type) { this.type = type; } },
    document: fakeDocument,
  });

  // Tab B's pane encloses composerB only; workspace root encloses both A and B.
  const root = makeNode(null, [composerA, composerB]);
  const paneB = makeNode(root, [composerB]);
  const msgInPaneB = makeNode(paneB, []);
  assert.equal(findScopedComposer(msgInPaneB), composerB);

  // An anchor whose closest enclosing ancestor already holds both composers is ambiguous -> null
  const detachedInRoot = makeNode(root, []);
  assert.equal(findScopedComposer(detachedInRoot), null);
  assert.equal(
    insertQuotedIntoComposer("> quote\n\n", { agentId: null, anchor: detachedInRoot }, null),
    false,
  );
  assert.equal(composerA.value, "tab A", "must never overwrite another tab's composer");
});
