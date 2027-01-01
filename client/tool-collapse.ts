import type { ToolCalloutData } from "../shared/contracts";
import { activityKind } from "./activity-kind";
import type { CollapsibleToolGroup, EnhancerPreferences } from "./preferences";
import type { ToolCallPayload } from "./tool-call-data";

function toolGroup(tool: ToolCalloutData["tool"]): CollapsibleToolGroup {
  if (tool === "bash" || tool === "shell" || tool === "git") return "shell";
  if (tool === "write" || tool === "edit" || tool === "read") return tool;
  return "other";
}

function lineCount(text: string | undefined): number {
  return text ? text.split("\n").length : 0;
}

/**
 * Roughly how tall the open card is, in lines of the text it shows. Exact
 * enough to tell a three-line edit from a whole file, which is all the line
 * limit asks.
 */
function bodyLines(data: ToolCalloutData): number {
  const mcp = data.mcp
    ? JSON.stringify(data.mcp.arguments, null, 2) +
      "\n" +
      (typeof data.mcp.result === "string"
        ? data.mcp.result
        : JSON.stringify(data.mcp.result ?? "", null, 2))
    : undefined;
  const waitLines = data.wait
    ? lineCount(data.wait.output) +
      data.wait.jobs.length * 2 +
      (data.wait.settledJob ? 2 : 0) +
      (data.wait.hint ? 1 : 0)
    : 0;
  const evalStepLines = (data.evalData?.steps ?? []).reduce(
    (sum, step) =>
      sum +
      lineCount(step.code) +
      lineCount(step.output) +
      lineCount(step.error) +
      (step.logs?.length ?? 0),
    0,
  );
  return (
    lineCount(data.shell?.command ?? data.command) +
    lineCount(data.shell?.stdout) +
    lineCount(data.shell?.stderr) +
    lineCount(data.code) +
    lineCount(data.diff) +
    lineCount(data.output) +
    lineCount(data.text) +
    lineCount(mcp) +
    waitLines +
    (evalStepLines > 0
      ? evalStepLines
      : (data.cells ?? []).reduce(
          (sum, cell) => sum + lineCount(cell.code) + lineCount(cell.output),
          0,
        ))
  );
}

/**
 * Initial state only. The reader's choice takes precedence in ToolCallout.
 * Questions and other prompts may look like ordinary notes after conversion,
 * so check the original call before collapsing a failure.
 */
export function toolCardStartsExpanded(
  data: ToolCalloutData,
  preferences: EnhancerPreferences,
  source?: ToolCallPayload,
): boolean {
  if (data.tool === "ask") return true;
  if (data.status === "failed") {
    // Use the same alert exclusions even when the summary itself is disabled.
    return !preferences.collapseFailedDetails || !source || activityKind(source, data, true) === null;
  }
  if (data.status === "running" && preferences.expandWhileRunning) return true;
  if (!preferences.collapseTools.includes(toolGroup(data.tool))) return true;
  return preferences.collapseLineLimit > 0 && bodyLines(data) <= preferences.collapseLineLimit;
}
