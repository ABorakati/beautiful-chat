import type { ActivityKind } from "./activity-kind";
import { readHostAppSettings } from "./host-settings";

// Match Paseo's overview order, capitalization and list punctuation.
const labels: Record<ActivityKind, [string, string, string]> = {
  edit: ["made # edit", "made # edits", "编辑了 # 次"],
  command: ["ran # command", "ran # commands", "运行了 # 个命令"],
  read: ["read # file", "read # files", "读取了 # 个文件"],
  tool: ["used # other tool", "used # other tools", "使用了 # 个其他工具"],
  reasoning: ["recorded # reasoning summary", "recorded # reasoning summaries", "生成了 # 条推理摘要"],
  background: ["received # task update", "received # task updates", "收到了 # 条任务通知"],
  message: ["handled # agent message", "handled # agent messages", "处理了 # 条智能体消息"],
  note: ["recorded # note", "recorded # notes", "记录了 # 条备注"],
  sent: ["sent message", "sent message ×#", "发送了 # 条消息"],
};

let list: Intl.ListFormat | undefined;

function describe(group: Activity[], chinese: boolean) {
  const counts = new Map<ActivityKind, number>();
  let failed = 0;
  for (const activity of group) {
    counts.set(activity.kind, (counts.get(activity.kind) ?? 0) + 1);
    if (activity.failed) failed++;
  }
  const parts: string[] = [];
  for (const kind of Object.keys(labels) as ActivityKind[]) {
    const count = counts.get(kind);
    if (count) parts.push(labels[kind][chinese ? 2 : count === 1 ? 0 : 1].replace("#", String(count)));
  }
  const label = chinese && parts.length > 1
    ? `${parts.slice(0, -1).join("，")}，并${parts.at(-1)}`
    : (list ??= new Intl.ListFormat("en-US")).format(parts);
  return {
    label: label.charAt(0).toUpperCase() + label.slice(1),
    failure: failed ? (chinese ? `${failed} 项失败` : `${failed} failed`) : "",
  };
}

const ROW = '[data-history-row-id][data-message-id][data-plugin-row="true"]';
const CHAT = '[data-testid="agent-chat-scroll"]';
const FOOTER = '[data-testid="turn-footer"]:has([data-testid="turn-footer-timing-label"])';
// Only direct timing slots on grouped tools belong to the disclosure.
// Reply footers, the live auxiliary area and permissions stay with Paseo.
const GROUP_TIME = `${CHAT} ${ROW}[data-bc-expanded] > ${FOOTER}`;
const RULES = `
${CHAT} ${ROW}[data-bc-member],
${CHAT} ${ROW}[data-bc-summary] > ${FOOTER},
button[data-bc-activity="summary"] + [data-bc-card],
button[data-bc-activity][hidden] { display: none !important }
button[data-bc-activity]:not([hidden]) {
  display: flex; align-items: center; align-self: stretch; min-width: 0; min-height: 32px; box-sizing: border-box;
  margin: 0 -13px; padding: 4px 8px; overflow: hidden; cursor: pointer; user-select: none;
  background: transparent; border: 1px solid transparent; border-radius: 8px;
  color: var(--bc-muted); font-family: var(--paseo-ui-font, system-ui, sans-serif);
  font-weight: 400; line-height: normal; text-align: start;
}
button[data-bc-activity]:is(:hover, :focus-visible, [aria-expanded=true]) { color: var(--bc-foreground) }
button[data-bc-activity]:active { opacity: .9 }
button[data-bc-activity]:focus-visible { outline: 1px solid currentColor; outline-offset: -1px }
button[data-bc-activity="open"]:not([hidden]) {
  border-radius: 9999px;
  background: var(--colors-surface-hover, color-mix(in srgb, var(--bc-foreground) 4%, var(--bc-surface)));
}
[data-bc-icon] {
  flex: none; display: flex; align-items: center; justify-content: center;
  width: 22px; height: 22px; margin-right: 4px;
}
[data-bc-icon] svg { width: 12px; height: 12px; margin-left: -1px }
[data-bc-icon] [data-bc-right], [data-bc-icon] [data-bc-down] { display: none }
button[data-bc-activity]:is(:hover, :focus-visible, [aria-expanded=true]) [data-bc-icon] svg {
  width: 15.6px; height: 15.6px; margin-left: -4px;
}
button[data-bc-activity]:is(:hover, :focus-visible, [aria-expanded=true]) [data-bc-lines] { display: none }
button[data-bc-activity="summary"]:is(:hover, :focus-visible) [data-bc-right],
button[data-bc-activity="open"] [data-bc-down] { display: inline }
[data-bc-label] { min-width: 0; overflow: hidden; white-space: nowrap; text-overflow: ellipsis }
[data-bc-failed]:not(:empty) { flex: none; margin-left: 8px; white-space: nowrap }
[data-bc-card] { display: flex; flex-direction: column }
[data-bc-expanded] [data-testid="bc-reasoning-summary"] { margin-block: 4px !important }
button:is([data-bc-activity="open"], [data-bc-activity="detail"]) + [data-bc-card] {
  margin-left: 1px; border-left-style: solid;
  border-left-width: 1px; padding-left: 19px;
}
${GROUP_TIME} {
  position: relative; margin-block: 0 !important; padding: 4px 8px 4px 29px !important;
  box-sizing: border-box;
}
${GROUP_TIME}::before {
  content: ""; position: absolute; inset: 0 auto 0 9px; width: 1px;
  background: var(--colors-border, #8882); pointer-events: none;
}
${GROUP_TIME} > div {
  display: flex; align-items: center; box-sizing: border-box; min-height: 26px !important;
  padding: 0 10px !important; border-radius: 10px; font-variant-numeric: tabular-nums;
  background-color: color-mix(in srgb, var(--colors-foreground-muted, #879691) 5%, transparent);
  border: 1px solid color-mix(in srgb, var(--colors-foreground-muted, #879691) 14%, transparent);
}
${GROUP_TIME} > div:hover {
  background-color: color-mix(in srgb, var(--colors-foreground-muted, #879691) 9%, transparent);
}
`;

type Mode = "member" | "summary" | "single" | "open" | "detail";
interface ToolTime {
  itemKey: string;
  at: number;
}
export interface ActivityView {
  mode: Mode;
  label?: string;
  failure?: string;
  tail?: ToolTime;
}
const hiddenActivity: ActivityView = { mode: "member" };
const single: ActivityView = { mode: "single" };

// DOM membership is external to React. Publish a changed header synchronously
// so the host can measure its final height in the current frame.
export function createActivityStore() {
  let view = hiddenActivity;
  let notify: (() => void) | undefined;
  return {
    read: () => view,
    subscribe(listener: () => void) {
      notify = listener;
      return () => { notify = undefined; };
    },
    update(next: ActivityView) {
      if (next === view) return;
      view = next;
      notify?.();
    },
  };
}

interface ActivitySource extends ToolTime {
  agentId: string;
  kind: ActivityKind;
  failed: boolean;
}
interface Activity extends ActivitySource {
  row: Element;
  button: HTMLButtonElement;
  view?: ActivityView;
  render: (view: ActivityView) => void;
}

const panes = new WeakMap<Element, ReturnType<typeof createPane>>();

function setView(entry: Activity, view: ActivityView) {
  const { button, row, view: old } = entry;
  const header = view.mode === "open" || view.mode === "summary";
  const expanded = view.mode === "open" || view.mode === "detail";
  if (row.hasAttribute("data-bc-expanded") !== expanded) {
    row.toggleAttribute("data-bc-expanded", expanded);
  }
  if (row.hasAttribute("data-bc-summary") !== (view.mode === "summary")) {
    row.toggleAttribute("data-bc-summary", view.mode === "summary");
  }
  if (row.hasAttribute("data-bc-member") !== (view.mode === "member")) {
    row.toggleAttribute("data-bc-member", view.mode === "member");
  }
  if (old === view || (old?.mode === view.mode && old.label === view.label && old.failure === view.failure &&
      old.tail?.itemKey === view.tail?.itemKey && old.tail?.at === view.tail?.at)) return;
  button.dataset.bcActivity = view.mode;
  button.hidden = !header;
  if (header) button.setAttribute("aria-expanded", String(view.mode === "open"));
  entry.view = view;
  entry.render(view);
}

// Virtualized history can also mount isolated scroll anchors and search hits.
// Keep those gaps and the live/history seam as boundaries.
function adjacent(left: Activity, right: Activity) {
  if (left.agentId !== right.agentId) return false;
  const a = left.row.getAttribute("data-index");
  const b = right.row.getAttribute("data-index");
  return a === null ? b === null : b !== null && Number(b) === Number(a) + 1;
}

// Paseo can remeasure virtual rows and follow new output *after* the React
// commit. Hold the clicked line in this pane only while those passes settle.
function holdDisclosure(chat: Element, rows: Element, button: HTMLButtonElement) {
  const position = () => button.getBoundingClientRect().top - chat.getBoundingClientRect().top;
  const before = position();
  const controller = new AbortController();
  const { signal } = controller;
  const stop = () => controller.abort();
  function restore() {
    if (signal.aborted) return;
    if (!button.isConnected || button.hidden || !chat.clientHeight) return stop();
    const delta = position() - before;
    if (Math.abs(delta) < 0.75) return;
    const offset = chat.scrollTop;
    const target = Math.max(0, Math.min(offset + delta, chat.scrollHeight - chat.clientHeight));
    if (Math.abs(target - offset) >= 0.75) chat.scrollTop = target;
  }
  const observer = new ResizeObserver(restore);
  observer.observe(rows);
  const frame = requestAnimationFrame(restore);
  const deadline = setTimeout(stop, 250);
  signal.addEventListener("abort", () => {
    observer.disconnect();
    cancelAnimationFrame(frame);
    clearTimeout(deadline);
  }, { once: true });
  // A scroll event alone may be caused by Paseo or browser anchoring. Give
  // control back on the user's actual input, including scrollbar drags.
  for (const event of ["wheel", "touchstart", "pointerdown", "keydown"]) {
    chat.ownerDocument.addEventListener(event, stop, { capture: true, passive: true, signal });
  }
  chat.addEventListener("scroll", restore, { passive: true, signal });
  return controller;
}

function createPane(parent: Element) {
  const rows = new Map<Element, Activity>();
  const chat = parent.closest(CHAT)!;
  const style = document.createElement("style");
  style.textContent = RULES;
  document.head.append(style);
  const language = readHostAppSettings().language;
  const chinese = /^zh\b/i.test(
    typeof language === "string" && language !== "system" ? language : navigator.language,
  );

  function lookup(row: Element | null) {
    const entry = row && rows.get(row);
    return entry && row.matches(ROW) && row.contains(entry.button) ? entry : undefined;
  }

  // Only walk the run containing the changed row. Scrolling a distant page
  // must not touch every disclosure in the pane.
  function run(entry: Activity) {
    const group = [entry];
    let first = entry;
    for (;;) {
      const prev = lookup(first.row.previousElementSibling);
      if (!prev || !adjacent(prev, first)) break;
      group.push(prev);
      first = prev;
    }
    group.reverse();
    let last = entry;
    for (;;) {
      const next = lookup(last.row.nextElementSibling);
      if (!next || !adjacent(last, next)) break;
      group.push(next);
      last = next;
    }
    return group;
  }

  function paint(group: Activity[], open: boolean) {
    // Paseo tracks the reader by host row ID. Keep the same button on the
    // first row in both states, so the whole change happens below it.
    const anchor = group[0]!;
    const header: ActivityView = { mode: open ? "open" : "summary", ...describe(group, chinese) };
    if (!open) {
      // The newest tool still owns any background job panel while folded.
      const newest = group.reduce((latest, item) => item.at > latest.at ? item : latest);
      header.tail = { itemKey: newest.itemKey, at: newest.at };
    }
    for (const entry of group) {
      setView(entry, entry === anchor ? header : open ? { mode: "detail" } : hiddenActivity);
    }
  }

  let hold: AbortController | undefined;
  function toggle(entry: Activity) {
    hold?.abort();
    hold = holdDisclosure(chat, parent, entry.button);
    entry.button.focus({ preventScroll: true });
    paint(run(entry), entry.view?.mode !== "open");
  }

  const dirty = new Set<Element>();
  let queued = false;
  function refresh() {
    queued = false;
    for (const row of dirty) {
      const entry = lookup(row);
      if (!entry) {
        const stale = rows.get(row);
        if (stale) setView(stale, single);
        continue;
      }
      const group = run(entry);
      for (const member of group) dirty.delete(member.row);
      if (group.length === 1 && !entry.failed && entry.kind !== "reasoning") setView(entry, single);
      else paint(group, group.some(e => e.view?.mode === "open" || e.view?.mode === "detail"));
    }
    dirty.clear();
  }

  function schedule(...elements: (Element | null)[]) {
    for (const row of elements) if (row && rows.has(row)) dirty.add(row);
    if (queued || !dirty.size) return;
    queued = true;
    queueMicrotask(refresh);
  }

  // Watch direct neighbours and host identity only. Markdown, syntax highlighting
  // and disclosure changes inside a row do not change group membership.
  const children = new MutationObserver(records => {
    for (const record of records) {
      schedule(record.previousSibling as Element | null, record.nextSibling as Element | null);
      for (const node of record.addedNodes) if (node instanceof Element) schedule(node);
    }
  });
  children.observe(parent, { childList: true });
  const attributes = new MutationObserver(records => {
    for (const { target } of records) {
      const row = target as Element;
      if (rows.has(row)) schedule(row.previousElementSibling, row, row.nextElementSibling);
    }
  });
  attributes.observe(parent, {
    subtree: true, attributes: true,
    attributeFilter: ["data-index", "data-plugin-row", "data-history-row-id", "data-message-id"],
  });

  return {
    add(entry: Activity) {
      const { row, button } = entry;
      rows.set(row, entry);
      button.onclick = () => toggle(entry);
      // The virtualizer measures in its parent layout effect. Mark joined
      // rows before that pass, without first mounting their full detail trees.
      const prev = lookup(row.previousElementSibling);
      const next = lookup(row.nextElementSibling);
      const follows = prev && adjacent(prev, entry);
      if (prev && follows) {
        row.setAttribute("data-bc-member", "");
        if (!prev.view && prev.row.hasAttribute("data-index") && !prev.row.hasAttribute("data-bc-member")) {
          prev.row.setAttribute("data-bc-summary", "");
          prev.button.hidden = false;
        }
      } else if (row.hasAttribute("data-index") &&
          ((next && adjacent(entry, next)) || entry.failed || entry.kind === "reasoning")) {
        row.setAttribute("data-bc-summary", "");
        button.hidden = false;
      }
      schedule(row);
      return () => {
        button.onclick = null;
        button.hidden = true;
        row.removeAttribute("data-bc-member");
        row.removeAttribute("data-bc-expanded");
        row.removeAttribute("data-bc-summary");
        rows.delete(row);
        if (rows.size) return schedule(row.previousElementSibling, row.nextElementSibling);
        hold?.abort();
        children.disconnect();
        attributes.disconnect();
        style.remove();
        panes.delete(parent);
      };
    },
  };
}

export function registerActivity(
  button: HTMLButtonElement, source: ActivitySource,
  render: Activity["render"],
) {
  const row = button.closest(ROW);
  const parent = row?.parentElement;
  // Paseo already counts the source tool calls in its own turn summary.
  // PluginTimelineItemBody and withUnistyles both add transparent wrappers.
  // Walk through them without forcing layout. A native IndentRail is a real
  // box, so it stops the walk even when its summary has scrolled off screen.
  let container = button.parentElement?.parentElement;
  while (container?.style.display === "contents") container = container.parentElement;
  if (!row || !parent?.closest(CHAT) || !container || container !== row.firstElementChild) {
    render(single);
    return;
  }
  let pane = panes.get(parent);
  if (!pane) {
    pane = createPane(parent);
    panes.set(parent, pane);
  }
  return pane.add({ row, button, ...source, render });
}
