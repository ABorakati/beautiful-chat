import React, { useMemo, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import type { TextStyle, ViewStyle } from "react-native";
import { Breathe } from "./breathe";
import { frosted } from "./frosted";
import { glowing } from "./glow";
import { Glyph } from "./glyph";
import { HourglassSandVisual, useElapsedLabel } from "./hourglass";
import { Rotate } from "./motion";
import { PulseDot } from "./pulse-dot";
import { selectableSurface, unselectable } from "./selection";
import { selectionCodeText, selectionSurface } from "./selection-actions";
import { shimmering } from "./shimmer";
import { SyntaxHighlightBlock, renderTerminalOutput } from "./syntax-highlight";
import { radius, withAlpha } from "./theme-tokens";
import type { ExtendedThemeTokens } from "./theme-tokens";
import { surfaceProps } from "./view-props";
import { detectEvalOutputFormat } from "../eval-details";
import type { WaitData, WaitJobEntry } from "../../shared/contracts";

interface WaitCalloutProps {
  data: WaitData;
  running: boolean;
  tokens: ExtendedThemeTokens;
  startedAt?: number;
}

function jobStatusTone(
  status: string | undefined,
  tokens: ExtendedThemeTokens,
): { fg: string; bg: string } {
  switch ((status ?? "").toLowerCase()) {
    case "running":
      return { fg: tokens.accent, bg: tokens.accentBg };
    case "completed":
      return { fg: tokens.success, bg: tokens.successBg };
    case "failed":
    case "errored":
      return { fg: tokens.danger, bg: tokens.dangerBg };
    case "cancelled":
      return { fg: tokens.warning, bg: tokens.warningBg };
    default:
      return { fg: tokens.foregroundMuted, bg: tokens.surface2 };
  }
}

/**
 * Active waits and bare interrupted waits carry no collapsible detail behind
 * them, so they render as one self-contained card instead of a box inside the
 * outer tool-callout shell.
 */
export function isStandaloneWait(data: WaitData, running: boolean, failed = false): boolean {
  if (running || data.outcome === "waiting") return true;
  return (
    !failed &&
    data.outcome === "interrupted" &&
    data.jobs.length === 0 &&
    !data.output &&
    !data.notice
  );
}

/**
 * Renders a self-contained single-card `wait` panel (no outer tool header or
 * nested inner box) for live waits and bare interrupted notices.
 */
export function WaitStandaloneCard({ data, running, tokens, startedAt }: WaitCalloutProps) {
  const liveElapsed = useElapsedLabel(running, startedAt);
  const styles = useWaitStyles(tokens);

  if (running || data.outcome === "waiting") {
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
        <View style={styles.singleWaitRow}>
          <HourglassSandVisual color={tokens.accent} size={24} active={running} />
          <View style={styles.waitingTextCol}>
            <Text selectable style={styles.waitingHeadline} numberOfLines={2}>
              {data.summary || "Waiting for background work"}
            </Text>
            <Text style={styles.waitingSubtext}>
              Pauses until a background job, service, or reply settles
            </Text>
          </View>
          <View style={styles.waitingRight}>
            {running ? (
              <View style={styles.waitingStatusRow}>
                <PulseDot color={tokens.accent} size={5} active={running} />
                <Text selectable style={styles.waitingStatusText}>
                  waiting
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

        {data.jobs.length > 0 ? (
          <View style={styles.singleCardJobs}>
            {data.jobs.map((job, idx) => (
              <WaitJobRow
                key={`${job.id ?? job.label}-${idx}`}
                job={job}
                tokens={tokens}
                styles={styles}
              />
            ))}
          </View>
        ) : null}
      </View>
    );
  }

  return (
    <View
      {...surfaceProps(frosted, glowing(tokens.isDark), selectionSurface)}
      style={styles.singleCardNeutral}
    >
      <View style={styles.singleCompactRow}>
        <View style={styles.singleCompactLeft}>
          <Glyph name="Hourglass" size={13} color={tokens.warning} />
          <Text selectable style={styles.toolPill} numberOfLines={1}>
            wait
          </Text>
          <Text selectable style={styles.compactLabel} numberOfLines={1} ellipsizeMode="tail">
            {data.summary}
          </Text>
        </View>
        <View style={styles.waitingRight}>
          {data.elapsed ? (
            <Text selectable style={styles.figure}>
              {data.elapsed}
            </Text>
          ) : null}
          <Text selectable style={styles.interruptedLabel}>
            interrupted
          </Text>
        </View>
      </View>
    </View>
  );
}

/**
 * Renders the collapsible body of a completed or settled omp `wait` panel.
 */
export function WaitCallout({ data, running, tokens, startedAt }: WaitCalloutProps) {
  const [noticeOpen, setNoticeOpen] = useState(false);
  const liveElapsed = useElapsedLabel(running, startedAt);
  const styles = useWaitStyles(tokens);

  const outputFormat = useMemo(
    () => (data.output ? detectEvalOutputFormat(data.output) : "terminal"),
    [data.output],
  );

  // 1. Live waiting fallback when WaitCallout is rendered directly.
  if (running || data.outcome === "waiting") {
    return (
      <View {...selectionSurface} style={styles.container}>
        <View {...(running ? shimmering : {})} style={styles.waitingStrip}>
          <HourglassSandVisual color={tokens.accent} size={24} active={running} />
          <View style={styles.waitingTextCol}>
            <Text selectable style={styles.waitingHeadline} numberOfLines={2}>
              {data.summary || "Waiting for background work"}
            </Text>
            <Text style={styles.waitingSubtext}>
              Pauses until a background job, service, or reply settles
            </Text>
          </View>
          {liveElapsed ? (
            <View style={styles.elapsedPill}>
              <Text selectable style={styles.elapsedText}>
                {liveElapsed}
              </Text>
            </View>
          ) : null}
        </View>

        {data.jobs.length > 0 ? (
          <View style={styles.jobsList}>
            {data.jobs.map((job, idx) => (
              <WaitJobRow
                key={`${job.id ?? job.label}-${idx}`}
                job={job}
                tokens={tokens}
                styles={styles}
              />
            ))}
          </View>
        ) : null}
      </View>
    );
  }

  // 2. Interrupted wait: compact single-row callout.
  if (data.outcome === "interrupted") {
    return (
      <View {...selectionSurface} style={styles.container}>
        <View style={styles.compactRow}>
          <Glyph name="Hourglass" size={13} color={tokens.warning} />
          <Text selectable style={styles.compactLabel}>
            {data.summary}
          </Text>
          {data.elapsed ? (
            <Text selectable style={styles.figure}>
              {data.elapsed}
            </Text>
          ) : null}
        </View>
      </View>
    );
  }

  // 3. Still running / timeout / idle / settled job.
  const settled = data.settledJob;
  const settledTone = settled ? jobStatusTone(settled.status, tokens) : undefined;

  return (
    <View {...selectionSurface} style={styles.container}>
      {settled && settledTone ? (
        <View style={styles.settledBlock}>
          <View style={styles.rowHead}>
            {settled.kind ? (
              <Text selectable style={[styles.chip, styles.kindChip]}>
                {settled.kind}
              </Text>
            ) : null}
            {settled.status ? (
              <Text
                selectable
                style={[styles.chip, { color: settledTone.fg, backgroundColor: settledTone.bg }]}
              >
                {settled.status}
              </Text>
            ) : null}
            {settled.duration ?? data.elapsed ? (
              <Text selectable style={styles.figure}>
                {settled.duration ?? data.elapsed}
              </Text>
            ) : null}
          </View>
          {settled.label ? (
            <Text selectable style={styles.commandLabel} numberOfLines={3}>
              {settled.label}
            </Text>
          ) : null}
        </View>
      ) : null}

      {data.jobs.length > 0 ? (
        <View style={styles.jobsList}>
          <View style={styles.sectionHeader}>
            <Text style={styles.sectionLabel}>
              {data.jobsKind === "finished" ? "finished earlier" : "still running"}
            </Text>
            {data.window ? (
              <Text selectable style={styles.figure}>
                window {data.window}
              </Text>
            ) : null}
          </View>
          {data.jobs.map((job, idx) => (
            <WaitJobRow
              key={`${job.id ?? job.label}-${idx}`}
              job={job}
              tokens={tokens}
              styles={styles}
            />
          ))}
        </View>
      ) : null}

      {data.output ? (
        outputFormat === "json" || outputFormat === "diff" || outputFormat === "html" ? (
          <SyntaxHighlightBlock
            code={data.output}
            language={outputFormat}
            tokens={tokens}
            compact
            foldAfterLines={20}
          />
        ) : (
          <View style={styles.outputBox}>
            <Text selectable {...selectionCodeText} style={styles.outputText}>
              {renderTerminalOutput(data.output, tokens)}
            </Text>
          </View>
        )
      ) : null}

      {data.hint ? (
        <View style={styles.hintRow}>
          <Glyph
            name={data.outcome === "still_running" ? "Hourglass" : "Info"}
            size={12}
            color={data.outcome === "still_running" ? tokens.warning : tokens.foregroundSubtle}
          />
          <Text selectable style={styles.hintText}>
            {data.hint}
          </Text>
        </View>
      ) : null}

      {data.notice ? (
        <View style={styles.noticeBox}>
          <Pressable
            onPress={() => setNoticeOpen((prev) => !prev)}
            accessibilityRole="button"
            style={styles.noticeToggle}
          >
            <Rotate active={noticeOpen}>
              <Glyph name="ChevronDown" size={12} color={tokens.foregroundSubtle} />
            </Rotate>
            <Text style={styles.noticeLabel}>system notice</Text>
          </Pressable>
          {noticeOpen ? (
            <Text selectable style={styles.noticeBody}>
              {data.notice}
            </Text>
          ) : null}
        </View>
      ) : null}
    </View>
  );
}

function WaitJobRow({
  job,
  tokens,
  styles,
}: {
  job: WaitJobEntry;
  tokens: ExtendedThemeTokens;
  styles: WaitStyles;
}) {
  const isRunning = (job.status ?? "").toLowerCase() === "running";
  const tone = jobStatusTone(job.status, tokens);

  return (
    <View {...(isRunning ? shimmering : {})} style={styles.jobRow}>
      <View style={styles.rowHead}>
        {isRunning ? (
          <Breathe active depth={1.08} durationMs={2600}>
            <View style={[styles.jobRail, { backgroundColor: tokens.accent }]} />
          </Breathe>
        ) : null}
        {job.id ? (
          <Text selectable style={styles.jobId}>
            {job.id}
          </Text>
        ) : null}
        {job.kind ? (
          <Text selectable style={[styles.chip, styles.kindChip]}>
            {job.kind}
          </Text>
        ) : null}
        {job.status ? (
          <Text selectable style={[styles.chip, { color: tone.fg, backgroundColor: tone.bg }]}>
            {job.status}
          </Text>
        ) : null}
        {job.age ? (
          <Text selectable style={styles.figure}>
            {job.age}
          </Text>
        ) : null}
        {job.duration ? (
          <Text selectable style={styles.figure}>
            {job.duration}
          </Text>
        ) : null}
      </View>
      {job.label ? (
        <Text selectable style={styles.jobLabel} numberOfLines={2}>
          {job.label}
        </Text>
      ) : null}
    </View>
  );
}

interface WaitStyles {
  container: ViewStyle;
  singleCard: ViewStyle;
  singleCardNeutral: ViewStyle;
  singleWaitRow: ViewStyle;
  singleCardJobs: ViewStyle;
  singleCompactRow: ViewStyle;
  singleCompactLeft: ViewStyle;
  toolPill: TextStyle;
  waitingStrip: ViewStyle;
  waitingTextCol: ViewStyle;
  waitingHeadline: TextStyle;
  waitingSubtext: TextStyle;
  waitingRight: ViewStyle;
  waitingStatusRow: ViewStyle;
  waitingStatusText: TextStyle;
  interruptedLabel: TextStyle;
  elapsedPill: ViewStyle;
  elapsedText: TextStyle;
  compactRow: ViewStyle;
  compactLabel: TextStyle;
  settledBlock: ViewStyle;
  rowHead: ViewStyle;
  commandLabel: TextStyle;
  jobsList: ViewStyle;
  sectionHeader: ViewStyle;
  sectionLabel: TextStyle;
  jobRow: ViewStyle;
  jobRail: ViewStyle;
  jobId: TextStyle;
  jobLabel: TextStyle;
  chip: TextStyle;
  kindChip: TextStyle;
  figure: TextStyle;
  outputBox: ViewStyle;
  outputText: TextStyle;
  hintRow: ViewStyle;
  hintText: TextStyle;
  noticeBox: ViewStyle;
  noticeToggle: ViewStyle;
  noticeLabel: TextStyle;
  noticeBody: TextStyle;
}

function useWaitStyles(tokens: ExtendedThemeTokens): WaitStyles {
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
        singleCardNeutral: {
          marginVertical: 4,
          borderRadius: radius.card,
          backgroundColor: tokens.surfaceGlass,
          borderWidth: 1,
          borderColor: tokens.borderSubtle,
          ...tokens.boxShadow,
          overflow: "hidden",
          ...selectableSurface,
        },
        singleWaitRow: {
          flexDirection: "row",
          alignItems: "center",
          gap: 12,
          paddingHorizontal: 14,
          paddingVertical: 11,
          backgroundColor: withAlpha(tokens.accent, tokens.isDark ? 0.055 : 0.04),
        },
        singleCardJobs: {
          paddingHorizontal: 12,
          paddingVertical: 10,
          gap: 6,
          backgroundColor: tokens.surface0,
          borderTopWidth: 1,
          borderTopColor: tokens.borderSubtle,
        },
        singleCompactRow: {
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 8,
          paddingHorizontal: 12,
          paddingVertical: 8,
          backgroundColor: tokens.surface1,
        },
        singleCompactLeft: {
          flexDirection: "row",
          alignItems: "center",
          gap: 8,
          flex: 1,
          minWidth: 0,
        },
        toolPill: {
          fontSize: tokens.fs(11),
          fontFamily: tokens.fontUi,
          fontWeight: "600",
          color: tokens.foregroundSubtle,
          textTransform: "lowercase",
          flexShrink: 0,
        },
        waitingStrip: {
          flexDirection: "row",
          alignItems: "center",
          gap: 12,
          paddingHorizontal: 2,
          paddingVertical: 2,
        },
        waitingTextCol: {
          flex: 1,
          minWidth: 0,
          gap: 2,
        },
        waitingHeadline: {
          fontFamily: tokens.fontUi,
          fontSize: tokens.fs(12.5),
          fontWeight: "600",
          color: tokens.foreground,
        },
        waitingSubtext: {
          fontFamily: tokens.fontUi,
          fontSize: tokens.fs(11),
          color: tokens.foregroundSubtle,
          ...unselectable,
        },
        waitingRight: {
          flexDirection: "row",
          alignItems: "center",
          gap: 8,
          flexShrink: 0,
        },
        waitingStatusRow: {
          flexDirection: "row",
          alignItems: "center",
          gap: 4,
        },
        waitingStatusText: {
          fontFamily: tokens.fontUi,
          fontSize: tokens.fs(11),
          fontWeight: "500",
          color: tokens.accent,
        },
        interruptedLabel: {
          fontFamily: tokens.fontUi,
          fontSize: tokens.fs(11),
          fontWeight: "500",
          color: tokens.warning,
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
        compactRow: {
          flexDirection: "row",
          alignItems: "center",
          gap: 8,
          paddingHorizontal: 10,
          paddingVertical: 7,
          borderRadius: radius.block,
          backgroundColor: tokens.surface1,
        },
        compactLabel: {
          fontFamily: tokens.fontUi,
          fontSize: tokens.fs(12),
          color: tokens.foregroundMuted,
          flex: 1,
          minWidth: 0,
        },
        settledBlock: {
          padding: 10,
          borderRadius: radius.block,
          backgroundColor: tokens.surface1,
          borderWidth: 1,
          borderColor: tokens.borderSubtle,
          gap: 5,
        },
        rowHead: {
          flexDirection: "row",
          alignItems: "center",
          flexWrap: "wrap",
          gap: 6,
        },
        commandLabel: {
          fontFamily: tokens.fontMono,
          fontSize: tokens.fs(11),
          lineHeight: tokens.fs(16) * tokens.leading,
          color: tokens.foregroundMuted,
        },
        jobsList: {
          gap: 6,
        },
        sectionHeader: {
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 8,
        },
        sectionLabel: {
          fontFamily: tokens.fontUi,
          fontSize: tokens.fs(10),
          fontWeight: "700",
          letterSpacing: 0.4,
          textTransform: "uppercase",
          color: tokens.foregroundSubtle,
          ...unselectable,
        },
        jobRow: {
          paddingHorizontal: 10,
          paddingVertical: 8,
          borderRadius: radius.block,
          backgroundColor: tokens.surface1,
          borderWidth: 1,
          borderColor: tokens.borderSubtle,
          gap: 4,
        },
        jobRail: {
          width: 3,
          height: 12,
          borderRadius: 2,
        },
        jobId: {
          fontFamily: tokens.fontMono,
          fontSize: tokens.fs(11.5),
          fontWeight: "600",
          color: tokens.foreground,
        },
        jobLabel: {
          fontFamily: tokens.fontMono,
          fontSize: tokens.fs(11),
          lineHeight: tokens.fs(15.5) * tokens.leading,
          color: tokens.foregroundSubtle,
        },
        chip: {
          fontFamily: tokens.fontUi,
          fontSize: tokens.fs(10),
          fontWeight: "700",
          textTransform: "lowercase",
          paddingHorizontal: 6,
          paddingVertical: 1,
          borderRadius: radius.chip,
        },
        kindChip: {
          color: tokens.foregroundSubtle,
          backgroundColor: tokens.surface2,
        },
        figure: {
          fontFamily: tokens.fontMono,
          fontSize: tokens.fs(10.5),
          color: tokens.foregroundSubtle,
        },
        outputBox: {
          padding: 10,
          borderRadius: radius.block,
          backgroundColor: tokens.surfaceCode,
          borderWidth: 1,
          borderColor: tokens.borderSubtle,
        },
        outputText: {
          fontFamily: tokens.fontMono,
          fontSize: tokens.codeFontSize,
          lineHeight: tokens.codeLineHeight,
          color: tokens.foregroundMuted,
        },
        hintRow: {
          flexDirection: "row",
          alignItems: "center",
          gap: 6,
          paddingHorizontal: 2,
        },
        hintText: {
          fontFamily: tokens.fontUi,
          fontSize: tokens.fs(11.5),
          lineHeight: tokens.fs(16) * tokens.leading,
          color: tokens.foregroundSubtle,
          flex: 1,
        },
        noticeBox: {
          padding: 8,
          borderRadius: radius.block,
          backgroundColor: tokens.surface1,
          gap: 6,
        },
        noticeToggle: {
          flexDirection: "row",
          alignItems: "center",
          gap: 6,
        },
        noticeLabel: {
          fontFamily: tokens.fontUi,
          fontSize: tokens.fs(10.5),
          fontWeight: "600",
          color: tokens.foregroundSubtle,
          ...unselectable,
        },
        noticeBody: {
          fontFamily: tokens.fontUi,
          fontSize: tokens.fs(11.5),
          lineHeight: tokens.fs(16) * tokens.leading,
          color: tokens.foregroundMuted,
        },
      }),
    [tokens],
  );
}
