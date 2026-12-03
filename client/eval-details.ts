/**
 * Parser for omp `eval` (and `rust`) tool calls.
 *
 * Handles both Paseo's current `plain_text` mapping (where only `label` and
 * streamed/final `text` arrive) and structured cell payloads (`input.code`,
 * `input.language`, `output.details.cells`, `phases`, `steps`, `logs`).
 * Splits multi-step outputs on explicit phase/section dividers and infers
 * output format so JSON, diffs, tracebacks, and code render highlighted.
 */
import type { EvalCell, EvalData, EvalOutputFormat, EvalStep } from "../shared/contracts";

function asString(value: unknown): string | undefined {
  return typeof value === "string" && value.length > 0 ? value : undefined;
}

function asTrimmedString(value: unknown): string | undefined {
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : undefined;
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

/** Normalizes kernel shorthand (`py`, `js`, `rs`) to highlighter language names. */
export function normalizeEvalKernel(language: string | undefined): string | undefined {
  if (!language) return undefined;
  const id = language.trim().toLowerCase();
  if (!id) return undefined;
  if (id === "py" || id === "python" || id === "python3") return "python";
  if (id === "js" || id === "javascript" || id === "node" || id === "bun") return "typescript";
  if (id === "ts" || id === "typescript") return "typescript";
  if (id === "rs" || id === "rust") return "rust";
  return id;
}

/** Human badge label for a normalized kernel name. */
export function kernelBadgeLabel(kernel: string | undefined): string | undefined {
  if (!kernel) return undefined;
  switch (kernel.toLowerCase()) {
    case "python":
      return "Python";
    case "typescript":
      return "JS / TS";
    case "javascript":
      return "JS";
    case "rust":
      return "Rust";
    default:
      return kernel;
  }
}

/** Infers kernel only from unambiguous output signatures when none was provided. */
function inferKernelFromOutput(text: string | undefined): string | undefined {
  if (!text) return undefined;
  if (/^Traceback \(most recent call last\):/m.test(text)) return "python";
  if (/^bun test v\d/m.test(text) || /^\s*at\s+\S+\s+\(.*\.[cm]?[jt]sx?:\d+:\d+\)/m.test(text)) {
    return "typescript";
  }
  if (/^error\[E\d{4}\]:/m.test(text) || /^thread '.*' panicked at /m.test(text)) return "rust";
  return undefined;
}

/** Detects whether an eval output block should be syntax-highlighted as JSON, diff, traceback, or terminal. */
export function detectEvalOutputFormat(text: string | undefined): EvalOutputFormat {
  const trimmed = text?.trim() ?? "";
  if (!trimmed) return "terminal";

  // 1. Traceback / stack trace.
  if (
    /^Traceback \(most recent call last\):/m.test(trimmed) ||
    /^thread '.*' panicked at /m.test(trimmed) ||
    /^error\[E\d{4}\]:/m.test(trimmed)
  ) {
    return "traceback";
  }
  const jsStackFrames = trimmed.match(/^\s+at\s+.+:\d+:\d+\)?\s*$/gm);
  if (jsStackFrames && jsStackFrames.length >= 2) {
    return "traceback";
  }

  // 2. Unified diff.
  if (
    /^diff --git /m.test(trimmed) ||
    (/^--- /m.test(trimmed) && /^\+\+\+ /m.test(trimmed) && /^@@ /m.test(trimmed))
  ) {
    return "diff";
  }

  // 3. Pure JSON document.
  if (
    (trimmed.startsWith("{") && trimmed.endsWith("}")) ||
    (trimmed.startsWith("[") && trimmed.endsWith("]"))
  ) {
    try {
      JSON.parse(trimmed);
      return "json";
    } catch {
      // Not single JSON; fall through to JSONL check.
    }
  }

  // 4. JSONL (2+ non-empty lines, all valid JSON objects/arrays).
  const lines = trimmed.split("\n").filter((l) => l.trim().length > 0);
  if (lines.length >= 2 && lines.length <= 200) {
    const looksJsonl = lines.every((l) => {
      const t = l.trim();
      return (t.startsWith("{") && t.endsWith("}")) || (t.startsWith("[") && t.endsWith("]"));
    });
    if (looksJsonl) {
      let valid = true;
      for (const l of lines.slice(0, 20)) {
        try {
          JSON.parse(l);
        } catch {
          valid = false;
          break;
        }
      }
      if (valid) return "json";
    }
  }

  // 5. HTML snippet.
  if (/^<!doctype html>/i.test(trimmed) || (/^<[a-z][\w-]*[\s>]/i.test(trimmed) && /<\/[a-z][\w-]*>\s*$/i.test(trimmed))) {
    return "html";
  }

  return "terminal";
}

/** Explicit step/phase section headers inside plain eval output. */
const SECTION_HEADER_PATTERNS: RegExp[] = [
  // `=== Step name ===` (not pure divider `=======`)
  /^={3,}\s+(.+?)\s+={3,}\s*$/,
  // `--- Step name ---` (not unified diff `--- a/file`)
  /^-{3,}\s+(.+?)\s+-{3,}\s*$/,
  // `== word-e2e.test.ts` or `== user path: 2`
  /^==\s+([^=\s].*?)\s*$/,
  // Markdown H2 `## Phase title`
  /^##\s+(.+?)\s*$/,
  // Explicit phase / step markers: `[phase] Load`, `Phase 1: Load`, `▶ Load`
  /^(?:▶|▸|◆)\s+(.+?)\s*$/,
  /^\[(?:phase|step)(?:\s+\d+)?\]\s*(.+?)\s*$/i,
  /^(?:Phase|Step)\s+\d+\s*[:—–-]\s*(.+?)\s*$/i,
];

function matchSectionHeader(line: string): string | undefined {
  for (const re of SECTION_HEADER_PATTERNS) {
    const m = re.exec(line);
    if (m?.[1]) {
      const title = m[1].trim();
      if (title.length > 0 && title.length <= 120) return title;
    }
  }
  return undefined;
}

const MAX_AUTO_STEPS = 16;

/**
 * Splits a multi-section output string into distinct EvalSteps when explicit
 * phase/section markers are present. Leaves diffs, pure JSON, tracebacks, and
 * flat single-block outputs unsplit.
 */
export function splitEvalOutputSteps(
  text: string,
  running: boolean,
): EvalStep[] {
  const trimmed = text.trimEnd();
  if (!trimmed) return [];

  const wholeFormat = detectEvalOutputFormat(trimmed);
  if (wholeFormat === "json" || wholeFormat === "diff" || wholeFormat === "traceback") {
    return [
      {
        status: running ? "running" : "completed",
        output: trimmed,
        outputFormat: wholeFormat,
      },
    ];
  }

  const lines = trimmed.split("\n");
  interface RawSection {
    title?: string;
    lines: string[];
  }
  const sections: RawSection[] = [];
  let current: RawSection = { lines: [] };
  let inFence = false;
  let headerCount = 0;

  for (const line of lines) {
    if (/^\s*```/.test(line)) {
      inFence = !inFence;
      current.lines.push(line);
      continue;
    }
    const header = !inFence ? matchSectionHeader(line) : undefined;
    if (header) {
      if (current.title !== undefined || current.lines.some((l) => l.trim().length > 0)) {
        sections.push(current);
      }
      current = { title: header, lines: [] };
      headerCount += 1;
    } else {
      current.lines.push(line);
    }
  }
  if (current.title !== undefined || current.lines.some((l) => l.trim().length > 0)) {
    sections.push(current);
  }

  // Only split when we actually found explicit headers and not an excessive dump.
  if (headerCount === 0 || sections.length > MAX_AUTO_STEPS) {
    return [
      {
        status: running ? "running" : "completed",
        output: trimmed,
        outputFormat: wholeFormat,
      },
    ];
  }

  // Single header with empty body? Keep flat.
  if (sections.length === 1 && !sections[0]?.lines.some((l) => l.trim().length > 0)) {
    return [
      {
        status: running ? "running" : "completed",
        output: trimmed,
        outputFormat: wholeFormat,
      },
    ];
  }

  return sections.map((sec, idx) => {
    const body = sec.lines.join("\n").replace(/^\n+/, "").replace(/\s+$/, "");
    const isLast = idx === sections.length - 1;
    const format = detectEvalOutputFormat(body);
    return {
      title: sec.title,
      status: running ? (isLast ? "running" : "completed") : "completed",
      output: body || undefined,
      outputFormat: body ? format : undefined,
    };
  });
}

function extractLogs(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const logs = value
    .map((entry) => {
      if (typeof entry === "string") return entry.trim();
      const rec = asRecord(entry);
      if (!rec) return "";
      const msg = asTrimmedString(rec.message) ?? asTrimmedString(rec.text);
      return msg ?? "";
    })
    .filter(Boolean);
  return logs.length > 0 ? logs : undefined;
}

function formatStepDuration(ms: unknown): string | undefined {
  if (typeof ms !== "number" || !Number.isFinite(ms) || ms < 0) return undefined;
  if (ms < 1000) return `${Math.round(ms)}ms`;
  return `${(ms / 1000).toFixed(ms < 10000 ? 1 : 0)}s`;
}

export interface EvalParseResult {
  evalData: EvalData;
  cells: EvalCell[];
  title: string;
  durationMs?: number;
}

export function buildEvalData(params: {
  rawName: string;
  status: string;
  detail: Record<string, unknown>;
  input: Record<string, unknown>;
  output: unknown;
  outputText?: string;
  plainLabel?: string;
  plainText?: string;
  errorText?: string;
  durationMs?: number;
  extractedCells: EvalCell[];
}): EvalParseResult {
  const {
    rawName,
    status,
    detail,
    input,
    output,
    outputText,
    plainLabel,
    plainText,
    errorText,
    extractedCells,
  } = params;

  const isRunning = status === "running";
  const isFailed = status === "failed";
  const outputObj = asRecord(output);
  const details = asRecord(outputObj?.details) ?? asRecord(detail.details) ?? {};

  const durationMs =
    params.durationMs ??
    (typeof details.durationMs === "number" ? details.durationMs : undefined);

  const explicitKernel = normalizeEvalKernel(
    rawName === "rust"
      ? "rust"
      : (asTrimmedString(details.language) ??
        asTrimmedString(input.language) ??
        asTrimmedString(detail.language)),
  );
  const reset = input.reset === true || details.reset === true;

  // Prefer structured steps/phases if a provider emits them.
  const rawSteps = Array.isArray(details.steps)
    ? details.steps
    : Array.isArray(details.phases)
      ? details.phases
      : undefined;

  const steps: EvalStep[] = [];

  if (rawSteps && rawSteps.length > 0) {
    rawSteps.forEach((entry, idx) => {
      const rec = asRecord(entry);
      if (!rec) return;
      const stepCode = asString(rec.code);
      const stepOut = asString(rec.output) ?? asString(rec.stdout);
      const stepErr = asTrimmedString(rec.error) ?? asTrimmedString(rec.stderr);
      const stepLang = normalizeEvalKernel(asTrimmedString(rec.language)) ?? explicitKernel;
      const rawStepStatus = asTrimmedString(rec.status)?.toLowerCase();
      const isLast = idx === rawSteps.length - 1;
      const stepStatus: EvalStep["status"] =
        rawStepStatus === "failed" || rawStepStatus === "error" || stepErr
          ? "failed"
          : rawStepStatus === "running" || (isRunning && isLast)
            ? "running"
            : "completed";
      steps.push({
        title: asTrimmedString(rec.title) ?? asTrimmedString(rec.name) ?? asTrimmedString(rec.phase),
        status: stepStatus,
        duration: formatStepDuration(rec.durationMs),
        code: stepCode,
        language: stepLang,
        logs: extractLogs(rec.logs),
        output: stepOut?.trimEnd() || undefined,
        outputFormat: stepOut ? detectEvalOutputFormat(stepOut) : undefined,
        error: stepErr,
      });
    });
  } else if (extractedCells.length > 0) {
    extractedCells.forEach((cell, idx) => {
      const isLast = idx === extractedCells.length - 1;
      const cellOutput = cell.output?.trimEnd();
      const subSteps =
        extractedCells.length === 1 && cellOutput
          ? splitEvalOutputSteps(cellOutput, isRunning)
          : undefined;

      if (subSteps && subSteps.length > 1) {
        // Keep the source code on the first step or as its own code header step, then append output phases.
        steps.push({
          title: cell.title,
          status: isRunning ? "running" : isFailed ? "failed" : "completed",
          code: cell.code,
          language: normalizeEvalKernel(cell.language) ?? explicitKernel ?? "typescript",
          logs: extractLogs(details.logs),
        });
        steps.push(...subSteps);
      } else {
        steps.push({
          title: cell.title,
          status: isFailed && isLast ? "failed" : isRunning && isLast ? "running" : "completed",
          code: cell.code,
          language: normalizeEvalKernel(cell.language) ?? explicitKernel ?? "typescript",
          logs: idx === 0 ? extractLogs(details.logs) : undefined,
          output: cellOutput || undefined,
          outputFormat: cellOutput ? detectEvalOutputFormat(cellOutput) : undefined,
        });
      }
    });
  } else {
    // Plain-text eval (Paseo's current omp mapping) or running cell before output arrives.
    const combinedText = (plainText ?? outputText ?? "").trimEnd();
    if (combinedText) {
      const split = splitEvalOutputSteps(combinedText, isRunning);
      if (isFailed && split.length > 0) {
        split[split.length - 1] = { ...split[split.length - 1]!, status: "failed" };
      }
      steps.push(...split);
    }
  }

  const kernel =
    explicitKernel ??
    steps.find((s) => s.language)?.language ??
    inferKernelFromOutput(plainText ?? outputText ?? errorText);

  const meaningfulLabel =
    plainLabel && plainLabel.trim().toLowerCase() !== "eval" && plainLabel.trim().toLowerCase() !== "rust"
      ? plainLabel.trim()
      : undefined;
  const inputTitle = asTrimmedString(input.title) ?? asTrimmedString(details.title);
  const firstStepTitle = steps.find((s) => s.title)?.title;

  const badge = kernelBadgeLabel(kernel);
  const title =
    inputTitle ??
    meaningfulLabel ??
    firstStepTitle ??
    (badge ? `${badge} cell` : rawName === "rust" ? "Rust cell" : "Eval cell");

  return {
    title,
    durationMs,
    cells: extractedCells,
    evalData: {
      kernel,
      title: inputTitle ?? meaningfulLabel,
      reset: reset || undefined,
      steps,
      durationMs,
      error: errorText,
      streaming: isRunning || undefined,
    },
  };
}
