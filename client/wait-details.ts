/**
 * Parser for omp `wait` tool calls.
 *
 * omp's `wait` blocks on background bash jobs, supervised services, or replies
 * from other agents. Paseo maps it to `detail.type: "plain_text"` with a
 * summary `label` and optional `text` (absent while running). Structured `jobs`
 * payloads from bridged or direct providers are read too.
 */
import type { WaitData, WaitJobEntry, WaitOutcome } from "../shared/contracts";

function asString(value: unknown): string | undefined {
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : undefined;
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

/** Formats a millisecond count into concise human units: `420ms`, `30.5s`, `2m 3s`, `1h 4m`. */
export function formatWaitDuration(ms: number): string {
  if (!Number.isFinite(ms) || ms < 0) return "";
  if (ms < 1000) return `${Math.round(ms)}ms`;
  const seconds = ms / 1000;
  if (seconds < 60) {
    return seconds < 10 ? `${seconds.toFixed(1)}s` : `${Math.round(seconds)}s`;
  }
  const minutes = Math.floor(seconds / 60);
  const remSeconds = Math.round(seconds - minutes * 60);
  if (minutes < 60) {
    if (remSeconds === 60) return `${minutes + 1}m`;
    return remSeconds > 0 ? `${minutes}m ${remSeconds}s` : `${minutes}m`;
  }
  const hours = Math.floor(minutes / 60);
  const remMinutes = minutes - hours * 60;
  return remMinutes > 0 ? `${hours}h ${remMinutes}m` : `${hours}h`;
}

/** Parses `[took 123.42s]` or `[took 450ms]` or `[took 2m5s]` into milliseconds. */
function parseDurationStringMs(raw: string): number | undefined {
  const s = raw.trim();
  const msMatch = /^(\d+(?:\.\d+)?)ms$/i.exec(s);
  if (msMatch) return Math.round(Number(msMatch[1]));

  const secMatch = /^(\d+(?:\.\d+)?)s$/i.exec(s);
  if (secMatch) return Math.round(Number(secMatch[1]) * 1000);

  const minSecMatch = /^(?:(\d+)h)?\s*(?:(\d+)m)?\s*(?:(\d+(?:\.\d+)?)s)?$/i.exec(s);
  if (minSecMatch && (minSecMatch[1] || minSecMatch[2] || minSecMatch[3])) {
    const h = Number(minSecMatch[1] ?? 0);
    const m = Number(minSecMatch[2] ?? 0);
    const sec = Number(minSecMatch[3] ?? 0);
    return Math.round(((h * 60 + m) * 60 + sec) * 1000);
  }
  return undefined;
}

/** Shortens a long command label for the single-line card header. */
function compactCommand(label: string, maxLen = 72): string {
  const oneLine = label.replace(/\s+/g, " ").trim();
  if (oneLine.length <= maxLen) return oneLine;
  return `${oneLine.slice(0, maxLen - 1).trimEnd()}…`;
}

const JOB_LABEL_RE =
  /^([a-zA-Z0-9_-]+)\s+(completed|failed|running|cancelled|errored|timed out):\s*(.+)$/i;

const STILL_RUNNING_ROW_RE =
  /^\s*-\s+`?([a-zA-Z0-9_.-]+)`?\s+\[([^\]]+)\]\s*(?:—|–|--|-)\s*(.+)$/;

const FINISHED_EARLIER_ROW_RE =
  /^\s*-\s+`?([a-zA-Z0-9_.-]+)`?\s+\[([^\]]+)\]\s+(completed|failed|cancelled|exited)\s+(.+?\s+ago)\s*(?:—|–|--|-)\s*(.+)$/i;

const WINDOW_TIMEOUT_RE =
  /No\s+(job|service|agent|task)\s+finished\s+within\s+([0-9]+(?:\.[0-9]+)?\s*[a-z]+)\b/i;
const TOOK_LINE_RE = /^\[took\s+([^\]]+)\]\s*$/im;
const NEXT_CWD_LINE_RE = /^\[next call:\s*cwd\s*(?:→|->)\s*([^\]]+)\]\s*$/im;

function extractStructuredJobs(detail: Record<string, unknown>, output: unknown): WaitJobEntry[] {
  const outputObj = asRecord(output);
  const outputDetails = asRecord(outputObj?.details);
  const rawJobs = Array.isArray(detail.jobs)
    ? detail.jobs
    : Array.isArray(outputDetails?.jobs)
      ? outputDetails.jobs
      : Array.isArray(outputObj?.jobs)
        ? outputObj.jobs
        : [];

  const entries: WaitJobEntry[] = [];
  for (const row of rawJobs) {
    const rec = asRecord(row);
    if (!rec) continue;
    const id = asString(rec.id);
    const kind = asString(rec.type) ?? asString(rec.kind);
    const status = asString(rec.status);
    const label = asString(rec.label) ?? asString(rec.command) ?? id;
    if (!label) continue;
    const durationMs = typeof rec.durationMs === "number" ? rec.durationMs : undefined;
    entries.push({
      id,
      kind,
      status,
      label,
      duration: durationMs !== undefined ? formatWaitDuration(durationMs) : undefined,
    });
  }
  return entries;
}

export interface WaitParseResult {
  wait: WaitData;
  title: string;
  durationMs?: number;
}

export function buildWaitData(params: {
  status: string;
  label?: string;
  text?: string;
  detail: Record<string, unknown>;
  output: unknown;
  errorText?: string;
  durationMs?: number;
}): WaitParseResult {
  const { status, detail, output, errorText } = params;
  const label = params.label?.trim();
  const isRunning = status === "running";
  const isFailed = status === "failed";

  let rawText = (params.text ?? "").trim();
  let notice: string | undefined;

  // Strip embedded <system-notice> blocks so raw XML never renders in the panel.
  const noticeMatch = /<system-notice>([\s\S]*?)(?:<\/system-notice>|$)/i.exec(rawText);
  if (noticeMatch) {
    const cleaned = noticeMatch[1]?.trim();
    if (cleaned) notice = cleaned;
    rawText = rawText.replace(noticeMatch[0], "").trim();
  }

  // Extract `[took 30.45s]` footer when present.
  let parsedDurationMs = params.durationMs;
  let elapsed: string | undefined =
    parsedDurationMs !== undefined ? formatWaitDuration(parsedDurationMs) : undefined;
  const tookMatch = TOOK_LINE_RE.exec(rawText);
  if (tookMatch?.[1]) {
    const ms = parseDurationStringMs(tookMatch[1]);
    if (ms !== undefined) {
      parsedDurationMs ??= ms;
      elapsed = formatWaitDuration(ms);
    } else {
      elapsed = tookMatch[1].trim();
    }
    rawText = rawText.replace(tookMatch[0], "").trim();
  }

  // Extract `[next call: cwd → ...]` footer.
  let hint: string | undefined;
  const cwdMatch = NEXT_CWD_LINE_RE.exec(rawText);
  if (cwdMatch?.[1]) {
    hint = `cwd → ${cwdMatch[1].trim()}`;
    rawText = rawText.replace(cwdMatch[0], "").trim();
  }

  const structuredJobs = extractStructuredJobs(detail, output);
  const labelMatch = label ? JOB_LABEL_RE.exec(label) : null;

  // 1. Live running wait.
  if (isRunning) {
    const summary =
      label && label.toLowerCase() !== "wait"
        ? compactCommand(label, 80)
        : "Waiting for background work";
    return {
      title: summary,
      durationMs: parsedDurationMs,
      wait: {
        outcome: "waiting",
        summary,
        elapsed,
        jobs: structuredJobs,
        jobsKind: structuredJobs.length > 0 ? "running" : undefined,
        output: rawText || undefined,
        hint,
        notice,
      },
    };
  }

  // 2. Interrupted wait.
  if (
    /^Wait interrupted/i.test(label ?? "") ||
    /^Wait interrupted/i.test(rawText)
  ) {
    const summary = label || rawText || "Wait interrupted";
    return {
      title: summary.replace(/\.$/, ""),
      durationMs: parsedDurationMs,
      wait: {
        outcome: "interrupted",
        summary: summary.replace(/\.$/, ""),
        elapsed,
        jobs: [],
        hint,
        notice,
      },
    };
  }

  // 3. "Nothing to wait for" + optional "Finished earlier:" history.
  if (
    /^Nothing to wait for/i.test(label ?? "") ||
    /^Nothing to wait for/i.test(rawText)
  ) {
    const finishedJobs: WaitJobEntry[] = [];
    const lines = rawText.split("\n");
    const proseLines: string[] = [];
    let inFinished = false;
    for (const line of lines) {
      if (/^Finished earlier:/i.test(line.trim())) {
        inFinished = true;
        continue;
      }
      if (inFinished) {
        const row = FINISHED_EARLIER_ROW_RE.exec(line);
        if (row) {
          finishedJobs.push({
            id: row[1],
            kind: row[2],
            status: row[3]?.toLowerCase(),
            age: row[4],
            label: row[5]?.trim() ?? "",
          });
          continue;
        }
      }
      if (line.trim()) proseLines.push(line.trim());
    }
    const detailText = proseLines.join(" ").replace(/^Nothing to wait for:\s*/i, "").trim();
    return {
      title: "Nothing to wait for",
      durationMs: parsedDurationMs,
      wait: {
        outcome: "idle",
        summary: "Nothing to wait for",
        elapsed,
        jobs: finishedJobs.length > 0 ? finishedJobs : structuredJobs,
        jobsKind: finishedJobs.length > 0 ? "finished" : undefined,
        hint: detailText || hint,
        notice,
      },
    };
  }

  // 4. "## Still Running (N)" or timeout ("No job/service finished within ...").
  const windowMatch =
    WINDOW_TIMEOUT_RE.exec(rawText) ?? (label ? WINDOW_TIMEOUT_RE.exec(label) : null);
  const hasStillRunningHeading = /^##\s*Still Running\b/im.test(rawText);
  const labelSaysRunning = labelMatch?.[2]?.toLowerCase() === "running";

  if (hasStillRunningHeading || windowMatch || labelSaysRunning) {
    const runningJobs: WaitJobEntry[] = [...structuredJobs];
    const remainingLines: string[] = [];
    for (const line of rawText.split("\n")) {
      const trimmed = line.trim();
      if (!trimmed || /^##\s*Still Running\b/i.test(trimmed)) continue;
      const row = STILL_RUNNING_ROW_RE.exec(line);
      if (row) {
        runningJobs.push({
          id: row[1],
          kind: row[2],
          status: "running",
          label: row[3]?.trim() ?? "",
        });
        continue;
      }
      remainingLines.push(trimmed);
    }

    if (runningJobs.length === 0 && labelMatch && labelSaysRunning) {
      runningJobs.push({
        kind: labelMatch[1],
        status: "running",
        label: labelMatch[3]?.trim() ?? "",
      });
    }

    const window = windowMatch?.[2]?.trim();
    const subject = windowMatch?.[1]?.toLowerCase() ?? "job";
    const count = runningJobs.length;
    const summary =
      count > 0
        ? `${count} ${count === 1 ? "job" : "jobs"} still running${window ? ` · ${window}` : ""}`
        : window
          ? `No ${subject} finished within ${window}`
          : "Still running";

    const trailingProse = remainingLines.join(" ").trim();
    const cleanHint = trailingProse || hint;

    return {
      title: summary,
      durationMs: parsedDurationMs,
      wait: {
        outcome: isFailed ? "failed" : "still_running",
        summary,
        window,
        elapsed,
        jobs: runningJobs,
        jobsKind: runningJobs.length > 0 ? "running" : undefined,
        hint: cleanHint,
        notice,
      },
    };
  }

  // 5. Settled job (`bash completed: <cmd>`, `task failed: ...`).
  if (labelMatch) {
    const kind = labelMatch[1];
    const jobStatus = labelMatch[2]?.toLowerCase();
    const jobLabel = labelMatch[3]?.trim() ?? "";
    const failed = isFailed || jobStatus === "failed" || jobStatus === "errored";
    const outcome: WaitOutcome = failed ? "failed" : "completed";
    const settledJob: WaitJobEntry = {
      kind,
      status: jobStatus,
      label: jobLabel,
      duration: elapsed,
    };
    const title = `${kind} ${jobStatus}: ${compactCommand(jobLabel, 64)}`;
    const bodyOutput = rawText || errorText;
    return {
      title,
      durationMs: parsedDurationMs,
      wait: {
        outcome,
        summary: `${kind} ${jobStatus}`,
        elapsed,
        settledJob,
        jobs: structuredJobs,
        output: bodyOutput || undefined,
        hint,
        notice,
      },
    };
  }

  // 6. Generic fallback for any other wait result.
  const outcome: WaitOutcome = isFailed ? "failed" : "completed";
  const summary =
    label && label.toLowerCase() !== "wait"
      ? compactCommand(label, 76)
      : outcome === "failed"
        ? "Wait failed"
        : "Wait finished";

  return {
    title: summary,
    durationMs: parsedDurationMs,
    wait: {
      outcome,
      summary,
      elapsed,
      jobs: structuredJobs,
      output: rawText || errorText || undefined,
      hint,
      notice,
    },
  };
}
