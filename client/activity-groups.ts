import type { ActivityKind } from "./activity-kind";
import { readHostAppSettings } from "./host-settings";

// Match Paseo's overview order, capitalization and list punctuation.
const labels: Record<ActivityKind, [string, string, string]> = {
  edit: ["made # edit", "made # edits", "编辑了 # 次"],
  command: ["ran # command", "ran # commands", "运行了 # 个命令"],
  read: ["read # file", "read # files", "读取了 # 个文件"],
  tool: ["used # other tool", "used # other tools", "使用了 # 个其他工具"],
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
// Restyle the native timing slot in place. The original fork, copy, metrics
// and duration controls stay interactive. Running and permission rows have no
// timing label and keep their own layout.
const RULES = `
${CHAT} ${ROW}[data-bc-member],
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
button:is([data-bc-activity="open"], [data-bc-activity="detail"]) + [data-bc-card] {
  margin-left: 1px; border-left-style: solid;
  border-left-width: 1px; padding-left: 19px;
}
[data-bc-timeline] ${FOOTER} {
  position: relative; margin-block: 0 !important; padding-block: 4px !important;
  padding-inline: 8px !important; box-sizing: border-box;
}
[data-bc-timeline] [data-bc-expanded] > ${FOOTER} {
  padding-left: 29px !important;
}
[data-bc-timeline] [data-bc-expanded] > ${FOOTER}::before {
  content: ""; position: absolute; inset: 0 auto 0 9px; width: 1px;
  background: var(--colors-border, #8882); pointer-events: none;
}
[data-bc-timeline] ${FOOTER} > div,
[data-bc-timeline] [data-testid="bc-reply-time"] {
  display: flex; align-items: center; box-sizing: border-box; min-height: 26px !important;
  padding: 0 10px !important; border-radius: 10px; font-variant-numeric: tabular-nums;
  background-color: color-mix(in srgb, var(--colors-foreground-muted, #879691) 5%, transparent);
  border: 1px solid color-mix(in srgb, var(--colors-foreground-muted, #879691) 14%, transparent);
}
[data-bc-timeline] ${FOOTER} > div:hover {
  background-color: color-mix(in srgb, var(--colors-foreground-muted, #879691) 9%, transparent);
}
[data-bc-timeline] [data-testid="bc-reply-time"] { margin-block: 4px !important }
`;

type Mode = "member" | "summary" | "single" | "open" | "detail";
export interface ActivityView { mode: Mode; label?: string; failure?: string }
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

interface Activity {
  row: Element;
  button: HTMLButtonElement;
  agentId: string;
  kind: ActivityKind;
  failed: boolean;
  view?: ActivityView;
  render: (view: ActivityView) => void;
}

const panes = new WeakMap<Element, ReturnType<typeof createPane>>();
const styles = new WeakMap<Element, { users: number; sheet: HTMLStyleElement }>();

/** Keep time cards stable when the last group scrolls out but replies remain. */
export function retainTimelineStyle(node: unknown) {
  if (typeof Element === "undefined" || !(node instanceof Element)) return;
  const chat = node.closest(CHAT);
  if (!chat) return;
  let current = styles.get(chat);
  if (!current) {
    const sheet = document.createElement("style");
    sheet.textContent = RULES;
    document.head.append(sheet);
    chat.setAttribute("data-bc-timeline", "");
    current = { sheet, users: 0 };
    styles.set(chat, current);
  }
  const handle = current;
  handle.users++;
  return () => {
    if (--handle.users) return;
    handle.sheet.remove();
    chat.removeAttribute("data-bc-timeline");
    styles.delete(chat);
  };
}

function setView(entry: Activity, view: ActivityView) {
  const { button, row, view: old } = entry;
  const header = view.mode === "open" || view.mode === "summary";
  const expanded = view.mode === "open" || view.mode === "detail";
  if (row.hasAttribute("data-bc-expanded") !== expanded) {
    row.toggleAttribute("data-bc-expanded", expanded);
  }
  if (row.hasAttribute("data-bc-member") !== (view.mode === "member")) {
    row.toggleAttribute("data-bc-member", view.mode === "member");
  }
  if (old === view || (old?.mode === view.mode && old.label === view.label && old.failure === view.failure)) return;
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

function createPane(parent: Element) {
  const rows = new Map<Element, Activity>();
  const chat = parent.closest(CHAT)!;
  const releaseStyle = retainTimelineStyle(parent);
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
    const anchor = open ? group[0]! : group[group.length - 1]!;
    const header: ActivityView = { mode: open ? "open" : "summary", ...describe(group, chinese) };
    for (const entry of group) {
      setView(entry, entry === anchor ? header : open ? { mode: "detail" } : hiddenActivity);
    }
    return anchor.button;
  }

  function toggle(entry: Activity) {
    const top = entry.button.getBoundingClientRect().top;
    const next = paint(run(entry), entry.view?.mode !== "open");
    next.focus({ preventScroll: true });
    // Cards mount only on demand. Adjust the viewport after React commits them.
    requestAnimationFrame(() => {
      if (next.isConnected && !next.hidden) chat.scrollTop += next.getBoundingClientRect().top - top;
    });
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
      if (group.length === 1 && !entry.failed) setView(entry, single);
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
      if (next && adjacent(entry, next)) {
        row.setAttribute("data-bc-member", "");
      } else if (row.hasAttribute("data-index") && (follows || entry.failed)) {
        // Reserve the native 32px disclosure before the first measurement.
        button.hidden = false;
      }
      if (prev && follows && (!prev.view || prev.view.mode === "member")) {
        prev.row.setAttribute("data-bc-member", "");
      }
      schedule(row);
      return () => {
        button.onclick = null;
        button.hidden = true;
        row.removeAttribute("data-bc-member");
        row.removeAttribute("data-bc-expanded");
        rows.delete(row);
        if (rows.size) return schedule(row.previousElementSibling, row.nextElementSibling);
        children.disconnect();
        attributes.disconnect();
        releaseStyle?.();
        panes.delete(parent);
      };
    },
  };
}

export function registerActivity(
  button: HTMLButtonElement, agentId: string, kind: ActivityKind, failed: boolean,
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
  return pane.add({ row, button, agentId, kind, failed, render });
}
