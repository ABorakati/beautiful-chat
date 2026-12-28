/**
 * Markdown, small enough to own. The plugin sandbox admits `react`,
 * `react-native`, `zod` and `@getpaseo/plugin*` only, so a markdown library is
 * not available at any price: this module turns the subset an assistant
 * actually writes into a block tree the renderer walks.
 *
 * Two rules govern every branch below. A malformed document must not throw,
 * and it must not lose a character: anything the grammar does not recognise
 * survives as text, and a construct that starts but never finishes degrades to
 * a `plain` block holding its own source verbatim.
 *
 * Pure module: no React, no runtime imports.
 */

/** One inline run. `text` is the only leaf; every other kind carries runs. */
export type MdInline =
  | { kind: "text"; text: string }
  | { kind: "codeSpan"; text: string }
  | { kind: "strong"; spans: MdInline[] }
  | { kind: "emphasis"; spans: MdInline[] }
  | { kind: "strike"; spans: MdInline[] }
  | { kind: "mark"; spans: MdInline[] }
  | { kind: "link"; href: string; spans: MdInline[] }
  /** `![alt](src)`. The renderer decides whether `src` is something it can draw. */
  | { kind: "image"; src: string; alt: string }
  /** A local path the reply mentions, which the client can offer to show. */
  | { kind: "filePath"; path: string }
  /** Inline LaTeX math (`$...$` or `\(...\)`). */
  | { kind: "math"; tex: string; raw: string };

export interface MdCell {
  spans: MdInline[];
  /** Keep delimiters and surrounding Markdown for the host math renderer. */
  raw?: string;
}

export type MdAlign = "left" | "center" | "right";

/** Deeper hashes clamp to 4: a chat bubble has no room for six tiers. */
export type MdHeadingLevel = 1 | 2 | 3 | 4;

export interface MdListItem {
  spans: MdInline[];
  /** Preserved source markdown when the item contains inline math. */
  raw?: string;
  /** 0 for a top-level item, one step per indent level the author opened. */
  depth: number;
  /** Per item, not per list: `1.` nested under `-` keeps its own kind. */
  ordered: boolean;
  /** The number the author typed, so a list starting at `3.` still says 3. */
  index: number;
  /** Set only by `- [ ]` / `- [x]`; an ordinary bullet leaves it undefined. */
  checked?: boolean;
}

export type MdBlock =
  | { kind: "heading"; level: MdHeadingLevel; spans: MdInline[] }
  | { kind: "paragraph"; spans: MdInline[]; raw?: string }
  | { kind: "list"; ordered: boolean; items: MdListItem[] }
  | { kind: "quote"; paragraphs: MdInline[][]; rawParagraphs?: Array<string | undefined> }
  | { kind: "code"; code: string; language: string }
  | { kind: "math"; tex: string; raw: string }
  | { kind: "rule" }
  | { kind: "table"; header: MdCell[]; rows: MdCell[][]; align: MdAlign[] }
  /** The degraded case: source that opened a construct it never closed. */
  | { kind: "plain"; text: string };

const FENCE_RE = /^ {0,3}(`{3,}|~{3,})[ \t]*(\S*)/;
const MATH_BLOCK_OPEN_RE = /^ {0,3}(\$\$|\\\[)(.*)$/;
const MATH_SIGNAL_RE = /[\\^_=<>+*/{}|~≤≥≠≈×∈→]/;
const PROSE_WORDS_RE = /\b[a-z]{3,}\s+[a-z]{3,}\b/;
const HEADING_RE = /^ {0,3}(#{1,6})[ \t]+(.*)$/;
// Three or more of one marker, nothing else. Checked before the bullet rule,
// which `- - -` would otherwise claim as a list item.
const RULE_RE = /^ {0,3}([-*_])(?:[ \t]*\1){2,}[ \t]*$/;
const QUOTE_RE = /^ {0,3}>[ \t]?(.*)$/;
const BULLET_RE = /^([ \t]*)([-*+])[ \t]+(.*)$/;
const ORDERED_RE = /^([ \t]*)(\d{1,9})[.)][ \t]+(.*)$/;
const TASK_RE = /^\[([ xX])\][ \t]*(.*)$/;
const DELIMITER_CELL_RE = /^:?-+:?$/;
const WORD_RE = /[\w\u00c0-\uffff]/;
const TRAILING_SPACE_RE = /[ \t]+$/;
// ASCII punctuation is exactly what a backslash may escape in markdown.
const ESCAPABLE_RE = /[!-\/:-@\[-`{-~]/;
// Sticky, so a candidate is tested in place instead of slicing the line.
const URL_RE = /(?:https?:\/\/|www\.)[^\s<>()[\]]+/y;
// A pasted HTML attribute is source text, not an automatic link.
const HTML_TAG_RE = /<\/?[a-z][\w-]*(?=[\s/>])(?:[^"'<>]|"[^"]*"|'[^']*')*>/iy;
const INDENTED_CODE_RE = /^(?: {4}|\t)/;

// A path candidate: a Windows drive, UNC share, home prefix, rooted slash, or a
// relative run of POSIX/Windows segments, followed by a body that excludes the
// characters prose wraps paths in — half- and full-width both, so a CJK sentence
// stops the token where it starts. Validation is `isFilePathToken`'s job; this
// only carves the candidate out of the line.
const PATH_TOKEN_RE =
  /(?:[A-Za-z]:[\\/]|\\\\[^\s\\]+[\\/]|~[\\/]|(?:[\w.@-]+[\\/])+|\/)[^\s<>()[\]{}"'`|*?,;，。；：！？（）【】]*/y;

/** Emphasis inside emphasis is rare and cheap to bound; deeper text stays flat. */
const MAX_INLINE_DEPTH = 4;

// Fullwidth and CJK punctuation reads as a break even though the code points
// sit inside the wide range `WORD_RE` calls word characters: a URL or a path
// after "：" or "）" starts a new token, exactly as it would after ":" or ")".
const WIDE_BREAK_RE = /[\u3000-\u303f\uff01-\uff0f\uff1a-\uff20\uff3b-\uff40\uff5b-\uff65]/;

/** Two spaces, or a trailing backslash, are the author asking for a new line. */
const HARD_BREAK_RE = /(?: {2,}|\\)$/;

interface ParseOptions {
  marks?: boolean;
  /** A sent prompt keeps typed line breaks and never embeds images or math. */
  prompt?: boolean;
}

export function parseMarkdown(text: string, options: ParseOptions = {}): MdBlock[] {
  const lines = text.replace(/\r\n?/g, "\n").split("\n");
  const blocks: MdBlock[] = [];
  let index = 0;

  while (index < lines.length) {
    const line = lines[index] ?? "";
    if (line.trim() === "") {
      index++;
      continue;
    }

    // Keep a pasted, indented code block literal, including its indentation.
    if (options.prompt && INDENTED_CODE_RE.test(line)) {
      const start = index++;
      while (index < lines.length && INDENTED_CODE_RE.test(lines[index] ?? "")) index++;
      blocks.push({ kind: "plain", text: lines.slice(start, index).join("\n") });
      continue;
    }

    const fence = FENCE_RE.exec(line);
    if (fence !== null) {
      index = readFence(lines, index, fence, blocks);
      continue;
    }

    const mathOpen = MATH_BLOCK_OPEN_RE.exec(line);
    if (mathOpen !== null) {
      index = readMathBlock(lines, index, mathOpen, blocks);
      continue;
    }

    const heading = HEADING_RE.exec(line);
    if (heading !== null) {
      const hashes = (heading[1] ?? "#").length;
      const level = (hashes > 4 ? 4 : hashes) as MdHeadingLevel;
      const title = (heading[2] ?? "").replace(TRAILING_SPACE_RE, "");
      blocks.push({ kind: "heading", level, spans: parseInline(title, 0, options) });
      index++;
      continue;
    }

    if (RULE_RE.test(line)) {
      blocks.push({ kind: "rule" });
      index++;
      continue;
    }

    if (QUOTE_RE.test(line)) {
      index = readQuote(lines, index, blocks, options);
      continue;
    }

    if (BULLET_RE.test(line) || ORDERED_RE.test(line)) {
      index = readList(lines, index, blocks, options);
      continue;
    }

    if (isTableStart(lines, index)) {
      index = readTable(lines, index, blocks, options);
      continue;
    }

    index = readParagraph(lines, index, blocks, options);
  }

  return blocks;
}

/** True when the line at `index` opens a block, so a paragraph must stop short of it. */
function startsBlock(lines: string[], index: number): boolean {
  const line = lines[index] ?? "";
  if (line.trim() === "") return true;
  if (FENCE_RE.test(line)) return true;
  if (MATH_BLOCK_OPEN_RE.test(line)) return true;
  if (HEADING_RE.test(line)) return true;
  if (RULE_RE.test(line)) return true;
  if (QUOTE_RE.test(line)) return true;
  if (BULLET_RE.test(line)) return true;
  if (ORDERED_RE.test(line)) return true;
  return isTableStart(lines, index);
}

/**
 * A fence owns every line up to its closing run of the same character. An
 * unterminated fence is the normal shape of a streaming answer's tail, and it
 * degrades to `plain` carrying its own source — including the opening fence, so
 * nothing the author typed disappears while the rest of the block arrives.
 */
function readFence(lines: string[], start: number, match: RegExpExecArray, out: MdBlock[]): number {
  const marker = match[1] ?? "```";
  const language = (match[2] ?? "").trim();
  const closeRe = marker.startsWith("~") ? /^~+[ \t]*$/ : /^`+[ \t]*$/;
  const body: string[] = [];
  let index = start + 1;
  let closed = false;

  while (index < lines.length) {
    const line = lines[index] ?? "";
    const trimmed = line.trim();
    if (trimmed.length >= marker.length && closeRe.test(trimmed)) {
      closed = true;
      index++;
      break;
    }
    body.push(line);
    index++;
  }

  if (!closed) {
    out.push({ kind: "plain", text: [lines[start] ?? "", ...body].join("\n") });
    return lines.length;
  }

  out.push({ kind: "code", code: body.join("\n"), language });
  return index;
}

/**
 * Display math blocks (`$$...$$` or `\[...\]`), single-line or multi-line.
 * An unterminated block degrades to `plain` so streaming formulas never vanish.
 */
function readMathBlock(
  lines: string[],
  start: number,
  match: RegExpExecArray,
  out: MdBlock[],
): number {
  const opener = match[1] ?? "$$";
  const closeToken = opener === "$$" ? "$$" : "\\]";
  const rest = (match[2] ?? "").trim();

  // Single-line form: `$$ E = mc^2 $$` or `\[ E = mc^2 \]`
  if (rest.length > 0) {
    const closeIdx = rest.lastIndexOf(closeToken);
    if (closeIdx > -1 && rest.slice(closeIdx + closeToken.length).trim() === "") {
      const tex = rest.slice(0, closeIdx).trim();
      if (tex.length > 0) {
        out.push({ kind: "math", tex, raw: lines[start] ?? "" });
        return start + 1;
      }
    }
  }

  const body: string[] = [];
  if (rest.length > 0) body.push(rest);
  let index = start + 1;
  let closed = false;

  while (index < lines.length) {
    const line = lines[index] ?? "";
    const trimmed = line.trim();
    if (trimmed === closeToken) {
      closed = true;
      index++;
      break;
    }
    if (trimmed.endsWith(closeToken)) {
      const before = trimmed.slice(0, -closeToken.length).trim();
      if (before.length > 0) body.push(before);
      closed = true;
      index++;
      break;
    }
    body.push(line);
    index++;
  }

  const tex = body.join("\n").trim();
  if (!closed || tex.length === 0) {
    out.push({ kind: "plain", text: lines.slice(start, index).join("\n") });
    return index;
  }

  out.push({ kind: "math", tex, raw: lines.slice(start, index).join("\n") });
  return index;
}

/** True when any span in the tree is inline LaTeX math. */
export function hasMathSpan(spans: MdInline[]): boolean {
  for (const span of spans) {
    if (span.kind === "math") return true;
    if ("spans" in span && hasMathSpan(span.spans)) return true;
  }
  return false;
}

/**
 * Consecutive `>` lines only. A lazy continuation — prose under a quote with no
 * marker of its own — reads as the next paragraph instead, which is what an
 * assistant that forgot the marker actually meant.
 */
function readQuote(
  lines: string[],
  start: number,
  out: MdBlock[],
  options: ParseOptions,
): number {
  const collected: string[] = [];
  let index = start;

  while (index < lines.length) {
    const match = QUOTE_RE.exec(lines[index] ?? "");
    if (match === null) break;
    // Nesting flattens: `>> deeper` joins the one level this renderer draws.
    let content = match[1] ?? "";
    let inner = QUOTE_RE.exec(content);
    while (inner !== null) {
      content = inner[1] ?? "";
      inner = QUOTE_RE.exec(content);
    }
    collected.push(content);
    index++;
  }

  const paragraphs: MdInline[][] = [];
  const rawParagraphs: Array<string | undefined> = [];
  let run: string[] = [];
  const flushRun = () => {
    if (run.length === 0) return;
    const joined = options.prompt ? run.join("\n") : joinSoft(run);
    const spans = parseInline(joined, 0, options);
    paragraphs.push(spans);
    rawParagraphs.push(hasMathSpan(spans) ? joined : undefined);
    run = [];
  };
  for (const line of collected) {
    if (line.trim() === "") {
      flushRun();
      continue;
    }
    run.push(line);
  }
  flushRun();

  const hasRaw = rawParagraphs.some((r) => r !== undefined);
  out.push({ kind: "quote", paragraphs, ...(hasRaw ? { rawParagraphs } : {}) });
  return index === start ? start + 1 : index;
}

interface RawItem {
  text: string;
  depth: number;
  ordered: boolean;
  index: number;
  checked?: boolean;
}

/**
 * One list block per run of markers. A top-level marker that switches kind —
 * bullet to number, or plain bullet to checkbox — starts a new block, because
 * those are three different things on screen even when no blank line separates
 * them.
 */
function readList(
  lines: string[],
  start: number,
  out: MdBlock[],
  options: ParseOptions,
): number {
  const items: RawItem[] = [];
  // Each entry is the indent column of one open level, so nesting follows what
  // the author actually typed instead of assuming two spaces per level.
  const indents: number[] = [];
  let index = start;
  let blankSeen = false;
  let blockOrdered: boolean | null = null;
  let blockTask: boolean | null = null;

  while (index < lines.length) {
    const raw = lines[index] ?? "";

    if (raw.trim() === "") {
      blankSeen = true;
      index++;
      continue;
    }

    // A rule, heading, fence, or math block ends the list rather than being
    // swallowed as item text.
    if (
      RULE_RE.test(raw) ||
      HEADING_RE.test(raw) ||
      FENCE_RE.test(raw) ||
      MATH_BLOCK_OPEN_RE.test(raw)
    ) {
      break;
    }

    const bullet = BULLET_RE.exec(raw);
    const ordered = bullet === null ? ORDERED_RE.exec(raw) : null;
    const marker = bullet ?? ordered;

    if (marker !== null) {
      const depth = depthFor(indents, indentWidth(marker[1] ?? ""));
      const body = marker[3] ?? "";
      const task = bullet === null ? null : TASK_RE.exec(body);
      const isOrdered = bullet === null;
      const isTask = task !== null;

      if (depth === 0) {
        if (blockOrdered !== null && (blockOrdered !== isOrdered || blockTask !== isTask)) break;
        blockOrdered = isOrdered;
        blockTask = isTask;
      } else if (blockOrdered === null) {
        blockOrdered = isOrdered;
        blockTask = isTask;
      }

      const item: RawItem = {
        text: task === null ? body : (task[2] ?? ""),
        depth,
        ordered: isOrdered,
        index: isOrdered ? Number(marker[2] ?? "1") : items.length + 1,
      };
      if (task !== null) item.checked = (task[1] ?? " ").toLowerCase() === "x";
      items.push(item);
      blankSeen = false;
      index++;
      continue;
    }

    const previous = items[items.length - 1];
    if (previous === undefined) break;
    // After a blank line only indented prose still belongs to the item; flush
    // left text is the paragraph that follows the list.
    if (blankSeen && indentWidth(raw) < 2) break;
    if (blankSeen && startsBlock(lines, index)) break;
    previous.text += (options.prompt ? "\n" : " ") + raw.trim();
    blankSeen = false;
    index++;
  }

  if (items.length === 0) return start + 1;

  // A bare marker is often the unfinished tail of a streaming answer. A sent
  // prompt is complete, even when the author left a checkbox unlabelled.
  const parsed: MdListItem[] = [];
  for (const item of items) {
    const trimmed = item.text.trim();
    const spans = parseInline(trimmed, 0, options);
    if (spans.length === 0 && !options.prompt) continue;
    const entry: MdListItem = {
      spans,
      ...(hasMathSpan(spans) ? { raw: trimmed } : {}),
      depth: item.depth,
      ordered: item.ordered,
      index: item.index,
    };
    if (item.checked !== undefined) entry.checked = item.checked;
    parsed.push(entry);
  }
  if (parsed.length === 0) return index;

  out.push({ kind: "list", ordered: blockOrdered ?? false, items: parsed });
  return index;
}

/** Resolves an indent column against the open levels, opening one when it grows. */
function depthFor(indents: number[], indent: number): number {
  while (indents.length > 1) {
    const top = indents[indents.length - 1] ?? 0;
    if (indent >= top) break;
    indents.pop();
  }
  const top = indents[indents.length - 1];
  if (top === undefined) {
    indents.push(indent);
    return 0;
  }
  // Two columns is the smallest deliberate nest; one is a stray space.
  if (indent >= top + 2) {
    indents.push(indent);
    return indents.length - 1;
  }
  return indents.length - 1;
}

function indentWidth(prefix: string): number {
  let width = 0;
  for (let i = 0; i < prefix.length; i++) {
    const ch = prefix[i];
    if (ch === "\t") width += 4;
    else if (ch === " ") width += 1;
    else break;
  }
  return width;
}

/**
 * A table needs a pipe in both the header and the delimiter. Requiring the
 * delimiter's pipe keeps prose that happens to contain a `|` above a `---` rule
 * from being read as a one-column table.
 */
function isTableStart(lines: string[], index: number): boolean {
  const header = lines[index] ?? "";
  if (!header.includes("|")) return false;
  const delimiter = lines[index + 1];
  if (delimiter === undefined || !delimiter.includes("|")) return false;
  return parseDelimiter(delimiter) !== null;
}

function parseCell(source: string, options: ParseOptions): MdCell {
  const raw = source.trim();
  const spans = parseInline(raw, 0, options);
  return hasMathSpan(spans) ? { spans, raw } : { spans };
}

function readTable(lines: string[], start: number, out: MdBlock[], options: ParseOptions): number {
  let end = start;
  while (end < lines.length) {
    const line = lines[end] ?? "";
    if (line.trim() === "" || !line.includes("|")) break;
    end++;
  }

  const headerCells = splitCells(lines[start] ?? "");
  const align = parseDelimiter(lines[start + 1] ?? "");
  // A header and a delimiter that disagree on width is not a table anyone can
  // read; the run keeps its pipes as plain text instead of being reshaped.
  if (align === null || headerCells.length === 0 || align.length !== headerCells.length) {
    out.push({ kind: "plain", text: lines.slice(start, end).join("\n") });
    return end === start ? start + 1 : end;
  }

  const width = headerCells.length;
  const rows: MdCell[][] = [];
  for (let index = start + 2; index < end; index++) {
    const cells = splitCells(lines[index] ?? "");
    const row: MdCell[] = [];
    for (let column = 0; column < width; column++) {
      row.push(parseCell(cells[column] ?? "", options));
    }
    // A row wider than its header keeps the overflow in the last column: a
    // half-written streaming row must not delete text it already carries.
    if (cells.length > width) {
      const last = row[width - 1];
      const overflow = cells.slice(width).join(" ").trim();
      if (last !== undefined && overflow !== "") {
        last.spans.push({ kind: "text", text: ` ${overflow}` });
        if (last.raw !== undefined) last.raw += ` ${overflow}`;
      }
    }
    rows.push(row);
  }

  out.push({
    kind: "table",
    header: headerCells.map((cell) => parseCell(cell, options)),
    rows,
    align,
  });
  return end;
}

function parseDelimiter(line: string): MdAlign[] | null {
  const cells = splitCells(line);
  if (cells.length === 0) return null;
  const align: MdAlign[] = [];
  for (const cell of cells) {
    const text = cell.trim();
    if (!DELIMITER_CELL_RE.test(text)) return null;
    const left = text.startsWith(":");
    const right = text.endsWith(":");
    align.push(left && right ? "center" : right ? "right" : "left");
  }
  return align;
}

/** Splits on unescaped pipes. Outer pipes are optional, as they are in the wild. */
function splitCells(line: string): string[] {
  const body = line.trim();
  const cells: string[] = [];
  let buffer = "";
  let index = body.startsWith("|") ? 1 : 0;

  for (; index < body.length; index++) {
    const ch = body[index];
    if (ch === "\\" && body[index + 1] === "|") {
      buffer += "|";
      index++;
      continue;
    }
    if (ch === "|") {
      cells.push(buffer);
      buffer = "";
      continue;
    }
    buffer += ch ?? "";
  }
  if (buffer.trim() !== "" || cells.length === 0) cells.push(buffer);
  return cells;
}

function readParagraph(
  lines: string[],
  start: number,
  out: MdBlock[],
  options: ParseOptions,
): number {
  const collected: string[] = [];
  let index = start;

  while (index < lines.length) {
    if (index > start && startsBlock(lines, index)) break;
    const raw = lines[index] ?? "";
    if (raw.trim() === "") break;
    collected.push(raw);
    index++;
  }

  if (collected.length === 0) return start + 1;
  const joined = options.prompt ? collected.join("\n") : joinSoft(collected);
  const spans = parseInline(joined, 0, options);
  out.push({
    kind: "paragraph",
    spans,
    ...(hasMathSpan(spans) ? { raw: joined } : {}),
  });
  return index;
}

/**
 * Markdown's soft break is a space, so hard-wrapped prose reflows to the card's
 * width instead of keeping the author's column. Only an explicit two-space or
 * backslash ending survives as a real line break.
 */
function joinSoft(lines: string[]): string {
  let out = "";
  for (let index = 0; index < lines.length; index++) {
    const line = lines[index] ?? "";
    const hard = HARD_BREAK_RE.test(line);
    out += line.replace(TRAILING_SPACE_RE, "").replace(/\\$/, "");
    if (index < lines.length - 1) out += hard ? "\n" : " ";
  }
  return out;
}

function isWordChar(ch: string): boolean {
  return ch !== "" && WORD_RE.test(ch);
}

/**
 * Inline runs. Every marker that fails to close is written back as the literal
 * characters the author typed, so `2 * 3 * 4` and a stray `**` read as prose
 * rather than vanishing into an unfinished span.
 */
function parseInline(src: string, depth: number, options: ParseOptions): MdInline[] {
  if (src === "") return [];
  if (depth >= MAX_INLINE_DEPTH) return [{ kind: "text", text: src }];

  const out: MdInline[] = [];
  let buffer = "";
  let index = 0;

  const flush = (): void => {
    if (buffer !== "") {
      out.push({ kind: "text", text: buffer });
      buffer = "";
    }
  };

  while (index < src.length) {
    const ch = src[index] ?? "";

    if (options.prompt && ch === "<") {
      HTML_TAG_RE.lastIndex = index;
      const tag = HTML_TAG_RE.exec(src);
      if (tag) {
        buffer += tag[0];
        index += tag[0].length;
        continue;
      }
    }

    if (ch === "\\") {
      const next = src[index + 1] ?? "";
      // Inline LaTeX math: `\(...\)`
      if (next === "(") {
        const close = findParenMathClose(src, index + 2);
        if (close > index + 2) {
          const tex = src.slice(index + 2, close).trim();
          if (tex.length > 0) {
            flush();
            const raw = src.slice(index, close + 2);
            out.push(options.prompt ? { kind: "text", text: raw } : { kind: "math", tex, raw });
            index = close + 2;
            continue;
          }
        }
      }
      // A UNC share starts with two backslashes. Let the path scanner keep both.
      if (ESCAPABLE_RE.test(next) && !(options.prompt && next === "\\")) {
        buffer += next;
        index += 2;
        continue;
      }
    }

    // Inline LaTeX math: `$...$` (guarded against currency like `$5 and $10`
    // and shell variables like `$HOME`).
    if (ch === "$" && src[index + 1] !== "$") {
      const prev = src[index - 1] ?? "";
      if (!/[0-9\\$]/.test(prev)) {
        const close = findDollarMathClose(src, index);
        if (close > index + 1) {
          const tex = src.slice(index + 1, close);
          flush();
          const raw = src.slice(index, close + 1);
          out.push(options.prompt ? { kind: "text", text: raw } : { kind: "math", tex, raw });
          index = close + 1;
          continue;
        }
      }
    }

    if (ch === "`") {
      let run = 1;
      while (src[index + run] === "`") run++;
      const close = src.indexOf("`".repeat(run), index + run);
      if (close > -1) {
        flush();
        let text = src.slice(index + run, close);
        // One padding space each side is the escape for code that starts or
        // ends with a backtick; it is not part of the code.
        if (text.length > 2 && text.startsWith(" ") && text.endsWith(" ")) {
          text = text.slice(1, -1);
        }
        out.push({ kind: "codeSpan", text });
        index = close + run;
        continue;
      }
    }

    // `***both***` is bold and italic at once. It is tested before the `**`
    // branch, which would close on the third star and leave a stray marker.
    if (ch === "*" && src[index + 1] === "*" && src[index + 2] === "*") {
      const close = src.indexOf("***", index + 3);
      if (close > index + 3) {
        flush();
        out.push({
          kind: "strong",
          spans: [{ kind: "emphasis", spans: parseInline(src.slice(index + 3, close), depth + 2, options) }],
        });
        index = close + 3;
        continue;
      }
    }
    if ((ch === "*" || ch === "~") && src[index + 1] === ch) {
      const close = src.indexOf(ch + ch, index + 2);
      if (close > index + 2) {
        flush();
        out.push({
          kind: ch === "*" ? "strong" : "strike",
          spans: parseInline(src.slice(index + 2, close), depth + 1, options),
        });
        index = close + 2;
        continue;
      }
    }

    if (ch === "*" || ch === "_") {
      const close = findEmphasisClose(src, index, ch);
      if (close > index + 1) {
        flush();
        out.push({ kind: "emphasis", spans: parseInline(src.slice(index + 1, close), depth + 1, options) });
        index = close + 1;
        continue;
      }
    }

    // `==mark==`, the highlighter convention markdown-it-mark established.
    // Both edges must touch content, so a comparison written in prose —
    // "if a == b" — keeps its equals signs instead of highlighting " b".
    if (options.marks !== false && ch === "=" && src[index + 1] === "=") {
      const close = src.indexOf("==", index + 2);
      if (
        close > index + 2 &&
        (src[index + 2] ?? " ").trim() !== "" &&
        (src[close - 1] ?? " ").trim() !== ""
      ) {
        flush();
        out.push({
          kind: "mark",
          spans: parseInline(src.slice(index + 2, close), depth + 1, options),
        });
        index = close + 2;
        continue;
      }
    }

    if (ch === "[" || (ch === "!" && src[index + 1] === "[")) {
      const open = ch === "!" ? index + 1 : index;
      const labelEnd = matchBracket(src, open, "[", "]");
      if (labelEnd > -1 && src[labelEnd + 1] === "(") {
        const hrefEnd = matchBracket(src, labelEnd + 1, "(", ")");
        if (hrefEnd > -1) {
          if (options.prompt && ch === "!") {
            buffer += src.slice(index, hrefEnd + 1);
            index = hrefEnd + 1;
            continue;
          }
          const href = cleanHref(src.slice(labelEnd + 2, hrefEnd));
          const label = src.slice(open + 1, labelEnd);
          flush();
          if (ch === "!") {
            // An image is a leaf: the alt text is prose for a reader who cannot
            // see the picture, never a run of further markup.
            out.push({ kind: "image", src: unescapeMarkdown(href), alt: unescapeMarkdown(label) });
          } else {
            out.push({
              kind: "link",
              href,
              spans:
                label === "" ? [{ kind: "text", text: href }] : parseInline(label, depth + 1, options),
            });
          }
          index = hrefEnd + 1;
          continue;
        }
      }
    }

    if (
      (ch === "h" || ch === "w") &&
      (!isWordChar(src[index - 1] ?? "") || WIDE_BREAK_RE.test(src[index - 1] ?? ""))
    ) {
      URL_RE.lastIndex = index;
      const match = URL_RE.exec(src);
      if (match !== null) {
        // Sentence punctuation that trails a bare URL belongs to the prose,
        // half- and full-width both.
        const url = (match[0] ?? "").replace(/[.,;:!?'"]*[，。；：！？）】』」]+$/, "");
        if (url !== "") {
          flush();
          out.push({
            kind: "link",
            href: url.startsWith("www.") ? `https://${url}` : url,
            spans: [{ kind: "text", text: url }],
          });
          index += url.length;
          continue;
        }
      }
    }

    // A local path only ever starts at a break: after a space, punctuation or
    // the string's own edge. Mid-word slashes — "and/or" — never trigger.
    if (
      (ch === "/" || ch === "~" || ch === "." || (ch === "\\" && src[index + 1] === "\\") || WORD_RE.test(ch)) &&
      (!isWordChar(src[index - 1] ?? "") || WIDE_BREAK_RE.test(src[index - 1] ?? ""))
    ) {
      PATH_TOKEN_RE.lastIndex = index;
      const match = PATH_TOKEN_RE.exec(src);
      const candidate = match === null ? "" : (match[0] ?? "");
      const filePath = candidate === "" ? null : isFilePathToken(candidate);
      if (filePath !== null) {
        flush();
        out.push({ kind: "filePath", path: filePath });
        index += filePath.length;
        continue;
      }
    }

    buffer += ch;
    index++;
  }

  flush();
  return out;
}

/** Finds the closing `\)` for an inline `\(...\)` math span. */
function findParenMathClose(src: string, start: number): number {
  for (let i = start; i < src.length - 1; i++) {
    if (src[i] === "\\" && src[i + 1] === ")") return i;
    if (src[i] === "\\" && src[i + 1] === "\\") {
      i++;
      continue;
    }
  }
  return -1;
}

/**
 * Finds the closing `$` for inline `$...$` math, rejecting currency ranges
 * (`$5 and $10`), whitespace-padded delimiters, and multi-word plain prose.
 */
function findDollarMathClose(src: string, open: number): number {
  const first = src[open + 1] ?? "";
  if (first === "" || /\s/.test(first) || first === "$") return -1;

  for (let i = open + 1; i < src.length; i++) {
    const c = src[i];
    if (c === "\n") return -1;
    if (c === "\\") {
      i++;
      continue;
    }
    if (c !== "$") continue;
    if (src[i + 1] === "$") return -1;
    // Closing `$` cannot sit after whitespace or directly before a digit.
    if (/\s/.test(src[i - 1] ?? "")) return -1;
    if (/[0-9]/.test(src[i + 1] ?? "")) return -1;
    const inner = src.slice(open + 1, i);
    if (!isLikelyInlineMath(inner)) return -1;
    return i;
  }
  return -1;
}

function isLikelyInlineMath(inner: string): boolean {
  if (!inner.trim()) return false;
  // Pure currency/number without math operators (e.g. `$5.00$`).
  if (/^[0-9]/.test(inner) && !MATH_SIGNAL_RE.test(inner)) return false;
  // Plain English prose without math operators (e.g. `$foo bar baz$`).
  if (PROSE_WORDS_RE.test(inner) && !MATH_SIGNAL_RE.test(inner)) return false;
  return true;
}

/**
 * A single `*` or `_` closes on the next lone marker that does not sit against
 * whitespace. `_` additionally needs word boundaries on both ends, so
 * `snake_case_name` stays one word instead of turning half of it italic.
 */
function findEmphasisClose(src: string, open: number, marker: string): number {
  if ((src[open + 1] ?? " ").trim() === "") return -1;
  if (marker === "_" && isWordChar(src[open - 1] ?? "")) return -1;

  for (let index = open + 1; index < src.length; index++) {
    const ch = src[index];
    if (ch === "\\") {
      index++;
      continue;
    }
    if (ch !== marker) continue;
    if (src[index + 1] === marker) {
      index++;
      continue;
    }
    if ((src[index - 1] ?? " ").trim() === "") continue;
    if (marker === "_" && isWordChar(src[index + 1] ?? "")) continue;
    return index;
  }
  return -1;
}

/** Index of the delimiter closing the one at `start`, or -1 when it never closes. */
function matchBracket(src: string, start: number, open: string, close: string): number {
  let depth = 0;
  for (let index = start; index < src.length; index++) {
    const ch = src[index];
    if (ch === "\\") {
      index++;
      continue;
    }
    if (ch === open) depth++;
    else if (ch === close) {
      depth--;
      if (depth === 0) return index;
    }
  }
  return -1;
}

function cleanHref(raw: string): string {
  let href = raw.trim();
  // Angle-bracket destinations (`<Docs/Art/Weapon Effects.md>`) allow spaces
  // and may be followed by an optional link title.
  if (href.startsWith("<")) {
    const close = href.indexOf(">");
    if (close > 0) return href.slice(1, close);
  }
  // A link title follows the target after whitespace and is delimited by
  // quotes or parentheses: `(url "title")`, `(url 'title')`, `(url (title))`.
  // Leave unquoted spaces inside local file paths intact.
  const titleMatch = /^(.*?)\s+(?:"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|\((?:\\.|[^()\\])*\))$/.exec(
    href,
  );
  if (titleMatch !== null) {
    href = (titleMatch[1] ?? "").trim();
  }
  return href;
}

/**
 * Drops the backslashes an author (or the daemon, for a provider image) put in
 * front of `)`, `]` and `\\` so they would survive the bracket matcher.
 */
function unescapeMarkdown(raw: string): string {
  return raw.replace(/\\([\\\]\)])/g, "$1");
}

const EXTENSIONLESS_FILENAMES = new Set([
  "makefile",
  "gnumakefile",
  "dockerfile",
  "containerfile",
  "justfile",
  "procfile",
  "vagrantfile",
  "gemfile",
  "rakefile",
  "brewfile",
  "podfile",
  "cartfile",
  "cmakelists.txt",
  "license",
  "readme",
  "changelog",
  "contributing",
  "codeowners",
  "authors",
  ".gitignore",
  ".gitattributes",
  ".editorconfig",
  ".npmrc",
  ".nvmrc",
  ".env",
  ".env.local",
  ".env.example",
  ".prettierrc",
  ".eslintrc",
  ".dockerignore",
]);

/** Curated extensions allowed for bare root filenames inside inline code spans. */
const BARE_FILE_EXTENSIONS = new Set([
  "ts", "tsx", "js", "jsx", "cjs", "mjs", "json", "jsonl", "md", "mdx", "txt",
  "yaml", "yml", "toml", "ini", "cfg", "conf", "env", "py", "rs", "go", "rb",
  "java", "kt", "swift", "c", "h", "cc", "cpp", "hpp", "cs", "php", "sh",
  "bash", "zsh", "ps1", "bat", "cmd", "sql", "html", "htm", "css", "scss",
  "less", "xml", "svg", "png", "jpg", "jpeg", "gif", "webp", "pdf", "csv",
  "tsv", "lock", "diff", "patch", "vue", "svelte", "astro", "prisma", "graphql",
  "gql", "proto", "tf", "tfvars", "nix", "lua", "zig", "ex", "exs", "erl",
  "hs", "ml", "r", "rmd", "tex", "bib", "docx", "xlsx", "pptx",
]);

const LINE_SELECTOR_SUFFIX_RE = /(?::\d+(?::\d+)?(?:-\d+(?::\d+)?)?|#L\d+(?:-L?\d+)?)$/;

/**
 * Whether a token reads as a local path a daemon or workspace could resolve,
 * and the cleaned path when it does.
 *
 * The bar is deliberately high: an absolute shape (drive, UNC, home, or a
 * leading slash) is accepted on its own, while a relative token must end in a
 * file extension or a known extensionless filename (like `Dockerfile`), so
 * "and/or" and dates like "2024/01" stay prose. Trailing sentence punctuation
 * is stripped; `:55`, `:10-20`, and `#L10-L20` line selectors are preserved.
 * Pass `{ allowBare: true }` for inline code spans so root-level files like
 * `` `package.json` `` or `` `Makefile` `` become clickable too.
 */
export function isFilePathToken(raw: string, options?: { allowBare?: boolean }): string | null {
  const token = raw.trim().replace(/[.,;:!?'"]+$/, "");
  if (token.length < 3) return null;
  if (token.includes("://")) return null;
  if (/[<>()[\]{}"'`|*?,;，。；：！？（）【】\s]/.test(token)) return null;

  const windows = /^[A-Za-z]:[\\/]/.test(token) || /^\\\\[^\\]+[\\/][^\\/]+/.test(token);
  const rooted = token.startsWith("/") || token.startsWith("~/") || token.startsWith("~\\");
  const bare = token.replace(LINE_SELECTOR_SUFFIX_RE, "");
  if (!bare) return null;

  const rest = /^[A-Za-z]:[\\/]/.test(bare) ? bare.slice(2) : bare;
  const hasSlash = /[\\/]/.test(rest);
  const baseName = bare.split(/[\\/]/).pop()?.toLowerCase() ?? "";

  if (!hasSlash) {
    if (!options?.allowBare) return null;
    if (EXTENSIONLESS_FILENAMES.has(baseName)) return token;
    const dot = baseName.lastIndexOf(".");
    if (dot <= 0) return null;
    const ext = baseName.slice(dot + 1);
    return BARE_FILE_EXTENSIONS.has(ext) ? token : null;
  }

  if (windows || rooted) return token;
  if (EXTENSIONLESS_FILENAMES.has(baseName)) return token;
  if (!/\.[A-Za-z0-9]{1,10}$/.test(bare)) return null;
  return token;
}

/** The text a reader sees, for measuring and for copy targets. */
export function inlineToText(spans: MdInline[]): string {
  let out = "";
  for (const span of spans) {
    if (span.kind === "text" || span.kind === "codeSpan") out += span.text;
    else if (span.kind === "math") out += span.tex;
    else if (span.kind === "image") out += span.alt;
    else if (span.kind === "filePath") out += span.path;
    else out += inlineToText(span.spans);
  }
  return out;
}
