import type { ToolCalloutData } from "../shared/contracts";
import type { ToolCallPayload } from "./tool-call-data";

export type ActivityKind = "command" | "read" | "edit" | "message" | "sent" | "background" | "note" | "tool" | "reasoning";

// AskUserQuestion, request_user_input and mcp__paseo__respond_to_permission can
// all arrive as plain text or generic calls, even when the host says "completed".
const ATTENTION = /(?:^|_)(?:ask|askuserquestion|question|request_user_input|permission|approval|approve|confirm|plan|speak|warning|warn|error|errored|failed|agent_closed)(?:_|$)/i;
const NOTICE = /^\s*(?:⚠|警告|需要权限|\[?(?:warning|warn|permission required|approval required)\b)|[?？]\s*$/i;
const FAILURE = /^\s*(?:❌|错误|失败|\[?(?:error|fatal|failed)\b)/i;
const COMMAND = /^\s*(?:\$\s+|(?:cd|export|mkdir|cat|grep|rg|git|bash|python3?|node|npm|pnpm|yarn|cargo)\s+\S)/i;

function needsAttention(value: unknown, failed: boolean): boolean {
  if (!value || typeof value !== "object") return false;
  const record = value as Record<string, unknown>;
  if (record.warning || record.streaming) return true;
  if (typeof record.level === "string" && /^warn(?:ing)?$/i.test(record.level)) return true;
  if (typeof record.status === "string" && !/^(?:ok|success|succeeded|completed|finished|done)$/i.test(record.status)) {
    if (!failed || !/^(?:failed|error|errored)$/i.test(record.status)) return true;
  }
  // A counted failure can include diagnostics at several levels of the payload.
  // Those same fields on a "completed" call would otherwise hide an uncounted failure.
  if (failed) return false;
  return Boolean(
    record.error || record.isError || record.success === false ||
    (record.exitCode != null && record.exitCode !== 0) ||
    (typeof record.level === "string" && /^(?:error|fatal)$/i.test(record.level))
  );
}

/** Return null for a row that must remain visible and break the current group. */
export function activityKind(data: ToolCallPayload, card: ToolCalloutData, allowFailed = false): ActivityKind | null {
  // The card normalizes unknown statuses (including canceled) to "completed".
  const failed = allowFailed && data.status === "failed";
  if (card.status !== data.status || (!failed && (data.status !== "completed" || data.error))) return null;
  if (data.phase !== undefined && data.phase !== "complete") return null;
  const name = data.name.replace(/([a-z])([A-Z])/g, "$1_$2").toLowerCase().replace(/\W+/g, "_");
  const detail = data.detail;
  const attention = (value: unknown) => needsAttention(value, failed);
  if (
    ATTENTION.test(name) || (typeof detail?.type === "string" && ATTENTION.test(detail.type)) ||
    [detail, detail?.output, detail?.result, data.metadata, card, card.shell, card.evalData].some(attention) ||
    (!failed && card.mcp?.error) || card.evalData?.steps.some(attention) ||
    (card.wait && card.wait.outcome !== "completed" && card.wait.outcome !== "idle" &&
      !(failed && card.wait.outcome === "failed" && card.wait.jobsKind !== "running"))
  ) return null;
  if (card.tool === "note" && [card.title, card.text ?? ""].some(
    (text) => NOTICE.test(text) || (!failed && FAILURE.test(text))
  )) return null;
  if (data.agentEvent !== undefined) {
    if (data.agentEvent === "message") return "message";
    if (data.agentEvent === "finished") return "background";
    return null;
  }
  if (/(?:^|_)send_agent_(?:prompt|message)$/.test(name)) return failed ? "message" : "sent";
  if (/(?:^|_)(?:agent_message|send_message)$/.test(name)) return "message";
  if (name === "agent_finished" || name === "task_notification" || data.metadata?.source === "claude_task_notification") {
    return "background";
  }
  if (["ask", "system", "status", "advisor", "thinking"].includes(card.tool)) return null;
  if (card.hub?.kind === "send") {
    return !failed && card.hub.data.receipts.some((r) => r.error || r.outcome === "failed") ? null : "message";
  }
  if (card.hub?.kind === "inbox" || card.hub?.kind === "waited") return "message";
  if (card.hub?.kind === "jobs" && card.hub.data.jobs.some(attention)) return null;

  // A typed tool can itself be drawn as a note when the provider only sends prose.
  const tool = card.tool === "note" ? name : card.tool;
  if (tool === "bash" || tool === "shell" || tool === "git" || tool === "exec_command") return "command";
  if (tool === "read") return "read";
  if (tool === "edit" || tool === "write") return "edit";
  if (card.tool === "note") {
    if (/^Background (?:command|task)\b/i.test(card.title)) return "background";
    if (card.command || COMMAND.test(card.title) || COMMAND.test(card.text ?? "")) return "command";
    return "note";
  }
  return "tool";
}
