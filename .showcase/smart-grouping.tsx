/** Offline integration fixture. The scroll container and turn footers belong to Paseo. */
import React from "react";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { LiveToolCallRenderer } from "../client/live-renderers";
import { buildToolCallPayload, type ToolCallSourceItem } from "../client/tool-call-data";
import { initializeEnhancerPreferences, updateEnhancerPreferences } from "../client/preferences";

const colors = {
  surface0: "#191b1b", surface1: "#222525", surface2: "#282b2b", border: "#363939",
  foreground: "#f2f3f5", foregroundMuted: "#a3a6ad", accent: "#7aa2f7", accentForeground: "#0f0f11",
  statusSuccess: "#4cb782", statusWarning: "#d9a53f", statusDanger: "#f2555a",
};

type Row = ToolCallSourceItem & { id: string; agent?: string; index?: number };

function note(id: string, name = "Bash", label = "npm run typecheck"): Row {
  return { id, name, status: "completed", detail: { type: "plain_text", label, text: "Completed" } };
}

function Chat({ rows }: { rows: Row[] }) {
  return (
    <div data-testid="agent-chat-scroll">
      <div>
        {rows.map((row) => (
          <div key={row.id} data-index={row.index} data-history-row-id={row.id}
            data-message-id={row.id} data-plugin-row={row.name === "reply" ? undefined : "true"}>
            {row.name === "reply" ? <p>All checks passed.</p> : (
              <LiveToolCallRenderer
                agentId={row.agent ?? "pm"}
                item={{ type: "plugin", kind: "omp-tool-call", version: 1,
                  data: buildToolCallPayload({ callId: row.id, ...row }, "complete") }}
                timestamp={new Date(1700000000000)}
                theme={{ colors }}
                host={{ id: "local", label: "Local" }}
                layout={{ compact: innerWidth < 500, platform: "web" }}
              />
            )}
            <footer style={{ padding: "10px 4px", color: "#9ca3a3", fontSize: 12 }}>⑂　11:42 AM</footer>
          </div>
        ))}
      </div>
      <aside>Permission required</aside>
    </div>
  );
}

const root = createRoot(document.getElementById("root")!);
const tick = () => new Promise<void>((resolve) => setTimeout(resolve, 0));
async function show(rows: Row[], second?: Row[]) {
  flushSync(() => root.render(<><Chat rows={rows} />{second && <Chat rows={second} />}</>));
  await tick();
}

function check(ok: unknown, reason: string) {
  if (!ok) throw new Error(reason);
}
function visible(selector: string) {
  return Array.from(document.querySelectorAll<HTMLElement>(selector)).filter(e => e.getClientRects().length);
}
function summary() {
  const buttons = visible("button[data-bc-activity]");
  check(buttons.length === 1, "expected one summary, got " + buttons.length);
  return buttons[0]!;
}

async function test() {
  localStorage.setItem("@paseo:app-settings", JSON.stringify({ language: "en" }));
  let values = { preferences: { smartGrouping: true, paseoToolFolding: false }, legacyMigrated: true };
  await initializeEnhancerPreferences((async (_contract: unknown, input: { values?: typeof values }) => {
    if (input.values) values = input.values;
    return { status: input.values ? "saved" : "ready", values, revision: "1" };
  }) as Parameters<typeof initializeEnhancerPreferences>[0]);

  const a = note("a");
  const b = note("b", "agent_message", "Reviewer");
  const c = note("c", "task_notification", "Background command completed");
  await show([a]);
  check(!visible("button[data-bc-activity]").length && visible("footer").length === 1, "singleton");
  await show([a, b, c]);
  check(summary().textContent === "1 command · 1 agent message · 1 task update", "mixed counts");
  check(visible("footer").length === 1 && visible("[data-bc-card]").length === 0, "one footer");
  check(visible("aside").length === 1, "host permissions must be visible");
  const arrow = getComputedStyle(summary(), "::before").transform;
  summary().click();
  await tick();
  check(visible("footer").length === 3 && visible("[data-bc-card]").length === 3, "restore all rows");
  check(summary().getAttribute("aria-expanded") === "true", "expanded disclosure");
  check(getComputedStyle(summary(), "::before").transform !== arrow, "disclosure direction");
  await show([a, b, c, note("d")]);
  check(summary().textContent?.startsWith("2 commands") && visible("footer").length === 4, "live append");
  summary().click();
  await tick();
  check(visible("footer").length === 1 && document.activeElement === summary(), "collapse and focus");
  await show([a, b, { ...c, status: "running" }]);
  check(visible("footer").length === 2, "running tool");
  await show([a, b, c]);
  check(visible("footer").length === 1, "stream completion");
  const last = document.querySelector('[data-history-row-id="c"]')!;
  last.removeAttribute("data-plugin-row");
  await tick();
  check(visible("[data-bc-card]").length === 1 && visible("footer").length === 2, "unknown row layout");
  last.setAttribute("data-plugin-row", "true");
  await tick();
  check(visible("footer").length === 1, "restored host marker");

  for (const barrier of [note("x", "reply"), note("x", "agent_needs_permission"),
    { ...note("x"), status: "failed" }, { ...note("x"), agent: "peer" }]) {
    await show([a, barrier, c]);
    check(visible("footer").length === 3 && !visible("button[data-bc-activity]").length, barrier.name);
  }
  await show([a, b], [a, b]);
  check(visible("button[data-bc-activity]").length === 2, "separate panes");
  visible("button[data-bc-activity]")[1]!.click();
  check(visible("footer").length === 3, "expand just one pane");

  await show([{ ...a, index: 2 }, { ...b, index: 5 }]);
  check(visible("footer").length === 2, "virtual history gap");
  await show([{ ...a, index: 2 }, { ...b, index: 3 }]);
  check(visible("footer").length === 1, "adjacent virtual rows");
  await show([a, b, c]);
  const history = Array.from({ length: 120 }, (_, i) => note("history-" + i));
  await show(history);
  check(summary().textContent === "120 commands" && visible("footer").length === 1, "long history");
  await show([...history, a, b, c]);
  check(summary().textContent?.startsWith("121 commands"), "append to collapsed history");
  summary().click();
  check(visible("footer").length === 123, "long history restored");
  await show([a, b, c]);
  localStorage.setItem("@paseo:app-settings", JSON.stringify({ language: "zh-CN" }));
  await updateEnhancerPreferences({ smartGrouping: false });
  await tick();
  check(visible("footer").length === 3 && !document.querySelector("[data-bc-activity]"), "disable");
  await updateEnhancerPreferences({ smartGrouping: true });
  await tick();
  check(summary().textContent === "1 条命令 · 1 条智能体消息 · 1 条任务通知", "re-enable in Chinese");
  root.unmount();
  check(!Array.from(document.querySelectorAll("style")).some(s => s.textContent.includes("data-bc-activity")), "cleanup");
  document.title = "PASS";
}

void test().catch(error => { document.title = String(error); });
