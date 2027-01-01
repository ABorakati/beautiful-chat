const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { dirname, resolve } = require("node:path");
const test = require("node:test");
const { runInThisContext } = require("node:vm");
const ts = require("typescript");

// Exercise the same payload and card conversion as the live renderer.
function load(filename) {
  const code = ts.transpileModule(readFileSync(filename, "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
  }).outputText;
  const exports = {};
  const localRequire = (id) => load(resolve(dirname(filename), id + ".ts"));
  runInThisContext(`(function(require,exports){${code}\n})`, { filename })(localRequire, exports);
  return exports;
}

const { activityKind } = load(resolve(__dirname, "../client/activity-kind.ts"));
const { buildToolCallPayload, buildToolCalloutData } = load(resolve(__dirname, "../client/tool-call-data.ts"));

function kind(name, detail, extra = {}, phase = "complete", allowFailed) {
  const data = buildToolCallPayload({ name, detail, status: "completed", ...extra }, phase);
  return activityKind(data, buildToolCalloutData(data), allowFailed);
}

const note = { type: "plain_text", text: "Completed the review." };
const command = { ...note, label: "cd /c/Users/example/project; export PYTHONUTF8=1; python run.py" };

test("plain notes, shell labels and background task notifications have distinct counts", () => {
  assert.equal(kind("opaque", note), "note");
  assert.equal(kind("opaque", command), "command");
  assert.equal(kind("Bash", note), "command");
  assert.equal(kind("opaque", { ...note, text: "mkdir -p tmp; cd tmp" }), "command");
  assert.equal(kind("opaque", { ...note, label: 'Background command "test" completed' }), "background");
  assert.equal(kind("task_notification", command), "background");
  assert.equal(kind("agent_finished", { ...note, label: "Reviewer" }), "background");
});

test("incoming and sent agent messages count as messages even when quoting commands", () => {
  assert.equal(kind("agent_message", command), "message");
  assert.equal(kind("send_agent_prompt", {}), "message");
  assert.equal(kind("mcp__paseo__send_agent_prompt", {}), "message");
  assert.equal(kind("send_agent_message", note), "message");
  const send = (outcome) => kind("hub", {
    input: { op: "send", to: "peer", message: "ok" },
    output: { details: { receipts: [{ to: "peer", outcome }] } },
  });
  assert.equal(send("injected"), "message");
  assert.equal(send("failed"), null);
});

test("legacy agent_message events keep permission requests and failures in view", () => {
  for (const event of ["permission-required", "errored", "closed", "unknown"]) {
    assert.equal(kind("agent_message", note, { agentMessage: { event } }), null, event);
  }
  assert.equal(kind("agent_message", note, { agentMessage: { event: "finished" } }), "background");
});

test("regular completed tools use their typed cards", () => {
  assert.equal(kind("exec", { type: "shell", command: "echo ok", exitCode: 0 }), "command");
  assert.equal(kind("Read", { filePath: "app.ts" }), "read");
  assert.equal(kind("Edit", {}), "edit");
  assert.equal(kind("Write", {}), "edit");
  assert.equal(kind("Search", {}), "tool");
});

test("a normalized card must never disguise a non-successful or streaming source", () => {
  for (const status of ["running", "failed", "canceled", "pending", "executing", "unknown"]) {
    assert.equal(kind("Bash", {}, { status }), null, status);
  }
  assert.equal(kind("Bash", {}, {}, "streaming"), null);
  assert.equal(kind("Bash", { exitCode: 7 }), null);
  assert.equal(kind("task_notification", command, { metadata: { status: "failed" } }), null);
  assert.equal(kind("opaque", note, { error: { message: "Failure" } }), null);
  assert.equal(kind("mcp__test__run", { result: { isError: true } }), null);
});

test("questions, plans, permissions and warnings interrupt a group", () => {
  for (const name of [
    "ask", "AskUserQuestion", "request_user_input", "ExitPlanMode", "plan_approval", "speak",
    "agent_errored", "agent_needs_permission", "mcp__paseo__respond_to_permission",
  ]) {
    assert.equal(kind(name, note), null, name);
  }
  assert.equal(kind("opaque", { type: "plan" }), null);
  assert.equal(kind("opaque", { ...note, label: "Warning: check the log" }), null);
  assert.equal(kind("opaque", { ...note, text: "Proceed?" }), null);
  assert.equal(kind("opaque", note, { metadata: { level: "warning" } }), null);
});

test("only explicit failures opt into grouping and retain their activity kind", () => {
  const extra = {
    status: "failed",
    error: { message: "Background task failed with exit code 7" },
    metadata: { source: "claude_task_notification", status: "failed" },
  };
  const detail = { ...command, text: "Error: exit code 7" };
  assert.equal(kind("task_notification", detail, extra), null);
  assert.equal(kind("task_notification", detail, extra, "complete", true), "background");
  for (const [name, payload, expected] of [
    ["Bash", { type: "shell", command: "exit 7", exitCode: 7 }, "command"],
    ["Read", { filePath: "missing.txt" }, "read"],
    ["Edit", { output: { success: false } }, "edit"],
    ["opaque", { ...note, text: "失败" }, "note"],
    ["mcp__test__run", { result: { isError: true } }, "tool"],
    ["send_agent_prompt", {}, "message"],
  ]) {
    assert.equal(kind(name, payload, { status: "failed", error: extra.error }, "complete", true), expected, name);
  }
});

test("failure grouping leaves requests, live work and agent errors visible", () => {
  const failed = { status: "failed" };
  for (const name of [
    "ask", "AskUserQuestion", "request_user_input", "ExitPlanMode", "plan_approval",
    "agent_errored", "agent_needs_permission", "mcp__paseo__respond_to_permission",
  ]) {
    assert.equal(kind(name, note, failed, "complete", true), null, name);
  }
  for (const event of ["errored", "permission-required", "closed"]) {
    assert.equal(kind("agent_message", note, { ...failed, agentMessage: { event } }, "complete", true), null);
  }
  for (const detail of [
    { type: "plan" }, { ...note, text: "Proceed?" }, { ...note, label: "Approval required" },
    { status: "running" }, { output: { status: "pending" } },
  ]) {
    assert.equal(kind("opaque", detail, failed, "complete", true), null);
  }
  assert.equal(kind("task_notification", command, failed, "streaming", true), null);
  for (const status of ["running", "pending", "canceled", "executing", "unknown"]) {
    assert.equal(kind("Bash", command, { status }, "complete", true), null, status);
  }
  const data = buildToolCallPayload({ name: "Bash", detail: command, ...failed }, "complete");
  assert.equal(activityKind(data, { ...buildToolCalloutData(data), status: "completed" }, true), null);
});

test("opting in never counts a completed card with hidden failure indicators", () => {
  assert.equal(kind("Bash", { exitCode: 7 }, {}, "complete", true), null);
  assert.equal(kind("opaque", { ...note, text: "Error: exit code 7" }, {}, "complete", true), null);
  assert.equal(kind("task_notification", command, { metadata: { status: "failed" } }, "complete", true), null);
  assert.equal(kind("opaque", command, { error: "failure" }, "complete", true), null);
});
