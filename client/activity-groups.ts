import type { ActivityKind } from "./activity-kind";
import { readHostAppSettings } from "./host-settings";

const labels: Record<ActivityKind, [string, string, string]> = {
  command: ["command", "commands", "条命令"],
  read: ["read", "reads", "次读取"],
  edit: ["edit", "edits", "次编辑"],
  message: ["agent message", "agent messages", "条智能体消息"],
  background: ["task update", "task updates", "条任务通知"],
  note: ["note", "notes", "条备注"],
  tool: ["other tool call", "other tool calls", "次其他调用"],
};

function describe(group: Activity[], chinese: boolean): string {
  const counts = new Map<ActivityKind, number>();
  for (const { kind } of group) counts.set(kind, (counts.get(kind) ?? 0) + 1);
  return Array.from(counts, ([kind, n]) => {
    const unit = labels[kind][chinese ? 2 : n === 1 ? 0 : 1];
    return `${n} ${unit}`;
  }).join(" · ");
}

const ROW = '[data-history-row-id][data-message-id][data-plugin-row="true"]';
const CHAT = '[data-testid="agent-chat-scroll"]';
const RULES = `
${CHAT} ${ROW}:has(button[data-bc-activity="member"]),
button[data-bc-activity="summary"] + [data-bc-card] { display: none !important }
button[data-bc-activity][hidden] { display: none !important }
button[data-bc-activity]:not([hidden]) {
  display: block; width: 100%; overflow: hidden; white-space: nowrap; text-overflow: ellipsis;
  padding: 5px 4px; text-align: start; cursor: pointer; line-height: 1.5;
  border: 0; border-radius: 6px; background: transparent; font-variant-numeric: tabular-nums;
}
button[data-bc-activity]:hover { background: color-mix(in srgb, currentColor 7%, transparent) }
button[data-bc-activity]:focus-visible { outline: 1px solid currentColor; outline-offset: -1px }
button[data-bc-activity]:not([hidden])::before {
  content: ""; display: inline-block; height: 6px; width: 6px; margin: 0 10px 2px 2px;
  border: solid currentColor; border-width: 0 1.5px 1.5px 0; transform: rotate(-45deg);
}
button[data-bc-activity="open"]:not([hidden])::before { transform: rotate(45deg) translateY(-2px) }
`;

interface Activity {
  button: HTMLButtonElement;
  agentId: string;
  kind: ActivityKind;
  open: boolean;
}

// The transformer has no neighbouring entries. Register only cards this renderer
// owns, using the host's actual row order and a separate controller per pane.
const panes = new WeakMap<Element, ReturnType<typeof createPane>>();

function createPane(parent: Element) {
  const rows = new Map<Element, Activity>();
  const style = document.createElement("style");
  style.textContent = RULES;
  document.head.append(style);
  const language = readHostAppSettings().language;
  const chinese = /^zh\b/i.test(
    typeof language === "string" && language !== "system" ? language : navigator.language,
  );

  function clear(button: HTMLButtonElement) {
    button.onclick = null;
    button.hidden = true;
    button.dataset.bcActivity = "";
    button.textContent = "";
  }

  function paint(group: Activity[], open: boolean) {
    // Keep the newest footer when folded. Put the disclosure above the first
    // original card when open, including as more work arrives.
    const anchor = open ? group[0]! : group[group.length - 1]!;
    const label = describe(group, chinese);
    for (const activity of group) {
      const { button } = activity;
      const show = activity === anchor;
      activity.open = open;
      const mode = show ? (open ? "open" : "summary") : open ? "" : "member";
      if (button.dataset.bcActivity !== mode) button.dataset.bcActivity = mode;
      if (button.hidden === show) button.hidden = !show;
      if (!show) {
        button.onclick = null;
        if (button.textContent) button.textContent = "";
        continue;
      }
      if (button.textContent !== label) button.textContent = label;
      button.title = label;
      button.setAttribute("aria-expanded", String(open));
      button.onclick = () => {
        const chat = parent.closest(CHAT);
        const top = button.getBoundingClientRect().top;
        const next = paint(group, !open);
        next.focus({ preventScroll: true });
        if (chat) chat.scrollTop += next.getBoundingClientRect().top - top;
      };
    }
    return anchor.button;
  }

  function refresh() {
    queued = false;
    let group: Activity[] = [];
    const flush = () => {
      if (group.length === 1) {
        group[0]!.open = false;
        clear(group[0]!.button);
      } else if (group.length > 1) {
        paint(group, group.some((row) => row.open));
      }
      group = [];
    };
    let previous: Element | undefined;
    for (const row of parent.children) {
      const entry = rows.get(row);
      if (!entry || !row.matches(ROW) || !row.contains(entry.button)) {
        if (entry) clear(entry.button);
        flush();
        continue;
      }
      // Virtual history may mount two nonadjacent rows next to each other
      // for search. Do not cross an index gap or the live/history seam.
      const index = row.getAttribute("data-index");
      const before = previous?.getAttribute("data-index") ?? null;
      const adjacent = index === null && before === null ||
        index !== null && before !== null && Number(index) === Number(before) + 1;
      if (group.length && (entry.agentId !== group[0]!.agentId || !adjacent)) {
        flush();
      }
      group.push(entry);
      previous = row;
    }
    flush();
  }

  let queued = false;
  function schedule() {
    if (queued) return;
    queued = true;
    queueMicrotask(refresh);
  }
  const observer = new MutationObserver((records) => {
    if (records.some((r) => r.target === parent || (r.type === "attributes" && rows.has(r.target as Element)))) {
      schedule();
    }
  });
  observer.observe(parent, {
    childList: true, subtree: true, attributes: true,
    attributeFilter: ["data-index", "data-plugin-row", "data-history-row-id", "data-message-id"],
  });
  return {
    add(row: Element, entry: Activity) {
      rows.set(row, entry);
      schedule();
      return () => {
        clear(entry.button);
        rows.delete(row);
        if (rows.size) return schedule();
        observer.disconnect();
        style.remove();
        panes.delete(parent);
      };
    },
  };
}

export function registerActivity(button: HTMLButtonElement, agentId: string, kind: ActivityKind) {
  const row = button.closest(ROW);
  const parent = row?.parentElement;
  if (!row || !parent?.closest(CHAT) || typeof CSS === "undefined" ||
      !CSS.supports("selector(:has(*))")) return;
  let pane = panes.get(parent);
  if (!pane) {
    pane = createPane(parent);
    panes.set(parent, pane);
  }
  return pane.add(row, { button, agentId, kind, open: false });
}
