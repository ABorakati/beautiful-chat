import React, { Component, useMemo, useState } from "react";
import { Animated, Image, View, Text, Pressable, StyleSheet } from "react-native";
import type { TextStyle, ViewStyle } from "react-native";
import { Markdown } from "@getpaseo/plugin/client/ui";
import { CopyFallbackDialog, copyTouchTarget, useCopyText } from "./copy-feedback";
import { frosted } from "./frosted";
import { glowing } from "./glow";
import { Glyph } from "./glyph";
import { MarkdownView } from "./markdown/markdown-view";
import { Pop, usePromptPopIn } from "./motion";
import { radius, withAlpha } from "./theme-tokens";
import type { ExtendedThemeTokens } from "./theme-tokens";
import { selectableSurface, unselectable } from "./selection";
import { selectionSurface } from "./selection-actions";
import { surfaceProps } from "./view-props";
import { markdownImage } from "../markdown-image-source";
import { promptImageSize } from "./prompt-images-live";

export type UserBubbleVariant = "panel" | "accent" | "glass" | "rail";

export const USER_BUBBLE_VARIANTS: readonly UserBubbleVariant[] = [
  "panel",
  "accent",
  "glass",
  "rail",
];

export interface TurnUsage {
  inputTokens?: number;
  cachedInputTokens?: number;
  outputTokens?: number;
  contextWindowUsedTokens?: number;
  contextWindowMaxTokens?: number;
}

interface UserMessageProps {
  text: string;
  timestamp?: Date;
  /** Pasted or attached images, as `data:`, `blob:`, `file:` or `http(s)` URIs. */
  images?: string[];
  tokens: ExtendedThemeTokens;
  /** Absent until the turn reports usage, and absent entirely for turns this
   * client did not observe live — usage is not persisted on timeline items. */
  usage?: TurnUsage | null;
  /** True while the turn is still running, so the figures are still climbing. */
  pending?: boolean;
  /** A prompt longer than about this many lines folds to a preview. Omitted or zero: never. */
  foldAfterLines?: number;
  /** Format the expanded prompt only. Copy and folding always use the source. */
  markdown?: boolean;
  /** Visual style of the user prompt surface. Defaults to `"glass"`. */
  variant?: UserBubbleVariant;
  /** Play the composer-launch spring pop-in animation on mount. */
  animateEntrance?: boolean;
}

/** A broken block must not take the attachments or Copy prompt down with it. */
class PromptMarkdown extends Component<{
  text: string;
  tokens: ExtendedThemeTokens;
  fallback: React.ReactNode;
}> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  render() {
    const { text, tokens, fallback } = this.props;
    if (this.state.failed) return fallback;
    return <MarkdownView text={text} tokens={tokens} variant="compact" prompt marks={false} />;
  }
}

const THUMBNAIL_MAX_WIDTH = 96;
const THUMBNAIL_MAX_HEIGHT = 56;

/**
 * A small preview; pressing it opens Paseo's image viewer. Paseo draws every
 * markdown image in a fixed-height box, so the frame takes the picture's own
 * proportions and clips the empty space around it. Android leaves that clipped
 * box blank, so native apps draw the picture here, under the markdown that
 * takes the press.
 */
function PromptThumbnail({ uri }: { uri: string }) {
  const image = <Markdown>{markdownImage(uri, "Attached image")}</Markdown>;
  const size = promptImageSize(uri);
  if (!size) return image;
  const scale = Math.min(THUMBNAIL_MAX_WIDTH / size.width, THUMBNAIL_MAX_HEIGHT / size.height, 1);
  return (
    <View
      style={{
        width: Math.round(size.width * scale),
        height: Math.round(size.height * scale),
        justifyContent: "center",
        overflow: "hidden",
        borderRadius: radius.chip,
      }}
    >
      {size.data ? (
        <Image source={{ uri: size.data }} style={StyleSheet.absoluteFill} resizeMode="contain" />
      ) : null}
      <View style={{ flexShrink: 0 }}>{image}</View>
    </View>
  );
}

/** How many lines a folded prompt keeps in view. */
const FOLD_PREVIEW_LINES = 8;
/**
 * A rough line width for the bubble. The clamp itself counts real wrapped
 * lines, so this only decides whether a prompt is long enough to fold.
 */
const CHARS_PER_LINE = 70;

function estimatedLines(text: string): number {
  return text
    .split("\n")
    .reduce((sum, line) => sum + Math.max(1, Math.ceil(line.length / CHARS_PER_LINE)), 0);
}

/**
 * Token counts run to six digits. One decimal is kept through the whole
 * thousands range: rounding 94,336 to `94k` hides the movement between turns,
 * which is the only reason to watch the number.
 */
function formatTokens(value: number): string {
  if (value < 1000) return String(value);
  // Rounding is done on integers: 97850 / 1000 is held as 97.8499…, so
  // `toFixed(1)` would report 97.8 for a value that is 97.9k.
  if (value < 1_000_000) return `${(Math.round(value / 100) / 10).toFixed(1)}k`;
  return `${(Math.round(value / 100_000) / 10).toFixed(1)}M`;
}

function formatClock(value: Date): string {
  const hh = String(value.getHours()).padStart(2, "0");
  const mm = String(value.getMinutes()).padStart(2, "0");
  const ss = String(value.getSeconds()).padStart(2, "0");
  return `${hh}:${mm}:${ss}`;
}

function hasAnyUsage(usage: TurnUsage | null | undefined): usage is TurnUsage {
  if (!usage) return false;
  return (
    typeof usage.inputTokens === "number" ||
    typeof usage.cachedInputTokens === "number" ||
    typeof usage.outputTokens === "number"
  );
}

/** One labelled figure. A missing count is omitted, never shown as zero. */
function UsageFigure({
  label,
  value,
  chip,
  styles,
}: {
  label: string;
  value?: number;
  chip?: boolean;
  styles: UserMessageStyles;
}) {
  if (typeof value !== "number") return null;
  return (
    <View style={chip ? styles.usageChip : styles.usagePair}>
      <Text selectable style={styles.usageKey}>
        {label}
      </Text>
      <Text selectable style={styles.usageValue}>
        {formatTokens(value)}
      </Text>
    </View>
  );
}

/**
 * The user's turn, styled to match the frosted glass, pointer glow, and token
 * hierarchy of the rest of the chat panels. Supports four switchable variants:
 * - `panel`: right-aligned frosted card with a subtle header bar and footer strip.
 * - `accent`: right-aligned accent-tinted frosted card with a soft edge highlight.
 * - `glass`: minimal floating frosted bubble with prompt text first and a quiet footer.
 * - `rail`: full-width editorial prompt panel with a left accent rail.
 */
export function UserMessage({
  text,
  timestamp,
  images,
  tokens,
  usage,
  pending = false,
  foldAfterLines = 0,
  markdown = false,
  variant = "glass",
  animateEntrance = false,
}: UserMessageProps) {
  const { copied, handleCopy, fallbackText, setFallbackText } = useCopyText(text);
  const [unfolded, setUnfolded] = useState(false);
  const foldable = foldAfterLines > 0 && estimatedLines(text) > foldAfterLines;
  const folded = foldable && !unfolded;
  const showUsage = hasAnyUsage(usage);
  const styles = useUserMessageStyles(tokens, variant);
  const popIn = usePromptPopIn(
    animateEntrance,
    variant === "rail" ? "bottom" : "bottom-right",
  );
  const Container = popIn ? Animated.View : View;
  const containerStyle = popIn ? [styles.container, popIn.style] : styles.container;
  const containerRef = popIn?.ref as React.Ref<View> | undefined;

  const copyControl = (
    <Pressable
      onPress={handleCopy}
      accessibilityRole="button"
      accessibilityLabel="Copy prompt"
      style={styles.copyButton}
    >
      <Pop trigger={copied}>
        <Glyph
          name={copied ? "Check" : "Copy"}
          size={11}
          color={copied ? tokens.accent : tokens.foregroundSubtle}
        />
      </Pop>
    </Pressable>
  );

  const plainText = text.length > 0 || !images?.length ? (
    <Text selectable style={styles.text} numberOfLines={folded ? FOLD_PREVIEW_LINES : undefined}>
      {text}
    </Text>
  ) : null;

  const promptContent = (
    <>
      {markdown && !folded && text.trim() ? (
        <PromptMarkdown key={text} text={text} tokens={tokens} fallback={plainText} />
      ) : plainText}
      {foldable ? (
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ expanded: !folded }}
          onPress={() => setUnfolded((value) => !value)}
          style={styles.foldButton}
        >
          <Text style={styles.foldText}>{folded ? "Show full prompt" : "Show less"}</Text>
          <Glyph
            name={folded ? "ChevronDown" : "ChevronUp"}
            size={13}
            color={tokens.foregroundMuted}
          />
        </Pressable>
      ) : null}
      {images?.length ? (
        <View style={styles.imageRow}>
          {images.map((uri) => (
            <PromptThumbnail key={uri} uri={uri} />
          ))}
        </View>
      ) : null}
    </>
  );

  const usageFigures = showUsage ? (
    <View style={styles.usageGroup}>
      <UsageFigure
        label="in"
        value={usage.inputTokens}
        chip={variant === "panel" || variant === "accent"}
        styles={styles}
      />
      <UsageFigure
        label="cached"
        value={usage.cachedInputTokens}
        chip={variant === "panel" || variant === "accent"}
        styles={styles}
      />
      <UsageFigure
        label="out"
        value={usage.outputTokens}
        chip={variant === "panel" || variant === "accent"}
        styles={styles}
      />
      {pending ? (
        <Text selectable style={styles.usageKey}>
          counting…
        </Text>
      ) : null}
    </View>
  ) : null;

  // Variant 1: "panel" — sibling to ToolCallout & SystemCard, with frosted header + body + usage footer.
  if (variant === "panel") {
    return (
      <Container
        ref={containerRef}
        {...surfaceProps(frosted, glowing(tokens.isDark), selectionSurface)}
        style={containerStyle}
      >
        <CopyFallbackDialog
          text={fallbackText}
          onClose={() => setFallbackText(null)}
          tokens={tokens}
        />
        <View style={styles.panelHeader}>
          <View style={styles.metaLeft}>
            <Glyph name="User" size={11} color={tokens.accent} />
            <Text selectable style={styles.pillLabel}>
              you
            </Text>
          </View>
          <View style={styles.metaRight}>
            {timestamp ? (
              <Text selectable style={styles.clock}>
                {formatClock(timestamp)}
              </Text>
            ) : null}
            {copyControl}
          </View>
        </View>
        <View style={styles.panelBody}>{promptContent}</View>
        {showUsage ? <View style={styles.panelFooter}>{usageFigures}</View> : null}
      </Container>
    );
  }

  // Variant 2: "accent" — single unified accent-tinted frosted card (matches active wait/eval cards).
  if (variant === "accent") {
    return (
      <Container
        ref={containerRef}
        {...surfaceProps(frosted, glowing(tokens.isDark), selectionSurface)}
        style={containerStyle}
      >
        <CopyFallbackDialog
          text={fallbackText}
          onClose={() => setFallbackText(null)}
          tokens={tokens}
        />
        <View style={styles.accentSurface}>
          <View style={styles.inlineHeader}>
            <View style={styles.metaLeft}>
              <View style={styles.accentDot} />
              <Text selectable style={styles.accentLabel}>
                you
              </Text>
              {timestamp ? (
                <Text selectable style={styles.clock}>
                  {formatClock(timestamp)}
                </Text>
              ) : null}
            </View>
            {copyControl}
          </View>
          {promptContent}
          {showUsage ? <View style={styles.accentUsageRow}>{usageFigures}</View> : null}
        </View>
      </Container>
    );
  }

  // Variant 3: "glass" — minimal text-first floating frosted bubble with quiet metadata footer.
  if (variant === "glass") {
    return (
      <Container
        ref={containerRef}
        {...surfaceProps(frosted, glowing(tokens.isDark), selectionSurface)}
        style={containerStyle}
      >
        <CopyFallbackDialog
          text={fallbackText}
          onClose={() => setFallbackText(null)}
          tokens={tokens}
        />
        <View style={styles.glassSurface}>
          {promptContent}
          <View style={styles.glassFooter}>
            <View style={styles.metaLeft}>
              {timestamp ? (
                <Text selectable style={styles.clock}>
                  {formatClock(timestamp)}
                </Text>
              ) : null}
              {showUsage ? (
                <>
                  {timestamp ? <Text style={styles.metaSep}>·</Text> : null}
                  {usageFigures}
                </>
              ) : null}
            </View>
            {copyControl}
          </View>
        </View>
      </Container>
    );
  }

  // Variant 4: "rail" — full-width editorial prompt panel with a left accent rail.
  return (
    <Container
      ref={containerRef}
      {...surfaceProps(frosted, glowing(tokens.isDark), selectionSurface)}
      style={containerStyle}
    >
      <CopyFallbackDialog
        text={fallbackText}
        onClose={() => setFallbackText(null)}
        tokens={tokens}
      />
      <View style={styles.railSurface}>
        <View style={styles.inlineHeader}>
          <View style={styles.metaLeft}>
            <Glyph name="User" size={11} color={tokens.accent} />
            <Text selectable style={styles.pillLabel}>
              you
            </Text>
            {timestamp ? (
              <Text selectable style={styles.clock}>
                {formatClock(timestamp)}
              </Text>
            ) : null}
          </View>
          <View style={styles.metaRight}>
            {usageFigures}
            {copyControl}
          </View>
        </View>
        {promptContent}
      </View>
    </Container>
  );
}

interface UserMessageStyles {
  container: ViewStyle;
  panelHeader: ViewStyle;
  panelBody: ViewStyle;
  panelFooter: ViewStyle;
  accentSurface: ViewStyle;
  accentDot: ViewStyle;
  accentUsageRow: ViewStyle;
  glassSurface: ViewStyle;
  glassFooter: ViewStyle;
  railSurface: ViewStyle;
  inlineHeader: ViewStyle;
  metaLeft: ViewStyle;
  metaRight: ViewStyle;
  pillLabel: TextStyle;
  accentLabel: TextStyle;
  clock: TextStyle;
  metaSep: TextStyle;
  copyButton: ViewStyle;
  text: TextStyle;
  foldButton: ViewStyle;
  foldText: TextStyle;
  imageRow: ViewStyle;
  usageGroup: ViewStyle;
  usageChip: ViewStyle;
  usagePair: ViewStyle;
  usageKey: TextStyle;
  usageValue: TextStyle;
}

function useUserMessageStyles(
  tokens: ExtendedThemeTokens,
  variant: UserBubbleVariant,
): UserMessageStyles {
  return useMemo(() => {
    const isRail = variant === "rail";
    const isAccent = variant === "accent";
    const isGlass = variant === "glass";

    return StyleSheet.create({
      container: {
        marginVertical: 4,
        alignSelf: isRail ? "stretch" : "flex-end",
        ...(isRail ? {} : { maxWidth: "85%" }),
        borderRadius: radius.card,
        backgroundColor: tokens.surfaceGlass,
        borderWidth: 1,
        borderColor: isAccent
          ? withAlpha(tokens.accent, tokens.isDark ? 0.28 : 0.22)
          : isGlass
            ? tokens.border
            : tokens.borderSubtle,
        ...(isRail
          ? {
              borderLeftWidth: 3,
              borderLeftColor: tokens.accent,
            }
          : {}),
        overflow: "hidden",
        ...tokens.boxShadow,
        ...selectableSurface,
      },
      panelHeader: {
        flexDirection: "row",
        alignItems: "center",
        justifyContent: "space-between",
        gap: 12,
        paddingHorizontal: 12,
        paddingVertical: 6,
        backgroundColor: tokens.surface1,
        borderBottomWidth: 1,
        borderBottomColor: tokens.borderSubtle,
      },
      panelBody: {
        paddingHorizontal: 13,
        paddingVertical: 10,
        gap: 4,
      },
      panelFooter: {
        flexDirection: "row",
        alignItems: "center",
        justifyContent: "flex-end",
        paddingHorizontal: 12,
        paddingVertical: 6,
        backgroundColor: tokens.surface1,
        borderTopWidth: 1,
        borderTopColor: tokens.borderSubtle,
      },
      accentSurface: {
        paddingHorizontal: 13,
        paddingVertical: 10,
        gap: 6,
        backgroundColor: withAlpha(tokens.accent, tokens.isDark ? 0.065 : 0.05),
      },
      accentDot: {
        width: 6,
        height: 6,
        borderRadius: 3,
        backgroundColor: tokens.accent,
      },
      accentUsageRow: {
        flexDirection: "row",
        alignItems: "center",
        justifyContent: "flex-end",
        paddingTop: 2,
      },
      glassSurface: {
        paddingHorizontal: 13,
        paddingTop: 10,
        paddingBottom: 8,
        gap: 6,
        backgroundColor: withAlpha(tokens.foreground, tokens.isDark ? 0.04 : 0.025),
      },
      glassFooter: {
        flexDirection: "row",
        alignItems: "center",
        justifyContent: "space-between",
        gap: 12,
      },
      railSurface: {
        paddingHorizontal: 13,
        paddingVertical: 10,
        gap: 6,
        backgroundColor: tokens.surface1,
      },
      inlineHeader: {
        flexDirection: "row",
        alignItems: "center",
        justifyContent: "space-between",
        gap: 12,
      },
      metaLeft: {
        flexDirection: "row",
        alignItems: "center",
        flexWrap: "wrap",
        gap: 6,
        flexShrink: 1,
        minWidth: 0,
      },
      metaRight: {
        flexDirection: "row",
        alignItems: "center",
        gap: 8,
        flexShrink: 0,
      },
      pillLabel: {
        fontFamily: tokens.fontUi,
        fontSize: tokens.fs(11),
        fontWeight: "600",
        color: tokens.foregroundSubtle,
        textTransform: "lowercase",
        ...unselectable,
      },
      accentLabel: {
        fontFamily: tokens.fontUi,
        fontSize: tokens.fs(11),
        fontWeight: "600",
        color: tokens.accent,
        textTransform: "lowercase",
        ...unselectable,
      },
      clock: {
        fontFamily: tokens.fontMono,
        fontSize: tokens.fs(10.5),
        color: tokens.foregroundSubtle,
      },
      metaSep: {
        fontFamily: tokens.fontUi,
        fontSize: tokens.fs(10.5),
        color: tokens.foregroundSubtle,
        ...unselectable,
      },
      copyButton: {
        ...copyTouchTarget,
        paddingHorizontal: 4,
        paddingVertical: 2,
      },
      text: {
        fontFamily: tokens.fontUi,
        fontSize: tokens.fs(13.5),
        lineHeight: tokens.fs(20) * tokens.leading,
        color: tokens.foreground,
      },
      foldButton: {
        flexDirection: "row",
        alignItems: "center",
        alignSelf: "flex-start",
        gap: 4,
        marginTop: 2,
        paddingVertical: 2,
      },
      foldText: {
        fontFamily: tokens.fontUi,
        fontSize: tokens.fs(12),
        fontWeight: "600",
        color: tokens.foregroundMuted,
      },
      imageRow: {
        flexDirection: "row",
        flexWrap: "wrap",
        marginTop: 6,
        gap: 6,
      },
      usageGroup: {
        flexDirection: "row",
        alignItems: "center",
        flexWrap: "wrap",
        gap: 6,
      },
      usageChip: {
        flexDirection: "row",
        alignItems: "center",
        gap: 4,
        paddingHorizontal: 6,
        paddingVertical: 2,
        borderRadius: radius.chip,
        backgroundColor: tokens.surface2,
      },
      usagePair: {
        flexDirection: "row",
        alignItems: "center",
        gap: 3,
      },
      usageKey: {
        fontFamily: tokens.fontUi,
        fontSize: tokens.fs(10),
        color: tokens.foregroundSubtle,
      },
      usageValue: {
        fontFamily: tokens.fontMono,
        fontSize: tokens.fs(10.5),
        fontWeight: "600",
        color: tokens.foregroundMuted,
      },
    });
  }, [tokens, variant]);
}
