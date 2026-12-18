import React, { useMemo, useState } from "react";
import { Platform, Text, View, useWindowDimensions } from "react-native";
import type { TextLayoutEvent, TextStyle } from "react-native";
import { ScrollView } from "@getpaseo/plugin/client/ui";

export function isTextDiagram(language: string, code: string): boolean {
  if (/^(?:ascii|ascii-art|diagram)$/i.test(language)) return true;
  if (!/^(?:text|txt|plaintext)$/i.test(language) || !code.includes("\n")) return false;
  return /[\u2500-\u257f▲▼◀▶]|\+[-=]{2}|[-=]{2}[+>]|^[ \t]*\||^[ \t]*[↑↓←→][ \t↑↓←→]*$/m.test(code);
}

// The plugin installs Iosevka with @font-face on web only. A proportional
// system fallback (or custom face) cannot preserve the spaces in a diagram.
const diagramFont = Platform.OS === "ios" ? "Menlo" : "monospace";

// Native monospace fonts often lack box drawing, arrows and CJK. Keep a single
// selectable line, adjusting the advance of each fallback run to one or two
// cells. Consecutive strokes share a span even on a very long horizontal rule.
const FALLBACK_RUN = /([\u2190-\u21ff\u2500-\u25ff])\1*|[\u1100-\u115f\u2e80-\ua4cf\uac00-\ud7a3\uf900-\ufaff\ufe30-\ufe6f\uff01-\uff60\uffe0-\uffe6\u{20000}-\u{3fffd}]+/gu;
const WIDE = "中";
// A stroke can extend beyond its advance at the edge of a line. Flank the
// sample with ordinary cells so that overhang isn't multiplied across a row.
const REPEATS = 8;
function probe(glyph: string): string {
  return "M" + glyph.repeat(REPEATS) + "M";
}

type Run = { text: string; sample?: string };

function diagramRuns(line: string, samples: Set<string>): Run[] {
  const runs: Run[] = [];
  let start = 0;
  for (const match of line.matchAll(FALLBACK_RUN)) {
    if (match.index > start) runs.push({ text: line.slice(start, match.index) });
    const sample = match[1] ?? WIDE;
    samples.add(sample);
    runs.push({ text: match[0], sample });
    start = match.index + match[0].length;
  }
  if (start < line.length) runs.push({ text: line.slice(start) });
  return runs;
}

export function NativeDiagram({
  lines,
  textStyle,
  numberStyle,
  lineOpacity,
}: {
  lines: string[];
  textStyle: TextStyle;
  numberStyle?: TextStyle;
  lineOpacity(index: number): number;
}) {
  const { fontScale } = useWindowDimensions();
  const safeFontScale = fontScale || 1;
  const style = useMemo<TextStyle>(
    () => ({ ...textStyle, flex: 0, fontFamily: diagramFont }),
    [textStyle],
  );
  const probeStyle = useMemo<TextStyle[]>(
    () => [style, { width: (style.fontSize ?? 12) * safeFontScale * REPEATS * 2 }],
    [style, safeFontScale],
  );
  const { rows, samples } = useMemo(() => {
    const glyphs = new Set(["M"]);
    const rows = lines.map((line) => diagramRuns(line, glyphs));
    return { rows, samples: [...glyphs] };
  }, [lines]);
  const [spacing, setSpacing] = useState<Record<string, number>>({});
  // Android 15+ trims half the tracking at the left edge of a line. Restore
  // that half and keep the widest leading glyph inside the scroll viewport.
  const leading = (row: Run[]) => spacing[row[0]?.sample ?? ""] ?? 0;
  const halfScale = Platform.OS === "android" && Platform.Version >= 35 ? safeFontScale / 2 : 0;
  const leftEdge = rows.reduce((min, row) => Math.min(min, leading(row)), 0);
  const measure = (event: TextLayoutEvent) => {
    const measured = event.nativeEvent.lines;
    const reference = measured[0]?.width;
    if (!reference || measured.length !== samples.length) return;
    const cell = reference / (REPEATS + 2);
    // Android scales letterSpacing with the user's font scale. iOS uses points.
    const scale = Platform.OS === "android" ? safeFontScale : 1;
    const next: Record<string, number> = {};
    for (const [i, glyph] of samples.entries()) {
      const line = measured[i];
      // Ignore stale measurements while a streamed reply changes shape.
      if (!line?.width || line.text.trimEnd() !== probe(glyph)) return;
      const columns = glyph === WIDE ? 2 : 1;
      const advance = (line.width - 2 * cell) / REPEATS;
      next[glyph] = (cell * columns - advance) / scale;
    }
    setSpacing((prev) => {
      const prevKeys = Object.keys(prev);
      const nextKeys = Object.keys(next);
      if (prevKeys.length === nextKeys.length && nextKeys.every((k) => prev[k] === next[k])) {
        return prev;
      }
      return next;
    });
  };

  return (
    <ScrollView horizontal style={{ flexGrow: 0 }}>
      <View>
        {samples.length > 1 && (
          <View
            pointerEvents="none"
            accessibilityElementsHidden
            importantForAccessibility="no-hide-descendants"
            style={{ position: "absolute", width: 0, height: 0, overflow: "hidden" }}
          >
            <Text onTextLayout={measure} style={probeStyle}>
              {samples.map(probe).join("\n")}
            </Text>
          </View>
        )}
        {rows.map((runs, index) => (
          <View key={index} style={{ flexDirection: "row", opacity: lineOpacity(index) }}>
            {numberStyle && <Text style={[numberStyle, { fontFamily: diagramFont }]}>{index + 1}</Text>}
            <Text selectable style={{ ...style, marginLeft: (leading(runs) - leftEdge) * halfScale }}>
              {runs.map(({ text, sample }, i) =>
                sample ? (
                  <Text key={i} style={{ letterSpacing: spacing[sample] }}>{text}</Text>
                ) : text,
              )}
            </Text>
          </View>
        ))}
      </View>
    </ScrollView>
  );
}
