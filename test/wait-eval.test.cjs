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

const { buildToolCalloutData } = loadTs("client/tool-call-data.ts");
const { buildWaitData, formatWaitDuration } = loadTs("client/wait-details.ts");
const {
  buildEvalData,
  detectEvalOutputFormat,
  splitEvalOutputSteps,
  normalizeEvalKernel,
} = loadTs("client/eval-details.ts");
const { toolCardStartsExpanded } = loadTs("client/tool-collapse.ts");

/* -------------------------------------------------------------------- wait */

test("wait running with plain_text label and no text routes to wait card, not generic", () => {
  const result = buildToolCalloutData({
    name: "wait",
    status: "running",
    detail: {
      type: "plain_text",
      label: "Waiting for background work",
    },
  });

  assert.equal(result.tool, "wait");
  assert.equal(result.status, "running");
  assert.equal(result.title, "Waiting for background work");
  assert.equal(result.input, undefined);
  assert.equal(result.rawOutput, undefined);
  assert.equal(result.wait?.outcome, "waiting");
  assert.equal(result.wait?.summary, "Waiting for background work");
});

test("wait completed with settled bash job parses [took] duration, cwd hint, and clean output", () => {
  const result = buildToolCalloutData({
    name: "wait",
    status: "completed",
    detail: {
      type: "plain_text",
      label: "bash completed: pwsh -NoProfile -File word/build.ps1 -Harness",
      text: "exit 0\n\n\n[took 123.42s]\n[next call: cwd → C:\\Users\\abora\\zotero-next]",
    },
  });

  assert.equal(result.tool, "wait");
  assert.equal(result.wait?.outcome, "completed");
  assert.equal(result.wait?.settledJob?.kind, "bash");
  assert.equal(result.wait?.settledJob?.status, "completed");
  assert.equal(result.wait?.settledJob?.label, "pwsh -NoProfile -File word/build.ps1 -Harness");
  assert.equal(result.wait?.elapsed, "2m 3s");
  assert.equal(result.durationMs, 123420);
  assert.equal(result.wait?.output, "exit 0");
  assert.equal(result.wait?.hint, "cwd → C:\\Users\\abora\\zotero-next");
});

test("wait still running parses job list, window, and strips <system-notice>", () => {
  const result = buildToolCalloutData({
    name: "wait",
    status: "completed",
    detail: {
      type: "plain_text",
      label: "bash running: cargo build --release",
      text: [
        "## Still Running (1)",
        "",
        "- `bg_12` [bash] — cargo build --release",
        "",
        "No job finished within 30m. Nothing else left? Call `wait` again right away: it then blocks up to 30m.",
        "<system-notice>",
        "Nothing new after 30m5s of back-to-back waits.",
        "</system-notice>",
      ].join("\n"),
    },
  });

  assert.equal(result.tool, "wait");
  assert.equal(result.wait?.outcome, "still_running");
  assert.equal(result.wait?.window, "30m");
  assert.equal(result.wait?.jobsKind, "running");
  assert.equal(result.wait?.jobs.length, 1);
  assert.deepEqual(result.wait?.jobs[0], {
    id: "bg_12",
    kind: "bash",
    status: "running",
    label: "cargo build --release",
  });
  assert.equal(result.wait?.notice, "Nothing new after 30m5s of back-to-back waits.");
  assert.ok(!result.wait?.hint?.includes("<system-notice>"));

  const decimalWindow = buildToolCalloutData({
    name: "wait",
    status: "completed",
    detail: {
      type: "plain_text",
      label: "No service finished within 5.0s.",
      text: "No service finished within 5.0s. Nothing else left? Call `wait` again right away.",
    },
  });
  assert.equal(decimalWindow.wait?.outcome, "still_running");
  assert.equal(decimalWindow.wait?.window, "5.0s");
  assert.equal(decimalWindow.title, "No service finished within 5.0s");
});

test("wait interrupted and idle with finished earlier jobs parse cleanly", () => {
  const interrupted = buildToolCalloutData({
    name: "wait",
    status: "completed",
    detail: {
      type: "plain_text",
      label: "Wait interrupted by message.",
      text: "Wait interrupted by message.",
    },
  });
  assert.equal(interrupted.tool, "wait");
  assert.equal(interrupted.wait?.outcome, "interrupted");
  assert.equal(interrupted.title, "Wait interrupted by message");

  const idle = buildToolCalloutData({
    name: "wait",
    status: "completed",
    detail: {
      type: "plain_text",
      label: "Nothing to wait for: no background job is running.",
      text: [
        "Nothing to wait for: no background job is running.",
        "Finished earlier:",
        "- bg_2 [bash] completed 1m44s ago — jj squash",
        "- bg_1 [bash] completed 2m42s ago — cargo test",
      ].join("\n"),
    },
  });
  assert.equal(idle.tool, "wait");
  assert.equal(idle.wait?.outcome, "idle");
  assert.equal(idle.wait?.jobsKind, "finished");
  assert.equal(idle.wait?.jobs.length, 2);
  assert.equal(idle.wait?.jobs[0].id, "bg_2");
  assert.equal(idle.wait?.jobs[0].age, "1m44s ago");
});

test("formatWaitDuration formats ms, seconds, minutes, and hours", () => {
  assert.equal(formatWaitDuration(420), "420ms");
  assert.equal(formatWaitDuration(5200), "5.2s");
  assert.equal(formatWaitDuration(30450), "30s");
  assert.equal(formatWaitDuration(123420), "2m 3s");
  assert.equal(formatWaitDuration(3660000), "1h 1m");
});

/* -------------------------------------------------------------------- eval */

test("omp plain_text eval routes to eval card instead of note card", () => {
  const result = buildToolCalloutData({
    name: "eval",
    status: "completed",
    detail: {
      type: "plain_text",
      label: "eval",
      text: '{"ok": true, "count": 42}',
    },
  });

  assert.equal(result.tool, "eval");
  assert.equal(result.evalData?.steps.length, 1);
  assert.equal(result.evalData?.steps[0].outputFormat, "json");
  assert.equal(result.evalData?.steps[0].output, '{"ok": true, "count": 42}');
});

test("omp plain_text eval while running routes to eval streaming state, not generic", () => {
  const result = buildToolCalloutData({
    name: "eval",
    status: "running",
    detail: {
      type: "plain_text",
      label: "eval",
    },
  });

  assert.equal(result.tool, "eval");
  assert.equal(result.status, "running");
  assert.equal(result.evalData?.streaming, true);
  assert.equal(result.evalData?.steps.length, 0);
  assert.equal(result.input, undefined);
});

test("eval detects multi-step sections, JSON, diff, and Python traceback", () => {
  assert.equal(detectEvalOutputFormat('{"a": 1}\n{"a": 2}'), "json");
  assert.equal(
    detectEvalOutputFormat("diff --git a/x.ts b/x.ts\n--- a/x.ts\n+++ b/x.ts\n@@ -1 +1 @@\n-old\n+new"),
    "diff",
  );
  assert.equal(
    detectEvalOutputFormat(
      'Traceback (most recent call last):\n  File "main.py", line 3, in <module>\nValueError: bad',
    ),
    "traceback",
  );

  const multi = splitEvalOutputSteps(
    [
      "== Load data",
      '{"rows": 42}',
      "== Verify",
      "PASS all checks",
    ].join("\n"),
    true,
  );
  assert.equal(multi.length, 2);
  assert.equal(multi[0].title, "Load data");
  assert.equal(multi[0].status, "completed");
  assert.equal(multi[0].outputFormat, "json");
  assert.equal(multi[1].title, "Verify");
  assert.equal(multi[1].status, "running");
  assert.equal(multi[1].outputFormat, "terminal");
});

test("structured eval with cells, code, language, and phases preserves all steps", () => {
  const result = buildToolCalloutData({
    name: "eval",
    status: "completed",
    detail: {
      type: "unknown",
      input: {
        language: "py",
        title: "Analyze dataset",
        code: "print('hello')",
        reset: true,
      },
      output: {
        details: {
          language: "py",
          durationMs: 312,
          steps: [
            { title: "Load", code: "df = load()", output: '{"rows": 10}', durationMs: 110 },
            { title: "Summary", logs: ["computed mean"], output: "OK mean=4.2", durationMs: 202 },
          ],
        },
      },
    },
  });

  assert.equal(result.tool, "eval");
  assert.equal(result.title, "Analyze dataset");
  assert.equal(result.durationMs, 312);
  assert.equal(result.evalData?.kernel, "python");
  assert.equal(result.evalData?.reset, true);
  assert.equal(result.evalData?.steps.length, 2);
  assert.equal(result.evalData?.steps[0].outputFormat, "json");
  assert.deepEqual(result.evalData?.steps[1].logs, ["computed mean"]);
  assert.equal(normalizeEvalKernel("rs"), "rust");
});

test("toolCardStartsExpanded counts wait and evalData lines accurately", () => {
  const prefs = {
    expandWhileRunning: true,
    collapseTools: ["other"],
    collapseLineLimit: 5,
  };

  const runningWait = buildToolCalloutData({
    name: "wait",
    status: "running",
    detail: { type: "plain_text", label: "Waiting for background work" },
  });
  assert.equal(toolCardStartsExpanded(runningWait, prefs), true);

  const longEval = buildToolCalloutData({
    name: "eval",
    status: "completed",
    detail: {
      type: "plain_text",
      label: "eval",
      text: Array.from({ length: 20 }, (_, i) => `line ${i}`).join("\n"),
    },
  });
  assert.equal(toolCardStartsExpanded(longEval, prefs), false);
});

test("toolCardStartsExpanded: alwaysFold folds running and failed cards but keeps questions open", () => {
  const base = { expandWhileRunning: true, collapseTools: [], collapseLineLimit: 0, alwaysFold: false };
  const failed = buildToolCalloutData({ name: "eval", status: "failed", detail: { type: "plain_text", label: "eval", text: "boom" } });
  const running = buildToolCalloutData({ name: "wait", status: "running", detail: { type: "plain_text", label: "Waiting" } });
  assert.equal(toolCardStartsExpanded(failed, base), true);
  assert.equal(toolCardStartsExpanded(running, base), true);
  const fold = { ...base, alwaysFold: true };
  assert.equal(toolCardStartsExpanded(failed, fold), false);
  assert.equal(toolCardStartsExpanded(running, fold), false);
  const ask = buildToolCalloutData({ name: "ask", status: "completed", detail: { input: { questions: [{ question: "Pick a runtime?", options: [{ label: "Node.js" }] }] } } });
  assert.equal(ask.tool, "ask");
  assert.equal(toolCardStartsExpanded(ask, fold), true);
});

test("isStandaloneWait renders live and bare interrupted waits as one card, and settled waits collapsible", () => {
  const { isStandaloneWait } = loadTs("client/components/wait-callout.tsx", {
    react: {},
    "react-native": { Pressable: "Pressable", StyleSheet: { create: (x) => x }, Text: "Text", View: "View" },
    "@getpaseo/plugin/client/react-native": {},
  });
  const { isStandaloneEval } = loadTs("client/components/eval-callout.tsx", {
    react: {},
    "react-native": { Pressable: "Pressable", StyleSheet: { create: (x) => x }, Text: "Text", View: "View" },
    "@getpaseo/plugin/client/react-native": {},
  });

  assert.equal(
    isStandaloneWait({ outcome: "waiting", summary: "Waiting for background work", jobs: [] }, true, false),
    true,
  );
  assert.equal(
    isStandaloneWait({ outcome: "interrupted", summary: "Wait interrupted by message", jobs: [] }, false, false),
    true,
  );
  assert.equal(
    isStandaloneWait(
      { outcome: "interrupted", summary: "Wait interrupted", jobs: [], notice: "Extra info" },
      false,
      false,
    ),
    false,
  );
  assert.equal(
    isStandaloneWait({ outcome: "completed", summary: "bash completed", jobs: [] }, false, false),
    false,
  );
  assert.equal(
    isStandaloneWait({ outcome: "still_running", summary: "1 job still running", jobs: [] }, false, false),
    false,
  );

  assert.equal(isStandaloneEval({ steps: [] }, true), true);
  assert.equal(isStandaloneEval({ steps: [{ code: "1 + 1" }] }, true), false);
  assert.equal(isStandaloneEval({ steps: [], error: "boom" }, true), false);
  assert.equal(isStandaloneEval({ steps: [] }, false), false);
});
