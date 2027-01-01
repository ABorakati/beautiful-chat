/** Offline integration fixture. The scroll container and turn footers belong to Paseo. */
import React from "react";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { embedFonts } from "../client/components/embed-fonts";
import { LiveReasoningRenderer, LiveToolCallRenderer } from "../client/live-renderers";
import { buildToolCallPayload, type ToolCallSourceItem } from "../client/tool-call-data";
import { initializeEnhancerPreferences, updateEnhancerPreferences } from "../client/preferences";

const colors = {
  surface0: "#181b1a", surface1: "#1e2120", surface2: "#272a29", border: "#232625",
  foreground: "#fafafa", foregroundMuted: "#a1a5a4", accent: "#7aa2f7", accentForeground: "#0f0f11",
  statusSuccess: "#4cb782", statusWarning: "#d9a53f", statusDanger: "#f2555a",
};

type Row = ToolCallSourceItem & {
  id: string; agent?: string; index?: number; nested?: boolean; size?: number;
  noFooter?: boolean; extraWrappers?: number; reasoning?: "complete" | "streaming";
};

function note(id: string, name = "Bash", label = "npm run typecheck"): Row {
  return { id, name, status: "completed", detail: { type: "plain_text", label, text: "Completed" } };
}

function Card({ row }: { row: Row }) {
  const theme = { colors, fontSize: { base: row.size ?? 14 } };
  const props = {
    agentId: row.agent ?? "pm", timestamp: new Date(1700000000000), theme,
    host: { id: "local", label: "Local" }, layout: { compact: innerWidth < 500, platform: "web" as const },
  };
  let surface = (
    <div style={{ display: "contents", wordBreak: "break-word" }}>
      {row.reasoning ? (
        <LiveReasoningRenderer {...props} item={{ type: "plugin", kind: "omp-reasoning", version: 1,
          data: { text: "Reviewing the test results.", phase: row.reasoning } }} />
      ) : (
        <LiveToolCallRenderer {...props} item={{ type: "plugin", kind: "omp-tool-call", version: 1,
          data: buildToolCallPayload({ callId: row.id, ...row }, "complete") }} />
      )}
    </div>
  );
  // Paseo's text wrapper sits inside withUnistyles' own display:contents
  // container on web. Keep both layers in the default fixture.
  for (let i = 0; i < (row.extraWrappers ?? 1); i++) {
    surface = <div style={{ display: "contents" }}>{surface}</div>;
  }
  return row.nested
    ? <div style={{ marginLeft: 1, borderLeft: "1px solid #232625", paddingLeft: 19 }}>{surface}</div>
    : surface;
}

let forkClicks = 0;
function Timing({ reply = false }: { reply?: boolean }) {
  return (
    <footer data-testid="turn-footer" style={{ marginTop: 20, paddingInline: 8, color: colors.foregroundMuted }}>
      <div style={{ display: "flex", gap: 8, minHeight: 56, paddingBottom: 32, alignItems: "center" }}>
        {reply && <button type="button" aria-label="Copy">Copy</button>}
        <button type="button" aria-label="Fork" onClick={() => forkClicks++}
          style={{ display: "flex", color: "inherit", padding: 0, border: 0, background: "none" }}>
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor"
            strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
            <path d="M4 9V4h5M4 4l9 9v7M14 9l5-5m-5 0h5v5" />
          </svg>
        </button>
        <span style={{ fontSize: 13 }} data-testid="turn-footer-timing-label">{reply ? "Worked for 1m 5s" : "11:42 AM"}</span>
      </div>
    </footer>
  );
}

function Chat({ rows }: { rows: Row[] }) {
  return (
    <div data-testid="agent-chat-scroll" style={{ padding: "0 17px" }}>
      <div>
        {rows.map((row) => (
          <div key={row.id} data-index={row.index} data-history-row-id={row.id}
            data-message-id={row.id} data-plugin-row={row.name === "reply" ? undefined : "true"}>
            <div style={{ padding: "0 8px" }}>
              {row.name === "reply" ? <p>All checks passed.</p> : <Card row={row} />}
            </div>
            {!row.noFooter && <Timing reply={row.name === "reply"} />}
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

async function checkScrollPosition() {
  const group: Row[] = Array.from({ length: 12 }, (_, i) => ({
    ...note("scroll-" + i), reasoning: i % 3 === 0 ? "complete" : undefined,
  }));
  await show(group);
  const chat = document.querySelector<HTMLElement>('[data-testid="agent-chat-scroll"]')!;
  const rows = chat.firstElementChild as HTMLElement;
  chat.style.cssText += ";height:260px;overflow:auto;overflow-anchor:none";
  rows.style.paddingBlock = "850px";
  const y = () => summary().getBoundingClientRect().top - chat.getBoundingClientRect().top;
  const near = (actual: number, expected: number, reason: string) =>
    check(Math.abs(actual - expected) <= 1, reason + " (" + actual + " vs " + expected + ")");
  const settle = () => new Promise<void>(resolve => setTimeout(resolve, 65));
  const button = summary();
  for (const offset of [90, -4]) {
    chat.scrollTop += y() - offset;
    const start = chat.scrollTop;
    button.focus({ preventScroll: true });
    for (const action of ["expand", "collapse"]) {
      const hostRow = summary().closest<HTMLElement>("[data-history-row-id]")!;
      summary().click();
      await tick();
      // Paseo's reading anchor tracks the row ID it measured before the click.
      if (hostRow.getClientRects().length) {
        chat.scrollTop += hostRow.getBoundingClientRect().top - chat.getBoundingClientRect().top - offset;
      }
      await settle();
      near(y(), offset, action + " moved the reading position");
      near(chat.scrollTop, start, action + " moved the scroll offset");
      check(summary() === button && document.activeElement === button, "same focused disclosure");
    }
  }

  // A group on virtual rows must also keep the first host row on live append.
  const indexed = group.map((row, index) => ({ ...row, index }));
  await show(indexed);
  check(summary() === button && summary().closest("[data-index]")?.getAttribute("data-index") === "0",
    "virtual disclosure must stay on the leading row");
  await show([...indexed, { ...note("appended"), index: indexed.length }]);
  check(summary() === button, "keep the header when the tail changes");
  await show(group);
  // The host can follow output twice, after commit and after the next measurement.
  // --dump-dom advances timers without necessarily delivering a compositor
  // scroll event, so model both the offset change and the event it produces.
  function followOutput() {
    chat.scrollTop = chat.scrollHeight;
    chat.dispatchEvent(new Event("scroll"));
  }
  rows.style.paddingBottom = "80px";
  chat.style.overflowAnchor = "auto";
  chat.dispatchEvent(new WheelEvent("wheel", { deltaY: 1000, bubbles: true }));
  followOutput();
  const bottom = chat.scrollTop;
  const position = y();
  button.click();
  await tick();
  followOutput();
  await settle();
  followOutput();
  await settle();
  near(y(), position, "late follow-output jump");
  button.click();
  await settle();
  near(chat.scrollTop, bottom, "round trip at bottom");
  button.click();
  await tick();
  chat.dispatchEvent(new WheelEvent("wheel", { deltaY: 50, bubbles: true }));
  chat.scrollTop += 50;
  const manual = chat.scrollTop;
  chat.dispatchEvent(new Event("scroll"));
  await settle();
  near(chat.scrollTop, manual, "do not fight a wheel scroll");
  button.click();
  await tick();
  button.click();
  button.click();
  await settle();
  check(summary() === button && button.getAttribute("aria-expanded") === "false", "rapid round trip");
  near(chat.scrollTop, bottom, "a canceled callback must not move the page");
  chat.removeAttribute("style");
  rows.removeAttribute("style");
  chat.style.padding = "0 17px";
}

async function test() {
  localStorage.setItem("@paseo:app-settings", JSON.stringify({ language: "en" }));
  let values = { preferences: {
    smartGrouping: true, groupReasoning: true, groupFailedCalls: true, collapseFailedDetails: true, paseoToolFolding: false,
  }, legacyMigrated: true };
  await initializeEnhancerPreferences((async (_contract: unknown, input: { values?: typeof values }) => {
    if (input.values) values = input.values;
    return { status: input.values ? "saved" : "ready", values, revision: "1" };
  }) as Parameters<typeof initializeEnhancerPreferences>[0]);

  const a = note("a");
  const b = note("b", "agent_message", "Reviewer");
  const c = note("c", "task_notification", "Background command completed");
  const first: Row = { ...note("first"), reasoning: "complete" };
  const lastTrace: Row = { ...note("last"), reasoning: "complete" };
  const shell: Row = { id: "middle", name: "shell", status: "completed",
    detail: { type: "shell", command: "npm run check", exitCode: 0 } };
  const failed = {
    ...note("failed", "task_notification", "npm run build"), status: "failed",
    detail: { type: "plain_text", label: "npm run build", text: "Error: build exited with code 1" },
    error: { message: "Build failed" }, metadata: { status: "failed" },
  };
  if (location.hash === "#preview") {
    embedFonts();
    const preview = [{ ...first, noFooter: true }, shell, { ...lastTrace, noFooter: true }, failed];
    await show(preview, preview);
    visible("button[data-bc-activity]")[1]!.click();
    await tick();
    (document.activeElement as HTMLElement)?.blur();
    return;
  }
  await show([a]);
  check(!visible("button[data-bc-activity]").length && visible("footer").length === 1, "singleton");
  await show([first, shell, { ...lastTrace, reasoning: "streaming" }]);
  check(summary().textContent === "Ran 1 command and recorded 1 reasoning summary" &&
    visible("footer").length === 1, "streaming reasoning remains separate");
  const mixed = [first, shell, lastTrace];
  await show(mixed);
  check(summary().textContent === "Ran 1 command and recorded 2 reasoning summaries" &&
    !document.querySelector("[data-bc-card]"), "one shell between two completed summaries");
  summary().click();
  await tick();
  const mixedCards = visible("[data-bc-card]");
  check(mixedCards.length === 3 && mixedCards[0]!.innerText.includes("Reasoning summary") &&
    mixedCards[1]!.innerText.includes("npm run check") && mixedCards[2]!.innerText.includes("Reasoning summary"),
    "mixed cards keep their reading order");
  check(getComputedStyle(visible('[data-testid="bc-reasoning-summary"]')[0]!).marginTop === "4px",
    "reasoning and tool cards share the compact spacing");
  mixedCards[0]!.querySelector<HTMLElement>('[role="button"]')!.click();
  await tick();
  check(mixedCards[0]!.innerText.includes("Reviewing the test results"), "open a reasoning card");
  summary().click();
  await tick();
  summary().click();
  await tick();
  check(visible("[data-bc-card]")[0]!.innerText.includes("Reviewing the test results"),
    "preserve individual reasoning choices across group toggles");
  summary().click();
  await tick();
  await show([first]);
  check(summary().textContent === "Recorded 1 reasoning summary", "compact single reasoning row");
  await show(mixed.map(row => ({ ...row, nested: true })));
  check(!visible("button[data-bc-activity]").length && visible("[data-bc-card]").length === 3,
    "reasoning inside an expanded native turn is never regrouped");
  await updateEnhancerPreferences({ groupReasoning: false });
  await show(mixed);
  check(!visible("button[data-bc-activity]").length && visible("footer").length === 3,
    "turning off reasoning grouping preserves the standalone cards");
  await updateEnhancerPreferences({ groupReasoning: true });
  await tick();
  // The duration above a group belongs to the previous reply. Only timing
  // slots inside the actual tool rows participate in the disclosure.
  const reply = note("prior", "reply");
  await show([reply]);
  const previous = visible("footer")[0]!;
  const original = getComputedStyle(previous).marginTop;
  const height = previous.getBoundingClientRect().height;
  await show([reply, a, b, c]);
  check(previous.isConnected && visible("footer").length === 1 && visible("footer")[0] === previous,
    "only the previous reply footer remains after folding");
  check(getComputedStyle(previous).marginTop === original && previous.getBoundingClientRect().height === height,
    "the reply keeps native spacing");
  const slot = previous.firstElementChild!;
  check(getComputedStyle(slot).borderRadius === "0px" && previous.innerText.includes("Worked for"),
    "reply duration is not a time card");
  summary().click();
  await tick();
  check(visible("footer").length === 4 && visible('button[aria-label="Copy"]').length === 1,
    "expand only the three task footers");
  check(getComputedStyle(slot).borderRadius === "0px" && previous.getBoundingClientRect().height === height,
    "opening a group does not style the preceding reply");
  summary().click();
  await tick();
  check(visible("footer").length === 1 && visible("footer")[0] === previous, "restore our own rows only");
  for (const extraWrappers of [1, 0, 2]) {
    // Standalone notification and incoming agent message between native turns.
    const run = [failed, c, b].map(row => ({ ...row, extraWrappers }));
    await show(run);
    check(summary().title.endsWith("1 failed") && visible("footer").length === 0,
      "flat notifications and messages fold through transparent wrappers");
    await show(run.map(row => ({ ...row, nested: true })));
    check(!visible("button[data-bc-activity]").length && visible("[data-bc-card]").length === 3,
      "a native indent still prevents nested summaries");
  }
  await show([a, b, c]);
  check(summary().textContent === "Ran 1 command, received 1 task update, and handled 1 agent message", "mixed counts");
  check(visible("footer").length === 0 && visible("[data-bc-card]").length === 0, "fold all task times");
  check(visible("aside").length === 1, "host permissions must be visible");
  const contentLeft = summary().parentElement!.getBoundingClientRect().left;
  const bounds = summary().getBoundingClientRect();
  check(bounds.left === contentLeft - 13 && bounds.height === 32, "native summary geometry");
  check(visible("[data-bc-label]")[0]!.getBoundingClientRect().left === contentLeft + 22, "label inset");
  check(getComputedStyle(summary()).fontSize === "14px", "native UI font");
  check(visible("[data-bc-lines]").length === 1, "summary icon");
  summary().click();
  await tick();
  check(visible("footer").length === 3 && visible("[data-bc-card]").length === 3, "restore all rows");
  check(summary().getAttribute("aria-expanded") === "true", "expanded disclosure");
  check(visible("[data-bc-down]").length === 1, "disclosure direction");
  check(getComputedStyle(summary()).borderRadius === "9999px", "expanded pill");
  const cards = visible("[data-bc-card]");
  for (const [i, card] of cards.entries()) {
    check(card.getBoundingClientRect().left === contentLeft + 1, "rail offset");
    check(card.firstElementChild?.getBoundingClientRect().left === contentLeft + 21, "nested indent");
    const time = visible("footer > div")[i]!.getBoundingClientRect();
    check(time.left === contentLeft + 21 && time.height === 26, "compact timestamp geometry");
    const face = card.firstElementChild!.firstElementChild!.getBoundingClientRect();
    check(time.right === face.right && time.top - face.bottom === 8, "card to time gap");
    if (i) check(face.top - visible("footer > div")[i - 1]!.getBoundingClientRect().bottom === 8,
      "time to card gap");
  }
  visible("footer button")[0]!.click();
  check(forkClicks === 1, "preserve the host fork button");
  await show([{ ...a, noFooter: true }, b, c]);
  const faces = visible("[data-bc-card] > div > div");
  check(faces[1]!.getBoundingClientRect().top - faces[0]!.getBoundingClientRect().bottom === 8,
    "adjacent card gap without a footer");
  await show([a, b, c, note("d")]);
  check(summary().textContent?.startsWith("Ran 2 commands") && visible("[data-bc-card]").length === 4, "live append");
  summary().click();
  await tick();
  check(visible("footer").length === 0 && document.activeElement === summary(), "collapse and focus");
  await show([a, b, { ...c, status: "running" }]);
  check(visible("footer").length === 1, "running tool");
  await show([a, b, c]);
  check(visible("footer").length === 0, "stream completion");
  const last = document.querySelector('[data-history-row-id="c"]')!;
  last.removeAttribute("data-plugin-row");
  await tick();
  check(visible("[data-bc-card]").length === 1 && visible("footer").length === 1, "unknown row layout");
  last.setAttribute("data-plugin-row", "true");
  await tick();
  check(visible("footer").length === 0, "restored host marker");

  await show([{ ...a, size: 17 }, b, c, { ...failed, size: 17 }]);
  check(getComputedStyle(summary()).fontSize === "17px", "custom UI size");
  const count = visible("[data-bc-failed]")[0]!;
  check(count.textContent === "1 failed" && count.getBoundingClientRect().right <= summary().getBoundingClientRect().right,
    "failure count remains visible on narrow screens");
  check(getComputedStyle(count).color === "rgb(242, 85, 90)", "failure color");
  await show([failed]);
  check(!visible("[data-bc-card]").length && summary().title.endsWith("1 failed"), "lone failure");
  summary().click();
  await tick();
  const failedCard = visible("[data-bc-card]")[0]!;
  check(failedCard.innerText.includes("failed") && !failedCard.innerText.includes("build exited"),
    "failed status stays visible without expanding the diagnostic");
  await updateEnhancerPreferences({ collapseFailedDetails: false });
  await tick();
  check(failedCard.innerText.includes("build exited"), "original diagnostics");
  await updateEnhancerPreferences({ collapseFailedDetails: true });
  await tick();
  check(!failedCard.innerText.includes("build exited"), "collapse a failed card independently");
  await show([a, { ...b, nested: true }]);
  check(visible("footer").length === 2, "native indent boundary");
  // The header of a long native turn can be outside the virtual window.
  // All twelve calls still belong to Paseo, including the failed one.
  const nativeRows = Array.from({ length: 12 }, (_, index) => ({
    ...(index === 7 ? failed : note(String(index), index < 6 ? "Bash" : index < 9 ? "Search" : "send_agent_prompt")),
    index, nested: true, noFooter: true,
  }));
  await show(nativeRows);
  check(visible("[data-bc-card]").length === 12 && !visible("button[data-bc-activity]").length,
    "Paseo's expanded turn owns the entire run");
  check(!document.querySelector("[data-bc-member],[data-bc-expanded]"), "no second rail");
  check(visible("[data-bc-card]")[7]!.innerText.includes("failed"), "native row keeps its failure label");
  const firstNative = visible("[data-bc-card]")[0]!.getBoundingClientRect();
  check(firstNative.left === contentLeft + 21, "single native indentation");
  await show([a, b, ...nativeRows, c, note("d")]);
  check(visible("button[data-bc-activity]").length === 2 && visible("[data-bc-card]").length === 12,
    "group only the work outside the native turn");
  await show(nativeRows.map(row => ({ ...row, nested: false })));
  check(summary().title.endsWith("1 failed"), "same rows outside the turn recover smart grouping");
  await show(nativeRows);
  check(visible("[data-bc-card]").length === 12, "restore native rows after reparenting");
  // Outside a native turn the same kinds of work use the host's sentence format.
  const flat = nativeRows.map(({ id, index }) => ({
    id, status: "completed", name: index < 6 ? "Bash" : index < 9 ? "custom" : "send_agent_prompt",
    detail: { type: "unknown" },
  }));
  await show(flat);
  check(summary().textContent === "Ran 6 commands, used 3 other tools, and sent message ×3",
    "standalone groups follow Paseo's summary format");
  await updateEnhancerPreferences({ groupFailedCalls: false });
  await tick();
  for (const barrier of [note("x", "reply"), note("x", "agent_needs_permission"),
    { ...note("x"), status: "failed" }, { ...note("x"), agent: "peer" }]) {
    await show([a, barrier, c]);
    check(visible("footer").length === 3 && !visible("button[data-bc-activity]").length, barrier.name);
  }
  await show([a, b], [a, b]);
  check(visible("button[data-bc-activity]").length === 2, "separate panes");
  visible("button[data-bc-activity]")[1]!.click();
  await tick();
  check(visible("[data-bc-card]").length === 2 && visible("footer").length === 2, "expand just one pane");

  await show([{ ...a, index: 2 }, { ...b, index: 5 }]);
  check(visible("footer").length === 2, "virtual history gap");
  await show([{ ...a, index: 2 }, { ...b, index: 3 }]);
  check(visible("footer").length === 0, "adjacent virtual rows");
  const windows = Array.from({ length: 14 }, (_, index) =>
    ({ ...note("page-" + index, index % 3 === 2 ? "reply" : "Bash"), index }));
  await show(windows.slice(0, 11));
  const stable = visible("button[data-bc-activity]")[2]!;
  let rewrites = 0;
  const watch = new MutationObserver(changes => { rewrites += changes.length; });
  watch.observe(stable, { childList: true, attributes: true, subtree: true });
  await show(windows.slice(3));
  watch.disconnect();
  check(!rewrites && stable.isConnected, "unrelated scroll must not rewrite surviving headers");
  check(visible("button[data-bc-activity]").length === 4, "virtual window shift");
  check(!document.querySelector("[data-bc-card]"), "no hidden detail trees after scrolling");
  await show([a, b, c]);
  const history = Array.from({ length: 120 }, (_, i) => note("history-" + i));
  await show(history);
  check(!document.querySelector("[data-bc-card]"), "folded history unmounts every card");
  check(summary().textContent === "Ran 120 commands" && visible("footer").length === 0, "long history");
  await show([...history, a, b, c]);
  check(summary().textContent?.startsWith("Ran 121 commands"), "append to collapsed history");
  summary().click();
  await tick();
  check(visible("[data-bc-card]").length === 123 && visible("footer").length === 123, "long history restored");
  summary().click();
  await tick();
  check(!document.querySelector("[data-bc-card]"), "release mounted details on collapse");
  await show([a, b, c]);
  localStorage.setItem("@paseo:app-settings", JSON.stringify({ language: "zh-CN" }));
  await updateEnhancerPreferences({ smartGrouping: false });
  await tick();
  check(visible("footer").length === 3 && !document.querySelector("[data-bc-activity]"), "disable");
  check(!document.querySelector("[data-bc-member],[data-bc-expanded],[data-bc-summary]"), "restore host rows");
  await updateEnhancerPreferences({ smartGrouping: true });
  await tick();
  check(summary().textContent === "运行了 1 个命令，收到了 1 条任务通知，并处理了 1 条智能体消息", "re-enable in Chinese");
  await checkScrollPosition();
  root.unmount();
  check(!Array.from(document.querySelectorAll("style")).some(s => s.textContent.includes("data-bc-activity")), "cleanup");
  document.title = "PASS";
}

void test().catch(error => { document.title = String(error); });
