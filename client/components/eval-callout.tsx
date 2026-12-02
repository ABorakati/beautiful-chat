import React, { useMemo, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import type { TextStyle, ViewStyle } from "react-native";
import { useRevealedText } from "@getpaseo/plugin/client/react-native";
import { Breathe } from "./breathe";
import { CopyFallbackDialog, copyTouchTarget, useCopyText } from "./copy-feedback";
import { frosted } from "./frosted";
import { glowing } from "./glow";
import { Glyph } from "./glyph";
import { useElapsedLabel } from "./hourglass";
import { Pop, Rotate } from "./motion";
import { PulseDot } from "./pulse-dot";
import { selectableSurface, unselectable } from "./selection";
import { selectionCodeText, selectionSurface } from "./selection-actions";
import { shimmering } from "./shimmer";
import { SyntaxHighlightBlock, renderTerminalOutput } from "./syntax-highlight";
import { radius, withAlpha } from "./theme-tokens";
import type { ExtendedThemeTokens } from "./theme-tokens";
import { surfaceProps } from "./view-props";
import { detectEvalOutputFormat, kernelBadgeLabel } from "../eval-details";
import type { EvalData, EvalStep } from "../../shared/contracts";

interface EvalCalloutProps {
  data: EvalData;
  running: boolean;
  tokens: ExtendedThemeTokens;
  startedAt?: number;
}

const OUTPUT_FOLD_THRESHOLD = 28;
const OUTPUT_FOLD_PREVIEW = 18;

const HIGHLIGHTABLE_FORMATS: Record<string, true> = {
  json: true,
  diff: true,
  python: true,
  typescript: true,
  rust: true,
  html: true,
  yaml: true,
};

function countLines(text: string | undefined): number {
  const trimmed = text?.trimEnd();
  return trimmed ? trimmed.split("\n").length : 0;
}

function plural(count: number, noun: string): string {
  return `${count} ${noun}${count === 1 ? "" : "s"}`;
}

/**
 * A running eval call with no code or output yet has nothing to fold behind a
 * header, so it renders as one self-contained card instead of a nested box.
 */
export function isStandaloneEval(data: EvalData, running: boolean): boolean {
  return running && data.steps.length === 0 && !data.error;
}

export function EvalStandaloneCard({ data, running, tokens, startedAt }: EvalCalloutProps) {
  const styles = useEvalStyles(tokens);
  const liveElapsed = useElapsedLabel(running, startedAt);
  const kernelLabel = kernelBadgeLabel(data.kernel);

  return (
    <View
      {...surfaceProps(
        frosted,
        glowing(tokens.isDark),
        selectionSurface,
        ...(running ? [shimmering] : []),
      )}
      style={styles.singleCard}
    >
      <View style={styles.singleRunningRow}>
        <View style={styles.runningHalo}>
          <Breathe active={running} depth={1.12} durationMs={1600}>
            <Glyph name="Play" size={13} color={tokens.accent} />
          </Breathe>
        </View>
        <View style={styles.runningTextCol}>
          <Text selectable style={styles.runningTitle}>
            {kernelLabel ? `Evaluating ${kernelLabel} cell…` : "Evaluating cell…"}
          </Text>
          <Text style={styles.runningSub}>Waiting for kernel output</Text>
        </View>
        <View style={styles.runningRight}>
          {running ? (
            <View style={styles.runningStatusRow}>
              <PulseDot color={tokens.accent} size={5} active={running} />
              <Text selectable style={styles.runningStatusText}>
                running
              </Text>
            </View>
          ) : null}
          {liveElapsed ? (
            <View style={styles.elapsedPill}>
              <Text selectable style={styles.elapsedText}>
                {liveElapsed}
              </Text>
            </View>
          ) : null}
        </View>
      </View>
    </View>
  );
}

/**
 * Enhanced `eval` / `rust` kernel panel.
 *
 * Supports syntax-highlighted source cells, format-aware highlighted outputs
 * (JSON, diff, HTML, tracebacks, and token-coloured terminal stdout), live
 * streaming reveal + elapsed clock, logs, and collapsible multi-step outputs.
 */
export function EvalCallout({ data, running, tokens, startedAt }: EvalCalloutProps) {
  const styles = useEvalStyles(tokens);
  const liveElapsed = useElapsedLabel(running, startedAt);
  const kernelLabel = kernelBadgeLabel(data.kernel);
  const steps = data.steps;
  const multiStep = steps.length > 1;
  const [collapsedMap, setCollapsedMap] = useState<Record<number, boolean>>({});

  const toggleStep = (index: number) => {
    setCollapsedMap((prev) => ({ ...prev, [index]: !prev[index] }));
  };

  const anyCollapsed = multiStep && steps.some((_, idx) => Boolean(collapsedMap[idx]));
  const toggleAllSteps = () => {
    if (anyCollapsed) {
      setCollapsedMap({});
      return;
    }
    const next: Record<number, boolean> = {};
    steps.forEach((_, idx) => {
      next[idx] = true;
    });
    setCollapsedMap(next);
  };

  const showMetaBar = Boolean(kernelLabel || data.reset || multiStep || running);

  // Running with no code/output yet: show a live kernel activity strip.
  if (running && steps.length === 0 && !data.error) {
    return (
      <View {...selectionSurface} style={styles.container}>
        <View {...shimmering} style={styles.runningStrip}>
          <Breathe active depth={1.12} durationMs={1600}>
            <Glyph name="Play" size={13} color={tokens.accent} />
          </Breathe>
          <View style={styles.runningTextCol}>
            <Text selectable style={styles.runningTitle}>
              {kernelLabel ? `Evaluating ${kernelLabel} cell…` : "Evaluating cell…"}
            </Text>
            <Text style={styles.runningSub}>Waiting for kernel output</Text>
          </View>
          {liveElapsed ? (
            <View style={styles.elapsedPill}>
              <Text selectable style={styles.elapsedText}>
                {liveElapsed}
              </Text>
            </View>
          ) : null}
        </View>
      </View>
    );
  }

  return (
    <View {...selectionSurface} style={styles.container}>
      {showMetaBar ? (
        <View style={styles.metaBar}>
          <View style={styles.metaLeft}>
            {kernelLabel ? (
              <Text selectable style={[styles.chip, styles.kernelChip]}>
                {kernelLabel}
              </Text>
            ) : null}
            {data.reset ? (
              <Text selectable style={[styles.chip, styles.resetChip]}>
                reset
              </Text>
            ) : null}
            {multiStep ? (
              <Text selectable style={[styles.chip, styles.neutralChip]}>
                {plural(steps.length, "step")}
              </Text>
            ) : null}
          </View>

          <View style={styles.metaRight}>
            {running ? (
              <View style={styles.streamBadge}>
                <PulseDot color={tokens.accent} size={5} />
                <Text style={styles.streamLabel}>
                  streaming{liveElapsed ? ` · ${liveElapsed}` : ""}
                </Text>
              </View>
            ) : null}
            {multiStep && steps.length >= 3 ? (
              <Pressable
                onPress={toggleAllSteps}
                accessibilityRole="button"
                style={styles.toggleAllBtn}
              >
                <Text style={styles.toggleAllText}>
                  {anyCollapsed ? "expand all" : "collapse all"}
                </Text>
              </Pressable>
            ) : null}
          </View>
        </View>
      ) : null}

      {steps.map((step, idx) => {
        const isLast = idx === steps.length - 1;
        const stepStreaming = running && isLast;
        const collapsed = multiStep && Boolean(collapsedMap[idx]);
        return (
          <EvalStepCard
            key={`step-${idx}-${step.title ?? ""}`}
            step={step}
            index={idx}
            multiStep={multiStep}
            streaming={stepStreaming}
            collapsed={collapsed}
            onToggle={() => toggleStep(idx)}
            fallbackKernel={data.kernel}
            tokens={tokens}
            styles={styles}
          />
        );
      })}

      {data.error && !steps.some((s) => s.error === data.error) ? (
        <EvalErrorBox error={data.error} tokens={tokens} styles={styles} />
      ) : null}

      {!running && steps.length === 0 && !data.error ? (
        <View style={styles.emptyBox}>
          <Text selectable style={styles.emptyText}>
            Cell completed with no output.
          </Text>
        </View>
      ) : null}
    </View>
  );
}

interface EvalStepCardProps {
  step: EvalStep;
  index: number;
  multiStep: boolean;
  streaming: boolean;
  collapsed: boolean;
  onToggle: () => void;
  fallbackKernel?: string;
  tokens: ExtendedThemeTokens;
  styles: EvalStyles;
}

function EvalStepCard({
  step,
  index,
  multiStep,
  streaming,
  collapsed,
  onToggle,
  fallbackKernel,
  tokens,
  styles,
}: EvalStepCardProps) {
  const revealedOutput = useRevealedText(
    step.output ?? "",
    streaming ? "streaming" : "complete",
  );
  const displayOutput = streaming ? revealedOutput : (step.output ?? "");
  const outLines = countLines(displayOutput);
  const format = step.outputFormat ?? (displayOutput ? detectEvalOutputFormat(displayOutput) : "terminal");
  const isStepRunning = streaming || step.status === "running";
  const isStepFailed = step.status === "failed" || Boolean(step.error);

  const stepHeader = multiStep || Boolean(step.title && !step.code);

  return (
    <View style={[styles.stepCard, multiStep && styles.stepCardBordered]}>
      {stepHeader ? (
        <Pressable
          onPress={multiStep ? onToggle : undefined}
          disabled={!multiStep}
          accessibilityRole={multiStep ? "button" : undefined}
          {...(isStepRunning ? shimmering : {})}
          style={[styles.stepHeader, !collapsed && styles.stepHeaderOpen]}
        >
          <View style={styles.stepHeaderLeft}>
            {isStepRunning ? (
              <Breathe active depth={1.08} durationMs={2200}>
                <View style={[styles.stepRail, { backgroundColor: tokens.accent }]} />
              </Breathe>
            ) : null}
            {multiStep ? (
              <View
                style={[
                  styles.stepIndexPill,
                  isStepFailed
                    ? { backgroundColor: tokens.dangerBg }
                    : isStepRunning
                      ? { backgroundColor: tokens.accentBg }
                      : { backgroundColor: tokens.surface2 },
                ]}
              >
                <Text
                  style={[
                    styles.stepIndexText,
                    isStepFailed
                      ? { color: tokens.danger }
                      : isStepRunning
                        ? { color: tokens.accent }
                        : { color: tokens.foregroundSubtle },
                  ]}
                >
                  {index + 1}
                </Text>
              </View>
            ) : null}
            <Text selectable style={styles.stepTitle} numberOfLines={1}>
              {step.title ?? (step.code ? "Code" : "Output")}
            </Text>
          </View>

          <View style={styles.stepHeaderRight}>
            {format !== "terminal" && displayOutput ? (
              <Text style={[styles.chip, styles.formatChip]}>{format}</Text>
            ) : null}
            {outLines > 0 ? (
              <Text style={styles.figure}>{plural(outLines, "line")}</Text>
            ) : null}
            {step.duration ? <Text style={styles.figure}>{step.duration}</Text> : null}
            {isStepRunning ? (
              <PulseDot color={tokens.accent} size={5} />
            ) : isStepFailed ? (
              <Glyph name="X" size={11} color={tokens.danger} />
            ) : multiStep ? (
              <Glyph name="Check" size={11} color={tokens.success} />
            ) : null}
            {multiStep ? (
              <Rotate active={!collapsed}>
                <Glyph name="ChevronDown" size={13} color={tokens.foregroundMuted} />
              </Rotate>
            ) : null}
          </View>
        </Pressable>
      ) : null}

      {!collapsed ? (
        <View style={multiStep ? styles.stepBody : styles.flatBody}>
          {step.code ? (
            <SyntaxHighlightBlock
              code={step.code}
              language={step.language ?? fallbackKernel ?? "typescript"}
              filename={step.title || "cell"}
              tokens={tokens}
              showLineNumbers
              compact
            />
          ) : null}

          {step.logs && step.logs.length > 0 ? (
            <View style={styles.logsBox}>
              <Text style={styles.logsLabel}>log</Text>
              {step.logs.map((line, lIdx) => (
                <Text key={lIdx} selectable style={styles.logLine}>
                  {line}
                </Text>
              ))}
            </View>
          ) : null}

          {displayOutput ? (
            <EvalOutputBlock
              output={displayOutput}
              format={format}
              streaming={streaming}
              tokens={tokens}
              styles={styles}
            />
          ) : null}

          {step.error ? (
            <EvalErrorBox error={step.error} tokens={tokens} styles={styles} />
          ) : null}
        </View>
      ) : null}
    </View>
  );
}

function EvalOutputBlock({
  output,
  format,
  streaming,
  tokens,
  styles,
}: {
  output: string;
  format: string;
  streaming: boolean;
  tokens: ExtendedThemeTokens;
  styles: EvalStyles;
}) {
  const [expanded, setExpanded] = useState(false);
  const { copied, handleCopy, fallbackText, setFallbackText } = useCopyText(output);

  if (format === "traceback") {
    return <EvalErrorBox error={output} tokens={tokens} styles={styles} />;
  }

  if (HIGHLIGHTABLE_FORMATS[format]) {
    return (
      <SyntaxHighlightBlock
        code={output}
        language={format}
        filename={streaming ? `${format} · streaming` : format}
        tokens={tokens}
        compact
        foldAfterLines={streaming ? 0 : OUTPUT_FOLD_THRESHOLD}
      />
    );
  }

  const lines = output.split("\n");
  const shouldFold = !streaming && !expanded && lines.length > OUTPUT_FOLD_THRESHOLD;
  const shownText = shouldFold ? lines.slice(0, OUTPUT_FOLD_PREVIEW).join("\n") : output;
  const hiddenCount = lines.length - OUTPUT_FOLD_PREVIEW;

  return (
    <View style={styles.outputSurface}>
      <View style={styles.outputHeader}>
        <View style={styles.outputHeaderLeft}>
          {streaming ? <PulseDot color={tokens.accent} size={5} /> : null}
          <Text style={styles.outputLabel}>{streaming ? "streaming" : "stdout"}</Text>
          <Text style={styles.figure}>{plural(lines.length, "line")}</Text>
        </View>
        <Pressable
          onPress={handleCopy}
          accessibilityRole="button"
          accessibilityLabel="Copy output"
          style={[styles.copyBtn, copyTouchTarget]}
        >
          <Pop trigger={copied}>
            <Glyph
              name={copied ? "Check" : "Copy"}
              size={11}
              color={copied ? tokens.success : tokens.foregroundSubtle}
            />
          </Pop>
          <Text style={[styles.copyLabel, copied && { color: tokens.success }]}>
            {copied ? "copied" : "copy"}
          </Text>
        </Pressable>
      </View>

      <View style={styles.outputBody}>
        <Text selectable {...selectionCodeText} style={styles.outputText}>
          {renderTerminalOutput(shownText, tokens)}
        </Text>
      </View>

      {shouldFold ? (
        <Pressable
          onPress={() => setExpanded(true)}
          accessibilityRole="button"
          style={styles.foldBar}
        >
          <Text style={styles.foldText}>
            Show {plural(hiddenCount, "more line")} ({lines.length} total)
          </Text>
        </Pressable>
      ) : !streaming && expanded && lines.length > OUTPUT_FOLD_THRESHOLD ? (
        <Pressable
          onPress={() => setExpanded(false)}
          accessibilityRole="button"
          style={styles.foldBar}
        >
          <Text style={styles.foldText}>Collapse output</Text>
        </Pressable>
      ) : null}

      <CopyFallbackDialog
        text={fallbackText}
        onClose={() => setFallbackText(null)}
        tokens={tokens}
      />
    </View>
  );
}

const PY_FRAME_RE = /^(\s*File\s+)("[^"]+")(,\s*line\s+)(\d+)(.*)$/;
const JS_FRAME_RE = /^(\s*at\s+)(.*?)(\(?[^\s()]+:\d+:\d+\)?)\s*$/;
const EXCEPTION_LINE_RE =
  /^(?:[A-Z][A-Za-z0-9_.]*(?:Error|Exception|Warning|Panic|Fault)\b|error\[E\d{4}\]:|thread '.*' panicked at )/;

function EvalErrorBox({
  error,
  tokens,
  styles,
}: {
  error: string;
  tokens: ExtendedThemeTokens;
  styles: EvalStyles;
}) {
  const { copied, handleCopy, fallbackText, setFallbackText } = useCopyText(error);
  const lines = error.trimEnd().split("\n");

  return (
    <View style={styles.errorBox}>
      <View style={styles.errorHeader}>
        <View style={styles.outputHeaderLeft}>
          <Glyph name="AlertTriangle" size={12} color={tokens.danger} />
          <Text style={styles.errorLabel}>error</Text>
        </View>
        <Pressable
          onPress={handleCopy}
          accessibilityRole="button"
          accessibilityLabel="Copy error"
          style={[styles.copyBtn, copyTouchTarget]}
        >
          <Pop trigger={copied}>
            <Glyph
              name={copied ? "Check" : "Copy"}
              size={11}
              color={copied ? tokens.success : tokens.danger}
            />
          </Pop>
          <Text style={[styles.copyLabel, { color: copied ? tokens.success : tokens.danger }]}>
            {copied ? "copied" : "copy"}
          </Text>
        </Pressable>
      </View>

      <View style={styles.errorBody}>
        {lines.map((line, idx) => {
          const pyFrame = PY_FRAME_RE.exec(line);
          if (pyFrame) {
            return (
              <Text key={idx} selectable {...selectionCodeText} style={styles.errorLine}>
                {pyFrame[1]}
                <Text style={{ color: tokens.accent }}>{pyFrame[2]}</Text>
                {pyFrame[3]}
                <Text style={{ color: tokens.syntax.number }}>{pyFrame[4]}</Text>
                {pyFrame[5]}
              </Text>
            );
          }
          const jsFrame = JS_FRAME_RE.exec(line);
          if (jsFrame) {
            return (
              <Text key={idx} selectable {...selectionCodeText} style={styles.errorLine}>
                {jsFrame[1]}
                <Text style={{ color: tokens.foreground }}>{jsFrame[2]}</Text>
                <Text style={{ color: tokens.accent }}>{jsFrame[3]}</Text>
              </Text>
            );
          }
          const isException =
            EXCEPTION_LINE_RE.test(line.trim()) ||
            (idx === lines.length - 1 && lines.length > 1 && !line.startsWith(" "));
          return (
            <Text
              key={idx}
              selectable
              {...selectionCodeText}
              style={[styles.errorLine, isException && styles.errorExceptionLine]}
            >
              {line}
            </Text>
          );
        })}
      </View>

      <CopyFallbackDialog
        text={fallbackText}
        onClose={() => setFallbackText(null)}
        tokens={tokens}
      />
    </View>
  );
}

interface EvalStyles {
  container: ViewStyle;
  singleCard: ViewStyle;
  singleRunningRow: ViewStyle;
  runningHalo: ViewStyle;
  runningRight: ViewStyle;
  runningStatusRow: ViewStyle;
  runningStatusText: TextStyle;
  runningStrip: ViewStyle;
  runningTextCol: ViewStyle;
  runningTitle: TextStyle;
  runningSub: TextStyle;
  elapsedPill: ViewStyle;
  elapsedText: TextStyle;
  metaBar: ViewStyle;
  metaLeft: ViewStyle;
  metaRight: ViewStyle;
  chip: TextStyle;
  kernelChip: TextStyle;
  resetChip: TextStyle;
  neutralChip: TextStyle;
  formatChip: TextStyle;
  streamBadge: ViewStyle;
  streamLabel: TextStyle;
  toggleAllBtn: ViewStyle;
  toggleAllText: TextStyle;
  stepCard: ViewStyle;
  stepCardBordered: ViewStyle;
  stepHeader: ViewStyle;
  stepHeaderOpen: ViewStyle;
  stepHeaderLeft: ViewStyle;
  stepHeaderRight: ViewStyle;
  stepRail: ViewStyle;
  stepIndexPill: ViewStyle;
  stepIndexText: TextStyle;
  stepTitle: TextStyle;
  stepBody: ViewStyle;
  flatBody: ViewStyle;
  logsBox: ViewStyle;
  logsLabel: TextStyle;
  logLine: TextStyle;
  outputSurface: ViewStyle;
  outputHeader: ViewStyle;
  outputHeaderLeft: ViewStyle;
  outputLabel: TextStyle;
  outputBody: ViewStyle;
  outputText: TextStyle;
  copyBtn: ViewStyle;
  copyLabel: TextStyle;
  foldBar: ViewStyle;
  foldText: TextStyle;
  figure: TextStyle;
  errorBox: ViewStyle;
  errorHeader: ViewStyle;
  errorLabel: TextStyle;
  errorBody: ViewStyle;
  errorLine: TextStyle;
  errorExceptionLine: TextStyle;
  emptyBox: ViewStyle;
  emptyText: TextStyle;
}

function useEvalStyles(tokens: ExtendedThemeTokens): EvalStyles {
  return useMemo(
    () =>
      StyleSheet.create({
        container: {
          gap: 8,
          ...selectableSurface,
        },
        singleCard: {
          marginVertical: 4,
          borderRadius: radius.card,
          backgroundColor: tokens.surfaceGlass,
          borderWidth: 1,
          borderColor: withAlpha(tokens.accent, 0.28),
          ...tokens.boxShadow,
          overflow: "hidden",
          ...selectableSurface,
        },
        singleRunningRow: {
          flexDirection: "row",
          alignItems: "center",
          gap: 12,
          paddingHorizontal: 14,
          paddingVertical: 11,
          backgroundColor: withAlpha(tokens.accent, tokens.isDark ? 0.055 : 0.04),
        },
        runningHalo: {
          width: 34,
          height: 34,
          borderRadius: 17,
          alignItems: "center",
          justifyContent: "center",
          backgroundColor: withAlpha(tokens.accent, 0.12),
        },
        runningRight: {
          flexDirection: "row",
          alignItems: "center",
          gap: 8,
          flexShrink: 0,
        },
        runningStatusRow: {
          flexDirection: "row",
          alignItems: "center",
          gap: 4,
        },
        runningStatusText: {
          fontFamily: tokens.fontUi,
          fontSize: tokens.fs(11),
          fontWeight: "500",
          color: tokens.accent,
        },
        runningStrip: {
          flexDirection: "row",
          alignItems: "center",
          gap: 10,
          paddingHorizontal: 2,
          paddingVertical: 2,
        },
        runningTextCol: {
          flex: 1,
          minWidth: 0,
          gap: 2,
        },
        runningTitle: {
          fontFamily: tokens.fontUi,
          fontSize: tokens.fs(12.5),
          fontWeight: "600",
          color: tokens.foreground,
        },
        runningSub: {
          fontFamily: tokens.fontUi,
          fontSize: tokens.fs(11),
          color: tokens.foregroundSubtle,
          ...unselectable,
        },
        elapsedPill: {
          paddingHorizontal: 8,
          paddingVertical: 3,
          borderRadius: radius.chip,
          backgroundColor: tokens.accentBg,
          borderWidth: 1,
          borderColor: withAlpha(tokens.accent, 0.28),
        },
        elapsedText: {
          fontFamily: tokens.fontMono,
          fontSize: tokens.fs(11),
          fontWeight: "600",
          color: tokens.accent,
        },
        metaBar: {
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "space-between",
          flexWrap: "wrap",
          gap: 6,
        },
        metaLeft: {
          flexDirection: "row",
          alignItems: "center",
          gap: 6,
        },
        metaRight: {
          flexDirection: "row",
          alignItems: "center",
          gap: 8,
        },
        chip: {
          fontFamily: tokens.fontUi,
          fontSize: tokens.fs(10),
          fontWeight: "700",
          paddingHorizontal: 6,
          paddingVertical: 1,
          borderRadius: radius.chip,
        },
        kernelChip: {
          color: tokens.accent,
          backgroundColor: tokens.accentBg,
        },
        resetChip: {
          color: tokens.warning,
          backgroundColor: tokens.warningBg,
          textTransform: "lowercase",
        },
        neutralChip: {
          color: tokens.foregroundSubtle,
          backgroundColor: tokens.surface2,
          textTransform: "lowercase",
        },
        formatChip: {
          color: tokens.foregroundMuted,
          backgroundColor: tokens.surface2,
          textTransform: "lowercase",
        },
        streamBadge: {
          flexDirection: "row",
          alignItems: "center",
          gap: 5,
        },
        streamLabel: {
          fontFamily: tokens.fontMono,
          fontSize: tokens.fs(10.5),
          color: tokens.accent,
          fontWeight: "500",
          ...unselectable,
        },
        toggleAllBtn: {
          paddingHorizontal: 6,
          paddingVertical: 2,
          borderRadius: radius.chip,
        },
        toggleAllText: {
          fontFamily: tokens.fontUi,
          fontSize: tokens.fs(10.5),
          color: tokens.foregroundSubtle,
          ...unselectable,
        },
        stepCard: {
          overflow: "hidden",
        },
        stepCardBordered: {
          borderRadius: radius.block,
          backgroundColor: tokens.surface1,
          borderWidth: 1,
          borderColor: tokens.borderSubtle,
        },
        stepHeader: {
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 8,
          paddingHorizontal: 10,
          paddingVertical: 7,
        },
        stepHeaderOpen: {
          borderBottomWidth: 1,
          borderBottomColor: tokens.borderSubtle,
        },
        stepHeaderLeft: {
          flexDirection: "row",
          alignItems: "center",
          gap: 7,
          flex: 1,
          minWidth: 0,
        },
        stepHeaderRight: {
          flexDirection: "row",
          alignItems: "center",
          gap: 6,
        },
        stepRail: {
          width: 3,
          height: 12,
          borderRadius: 2,
        },
        stepIndexPill: {
          minWidth: 18,
          height: 18,
          paddingHorizontal: 4,
          borderRadius: radius.chip,
          alignItems: "center",
          justifyContent: "center",
        },
        stepIndexText: {
          fontFamily: tokens.fontMono,
          fontSize: tokens.fs(10),
          fontWeight: "700",
          ...unselectable,
        },
        stepTitle: {
          fontFamily: tokens.fontUi,
          fontSize: tokens.fs(12),
          fontWeight: "600",
          color: tokens.foreground,
          flexShrink: 1,
        },
        stepBody: {
          padding: 8,
          gap: 6,
        },
        flatBody: {
          gap: 6,
        },
        logsBox: {
          paddingHorizontal: 8,
          paddingVertical: 6,
          borderRadius: radius.block,
          backgroundColor: tokens.surface1,
          borderLeftWidth: 2,
          borderLeftColor: tokens.border,
          gap: 2,
        },
        logsLabel: {
          fontFamily: tokens.fontUi,
          fontSize: tokens.fs(9.5),
          fontWeight: "700",
          letterSpacing: 0.4,
          textTransform: "uppercase",
          color: tokens.foregroundSubtle,
          ...unselectable,
        },
        logLine: {
          fontFamily: tokens.fontMono,
          fontSize: tokens.fs(11),
          lineHeight: tokens.fs(15.5) * tokens.leading,
          color: tokens.foregroundSubtle,
        },
        outputSurface: {
          borderRadius: radius.block,
          backgroundColor: tokens.surfaceCode,
          borderWidth: 1,
          borderColor: tokens.borderSubtle,
          overflow: "hidden",
        },
        outputHeader: {
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "space-between",
          paddingHorizontal: 10,
          paddingVertical: 5,
          backgroundColor: tokens.surface1,
          borderBottomWidth: 1,
          borderBottomColor: tokens.borderSubtle,
        },
        outputHeaderLeft: {
          flexDirection: "row",
          alignItems: "center",
          gap: 6,
        },
        outputLabel: {
          fontFamily: tokens.fontUi,
          fontSize: tokens.fs(10),
          fontWeight: "600",
          color: tokens.foregroundSubtle,
          textTransform: "lowercase",
          ...unselectable,
        },
        outputBody: {
          paddingHorizontal: 10,
          paddingVertical: 8,
        },
        outputText: {
          fontFamily: tokens.fontMono,
          fontSize: tokens.codeFontSize,
          lineHeight: tokens.codeLineHeight,
          color: tokens.foregroundMuted,
        },
        copyBtn: {
          flexDirection: "row",
          alignItems: "center",
          gap: 4,
          paddingHorizontal: 5,
          paddingVertical: 2,
          borderRadius: radius.chip,
        },
        copyLabel: {
          fontFamily: tokens.fontUi,
          fontSize: tokens.fs(10),
          color: tokens.foregroundSubtle,
          ...unselectable,
        },
        foldBar: {
          paddingHorizontal: 10,
          paddingVertical: 6,
          backgroundColor: tokens.surface1,
          borderTopWidth: 1,
          borderTopColor: tokens.borderSubtle,
          alignItems: "center",
        },
        foldText: {
          fontFamily: tokens.fontUi,
          fontSize: tokens.fs(11),
          fontWeight: "500",
          color: tokens.accent,
          ...unselectable,
        },
        figure: {
          fontFamily: tokens.fontMono,
          fontSize: tokens.fs(10.5),
          color: tokens.foregroundSubtle,
          ...unselectable,
        },
        errorBox: {
          borderRadius: radius.block,
          backgroundColor: tokens.dangerBg,
          borderWidth: 1,
          borderColor: tokens.dangerBorder,
          overflow: "hidden",
        },
        errorHeader: {
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "space-between",
          paddingHorizontal: 10,
          paddingVertical: 5,
          borderBottomWidth: 1,
          borderBottomColor: tokens.dangerBorder,
        },
        errorLabel: {
          fontFamily: tokens.fontUi,
          fontSize: tokens.fs(10),
          fontWeight: "700",
          color: tokens.danger,
          textTransform: "lowercase",
          ...unselectable,
        },
        errorBody: {
          paddingHorizontal: 10,
          paddingVertical: 8,
          gap: 1,
        },
        errorLine: {
          fontFamily: tokens.fontMono,
          fontSize: tokens.codeFontSize,
          lineHeight: tokens.codeLineHeight,
          color: tokens.foregroundMuted,
        },
        errorExceptionLine: {
          color: tokens.danger,
          fontWeight: "600",
        },
        emptyBox: {
          padding: 10,
          borderRadius: radius.block,
          backgroundColor: tokens.surface1,
        },
        emptyText: {
          fontFamily: tokens.fontUi,
          fontSize: tokens.fs(11.5),
          fontStyle: "italic",
          color: tokens.foregroundSubtle,
        },
      }),
    [tokens],
  );
}
