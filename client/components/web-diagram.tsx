import React from "react";
import { Text, View, type TextProps, type TextStyle, type ViewProps } from "react-native";
import { fontMonoStack } from "./theme-tokens";

// Require diagram structure in generic text. Logs often contain pipes and arrows.
export function isWebDiagram(language: string, code: string): boolean {
  if (/^(?:ascii|ascii-art|diagram)$/i.test(language)) return true;
  if (!/^(?:text|txt|plaintext)$/i.test(language) || !code.includes("\n")) return false;
  return /[┌┐└┘├┤┬┴┼╭╮╰╯]|─{2,}|\+-{2,}\+|^[ \t]*[│|▼▲↓↑][ \t│|▼▲↓↑]*$/m.test(code);
}

// Keep the source characters selectable and searchable. The two pseudo-elements
// paint the vertical and horizontal strokes all the way to the cell boundaries.
// Without the web stylesheet the original text remains visible.
// u, d, l and r name the sides of a cell that carry ink.
const arms: Record<string, string> = {
  "│": "ud", "─": "lr", "┌": "dr", "┐": "dl", "└": "ur", "┘": "ul",
  "├": "udr", "┤": "udl", "┬": "dlr", "┴": "ulr", "┼": "udlr",
  "▼": "u-tip", "▲": "d-tip", "↓": "u-tip", "↑": "d-tip",
  "▶": "east", "◀": "west", "|": "ud", v: "u-tip",
};

export const DIAGRAM_CSS = `
[data-bcdiagram] { overflow-x: auto; overflow-y: hidden; }
[data-bcgrid] { width: max-content; margin-inline: auto; }
[data-bcgrid] [dir] { white-space: pre; }
[data-bcstroke] {
  display: inline-block;
  vertical-align: top;
  width: 1ch;
  height: 100%;
  -webkit-text-fill-color: transparent;
  --pen: max(1px, .076em);
}
[data-bcstroke="lr"] { width: auto; }
[data-bcstroke]::before, [data-bcstroke]::after {
  content: "";
  position: absolute;
  background: currentColor;
  pointer-events: none;
}
[data-bcstroke]::before {
  left: 50%; transform: translateX(-50%); width: var(--pen);
  top: 50%; bottom: 50%;
}
[data-bcstroke*="u"]::before { top: 0; }
[data-bcstroke*="d"]::before { bottom: 0; }
[data-bcstroke]::after {
  top: 50%; transform: translateY(-50%); height: var(--pen);
  left: 50%; right: 50%;
}
[data-bcstroke*="l"]::after { left: 0; }
[data-bcstroke*="r"]::after { right: 0; }
[data-bcstroke$="-tip"]::after {
  left: 0; right: 0; height: .42em;
  clip-path: polygon(0 0, 100% 0, 50% 100%);
}
[data-bcstroke="d-tip"]::after { transform: translateY(-50%) rotate(180deg); }
[data-bcstroke="east"]::after, [data-bcstroke="west"]::after {
  left: 0; right: 0; height: .5em;
  clip-path: polygon(0 0, 100% 50%, 0 100%);
}
[data-bcstroke="west"]::after { transform: translateY(-50%) rotate(180deg); }
`;

const diagram = { dataSet: { bcdiagram: true, pmono: true } } as ViewProps;
const grid = { dataSet: { bcgrid: true } } as ViewProps;

// Make a same-length drawing guide. Only the guide changes: each span
// below keeps its original slice, even for ASCII boxes and arrows.
function guideFor(line: string, above: string, below: string, boxes: boolean): string {
  let guide = line.replace(/<--+|--+>?/g, run => {
    if (run.startsWith("<")) return "◀" + "─".repeat(run.length - 1);
    if (run.endsWith(">")) return "─".repeat(run.length - 1) + "▶";
    return run;
  });
  if (!boxes) return guide;
  if (guide.trimStart().startsWith("|") && guide.indexOf("|") !== guide.lastIndexOf("|")) {
    guide = guide.replace(/\|/g, "│");
  }
  if (!/^[+\- ]+$/.test(line) || !line.includes("+-")) return guide;

  // The border is ASCII. Count each wide character in adjacent labels twice
  // when deciding which arms of a '+' actually meet a vertical edge.
  const wide = /[\u1100-\u115f\u2e80-\ua4cf\uac00-\ud7a3\uf900-\ufaff\ufe30-\ufe6f\uff01-\uff60\uffe0-\uffe6\u{20000}-\u{3fffd}]/gu;
  const top = above.replace(wide, "  ");
  const bottom = below.replace(wide, "  ");
  return line.replace(/[+-]/g, (ch, col) => {
    const up = top[col] === "|";
    const down = bottom[col] === "|";
    const left = line[col - 1] === "-";
    const right = line[col + 1] === "-";
    if (ch === "-" || (left && right)) {
      if (up && down) return "┼";
      return up ? "┴" : down ? "┬" : "─";
    }
    if (right) return up && down ? "├" : up ? "└" : "┌";
    if (left) return up && down ? "┤" : up ? "┘" : "┐";
    return ch;
  });
}

function strokes(line: string, guide: string, connectorsOnly: boolean) {
  // Empty block elements disappear from a browser selection.
  if (!line) return "\n";
  const pattern = /─+|[│┌┐└┘├┤┬┴┼▼▲↑↓▶◀|v]/g;
  const parts: React.ReactNode[] = [];
  let start = 0;
  for (const match of guide.matchAll(pattern)) {
    const i = match.index;
    const glyph = match[0].charAt(0);
    if (!connectorsOnly && "▼▲↑↓|v".includes(glyph)) continue;
    if (glyph === "▶" && guide[i - 1] !== "─") continue;
    if (glyph === "◀" && guide[i + 1] !== "─") continue;
    if (i > start) parts.push(line.slice(start, i));
    const marker = { dataSet: { bcstroke: arms[glyph] } } as TextProps;
    start = i + match[0].length;
    parts.push(<Text key={i} {...marker}>{line.slice(i, start)}</Text>);
  }
  if (start < line.length) parts.push(line.slice(start));
  return parts;
}

export function WebDiagram({ lines, textStyle, numberStyle, lineOpacity }: {
  lines: string[];
  textStyle: TextStyle;
  numberStyle?: TextStyle;
  lineOpacity(index: number): number;
}) {
  // The bundled plain Iosevka has a half-em advance, so CJK occupies two
  // cells and ligatures cannot change the shape of an ASCII sequence.
  const size = textStyle.fontSize ?? 12;
  const boxes = lines.some(line => /\+-{2,}\+/.test(line));
  const label = { fontSize: size, color: textStyle.color, fontFamily: fontMonoStack, flexShrink: 0 };
  return (
    <View {...diagram}>
      <View {...grid}>
        {lines.map((line, i) => {
          const guide = guideFor(line, lines[i - 1] ?? "", lines[i + 1] ?? "", boxes);
          const trimmed = guide.trim();
          const connectorsOnly =
            /^[│─┌┐└┘├┤┬┴┼▼▲↑↓▶◀| \t]+$/.test(trimmed) ||
            (trimmed === "v" && lines[i - 1]?.[line.indexOf("v")] === "|");
          const height = Math.round(size * (connectorsOnly ? 0.9 : 1.4));
          return (
            <View key={i} style={{ flexDirection: "row", opacity: lineOpacity(i) }}>
              {numberStyle && <Text style={[numberStyle, { lineHeight: height }]}>{i + 1}</Text>}
              <Text selectable style={{ ...label, height, lineHeight: height }}>
                {strokes(line, guide, connectorsOnly)}
              </Text>
            </View>
          );
        })}
      </View>
    </View>
  );
}
