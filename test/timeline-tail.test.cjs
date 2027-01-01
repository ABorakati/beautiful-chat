const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { resolve } = require("node:path");
const test = require("node:test");
const { runInThisContext } = require("node:vm");
const ts = require("typescript");

// Count actual store notifications, including ones React would discard after
// comparing the snapshot. Each test gets a fresh module and independent tails.
const filename = resolve(__dirname, "../client/timeline-tail.ts");
const code = ts.transpileModule(readFileSync(filename, "utf8"), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
}).outputText;
const load = runInThisContext(`(function(require,exports){${code}\n})`, { filename });

function harness() {
  const api = {};
  load(() => ({
    useCallback: (fn) => fn,
    useSyncExternalStore: (subscribe, read) => ({ subscribe, read }),
  }), api);
  return { note: api.noteTimelineItem, row: api.useIsTimelineTail };
}

test("a newer timestamp on the same tail advances the cutoff without waking readers", () => {
  const { note, row } = harness();
  const a = row("pm", "a");
  const b = row("pm", "b");
  const changes = [];
  const releaseA = a.subscribe(() => changes.push(["a", a.read()]));
  const releaseB = b.subscribe(() => changes.push(["b", b.read()]));
  assert.equal(a.read(), false);
  note("pm", "a", 10);
  note("pm", "a", 10);
  note("pm", "a", 20);
  note("pm", "b", 19);
  note("pm", "b", 20);
  assert.deepEqual(changes, [["a", true]]);
  note("pm", "b", 21);
  assert.deepEqual(changes, [["a", true], ["a", false], ["b", true]]);
  releaseA();
  releaseB();
});

test("releasing one pane preserves the other and stale cleanup cannot remove a new subscriber", () => {
  const { note, row } = harness();
  const item = row("pm", "same");
  const calls = [];
  const releaseFirst = item.subscribe(() => calls.push("first"));
  const releaseSecond = item.subscribe(() => calls.push("second"));
  note("pm", "same", 1);
  releaseFirst();
  note("pm", "other", 2);
  releaseSecond();
  note("pm", "same", 3);
  const again = row("pm", "same");
  assert.equal(again.read(), true);
  const releaseAgain = again.subscribe(() => calls.push("again"));
  releaseSecond();
  note("pm", "other", 4);
  releaseAgain();
  note("pm", "same", 5);
  assert.deepEqual(calls, ["first", "second", "second", "again"]);
});

test("thousands of mounted rows only notify the previous and next tail of the affected agent", () => {
  const { note, row } = harness();
  const calls = [];
  const releases = [];
  for (const agent of ["pm", "reviewer"]) {
    for (let i = 0; i < 3000; i++) {
      const key = "tool:" + i;
      const item = row(agent, key);
      releases.push(item.subscribe(() => calls.push([agent, key, item.read()])));
    }
  }
  note("reviewer", "tool:1", 1);
  note("pm", "tool:1", 1);
  calls.length = 0;
  note("pm", "tool:2999", 2);
  assert.deepEqual(calls, [["pm", "tool:1", false], ["pm", "tool:2999", true]]);
  assert.equal(row("reviewer", "tool:1").read(), true);
  for (const release of releases) release();
  note("pm", "tool:0", 3);
  assert.equal(calls.length, 2);
});
