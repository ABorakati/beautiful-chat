import { useMemo } from "react";
import { Platform } from "react-native";
import type { PluginTheme } from "@getpaseo/plugin";
import {
  BOLD_COLOR_PRESETS,
  DEFAULT_PREFERENCES,
  MARK_COLOR_PRESETS,
  type EnhancerPreferences,
  ACCENT_PRESETS,
} from "../preferences";
import { readHostAppSettings } from "../host-settings";
import { DEFAULT_HOST_CODE_FONT_SIZE, useHostCodeFontSize } from "../host-appearance";

export type PluginSurfaceColors = PluginTheme["colors"];

/**
 * Corner rounding, in three tiers: outer card, inner block, small chip. Each
 * tier steps down so a block nested in a card reads as inside it rather than
 * as a second card. Components reference these rather than literals, so the
 * tier a surface belongs to is stated once and stays consistent.
 */
export const radius = { card: 12, block: 8, chip: 5 } as const;

/**
 * The embedded face names. On iOS and Android `fontFamily` names a single
 * family, and a list falls back to the system face, so native styles use these
 * names as they are. On web every family goes through `withFontFallback`: the
 * embedded faces are Latin subsets, and without a fallback list the browser
 * draws Cyrillic, Greek and CJK text in its default face (Times New Roman on
 * Windows) in the middle of an Inter line.
 */
export const fontMono = "OMP Iosevka";

/**
 * The ligature cut of Iosevka. When it is the chosen code font, only code
 * blocks and the diffs drawn through them use it; terminal output, inline code
 * and paths keep `fontMono`, because a shaped `->` or `=>` stops matching the
 * bytes it stands for, which is wrong for a log line.
 */
export const fontCode = "OMP Iosevka Code";
export const fontUi = "OMP Inter";

/**
 * Faces the browser walks, glyph by glyph, when the chosen family has no glyph
 * for a character. `system-ui` alone resolves to Segoe UI, San Francisco or
 * the desktop face; the names after it cover browsers that lack the keyword.
 */
const UI_FALLBACK_STACK =
  'system-ui, -apple-system, "Segoe UI", Roboto, "Noto Sans", Ubuntu, "Helvetica Neue", Arial, sans-serif';
const MONO_FALLBACK_STACK =
  'ui-monospace, "Cascadia Mono", "SF Mono", Menlo, Consolas, "DejaVu Sans Mono", "Liberation Mono", "Noto Sans Mono", monospace';

/** The characters Paseo strips from its own font fields: anything that could close the declaration. */
export function sanitizeFontFamily(value: string): string {
  return value.replace(/[<>{}();\\\r\n]/g, "").trim();
}

function quoteFamily(family: string): string {
  const trimmed = family.trim();
  if (!trimmed) return trimmed;
  if (/^["']/.test(trimmed)) return trimmed;
  // Generic keywords must stay bare; a quoted `monospace` names a font called "monospace".
  if (/^(serif|sans-serif|monospace|cursive|fantasy|system-ui|ui-\w+|-apple-system|emoji|math)$/i.test(trimmed)) {
    return trimmed;
  }
  return `"${trimmed.replace(/"/g, "")}"`;
}

/**
 * A family, or a comma-separated list of them, made safe for the platform. On
 * web the list is quoted and followed by the fallback stack for its kind, so a
 * glyph the chosen face lacks comes from a system face of the same kind rather
 * than from the browser default. Native keeps only the first family, because
 * React Native's `fontFamily` takes one name.
 */
export function withFontFallback(family: string, kind: "ui" | "mono"): string {
  const families = sanitizeFontFamily(family)
    .split(",")
    .map(quoteFamily)
    .filter(Boolean);
  if (Platform.OS !== "web") {
    return (families[0] ?? "").replace(/^["']|["']$/g, "") || (kind === "mono" ? fontMono : fontUi);
  }
  const stack = kind === "mono" ? MONO_FALLBACK_STACK : UI_FALLBACK_STACK;
  return families.length > 0 ? `${families.join(", ")}, ${stack}` : stack;
}

/** The embedded faces with their fallbacks, for styles that sit outside the theme tokens. */
export const fontUiStack = withFontFallback(fontUi, "ui");
export const fontMonoStack = withFontFallback(fontMono, "mono");
export const fontCodeStack = withFontFallback(fontCode, "mono");

/**
 * The chosen interface font. A custom family wins; otherwise Paseo's interface
 * font, when Use Paseo fonts is on and one is set; otherwise the embedded Inter
 * or the system face.
 */
export function resolveUiFont(preferences: EnhancerPreferences): string {
  if (preferences.uiFont === "custom") {
    const custom = sanitizeFontFamily(preferences.customUiFont);
    if (custom) return withFontFallback(custom, "ui");
  }
  const host = preferences.hostFonts ? readHostFonts().ui : undefined;
  if (host) return withFontFallback(host, "ui");
  if (preferences.uiFont === "system") return Platform.OS === "web" ? UI_FALLBACK_STACK : "System";
  return fontUiStack;
}

/** Compact keeps the original line height. */
const LINE_SPACING = { compact: 1, balanced: 1.15, spacious: 1.3 } as const;

/** Uses only the first family because native fontFamily accepts one name. */
function readHostFonts(): { ui?: string; mono?: string } {
  const settings = readHostAppSettings();
  return { ui: firstFamily(settings.uiFontFamily), mono: firstFamily(settings.monoFontFamily) };
}

function firstFamily(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const family = (value.split(",")[0] ?? "").trim().replace(/^["']|["']$/g, "");
  return family || undefined;
}

/**
 * The chosen code font as two families: `code` for code blocks and diffs,
 * `mono` for every other monospace surface. They differ only for the Iosevka
 * ligature cut. A custom family wins; otherwise Paseo's code font, when Use
 * Paseo fonts is on and one is set; otherwise the embedded Iosevka.
 */
export function resolveCodeFonts(preferences: EnhancerPreferences): {
  code: string;
  mono: string;
} {
  if (preferences.codeFont === "custom") {
    // Native takes one family name; React Native Web passes the list through
    // as raw CSS.
    const custom = sanitizeFontFamily(preferences.customCodeFont);
    if (custom) {
      const family = withFontFallback(custom, "mono");
      return { code: family, mono: family };
    }
  }
  const host = preferences.hostFonts ? readHostFonts().mono : undefined;
  if (host) {
    const family = withFontFallback(host, "mono");
    return { code: family, mono: family };
  }
  return preferences.codeFont === "plain"
    ? { code: fontMonoStack, mono: fontMonoStack }
    : { code: fontCodeStack, mono: fontMonoStack };
}

export interface ExtendedThemeTokens {
  isDark: boolean;
  /** Multiplies each text line height by the selected spacing. */
  leading: number;
  fontMono: string;
  fontCode: string;
  fontUi: string;
  /**
   * The size of every monospace surface: Paseo's Code size when Use Paseo
   * fonts is on, otherwise 12, scaled by the text size.
   */
  codeFontSize: number;
  /** The 1.5 leading Paseo gives its own code, scaled by the line spacing. */
  codeLineHeight: number;
  /** The reader's text size multiplier; 1 renders the authored sizes. */
  textScale: number;
  /**
   * Scales a font size or text line height by `textScale`, snapped to half
   * points so derived line-height math stays tidy. Layout dimensions (chip
   * heights, gutters) do not go through this: only what a reader reads.
   */
  fs(base: number): number;

  /** The wash behind ==mark== highlights; derived from the chosen preset. */
  markBackground: string;
  /** Bold text in a reply, or null to inherit the surrounding colour. */
  strongColor: string | null;

  // Surfaces
  surface0: string;
  surface1: string;
  surface2: string;
  surfaceCode: string;
  // Translucent variants, for surfaces that blur what sits behind them.
  surfaceGlass: string;
  surfaceCodeGlass: string;

  // Foreground
  foreground: string;
  foregroundMuted: string;
  foregroundSubtle: string;

  // Accent: primary action, selection, and running state only
  accent: string;
  accentForeground: string;
  accentBg: string;
  // The authored turn sits on a raised theme surface, exactly as the native
  // stream draws it. It carries no accent: colour belongs to the agent's work.
  userSurface: string;
  userBorder: string;
  userText: string;
  userTextMuted: string;

  // Semantic status: failure, risk, and diff markers only
  success: string;
  successBg: string;
  successBorder: string;

  warning: string;
  warningBg: string;
  warningBorder: string;

  danger: string;
  dangerBg: string;
  dangerBorder: string;

  // Borders
  border: string;
  borderSubtle: string;
  boxShadow: {
    shadowColor: string;
    shadowOffset: { width: number; height: number };
    shadowOpacity: number;
    shadowRadius: number;
    elevation: number;
  };

  // Syntax
  syntax: {
    keyword: string;
    string: string;
    number: string;
    comment: string;
    property: string;
    function: string;
    diffAddBg: string;
    diffAddMarker: string;
    diffRemoveBg: string;
    diffRemoveMarker: string;
    hunk: string;
  };
}

interface Rgba {
  r: number;
  g: number;
  b: number;
  a: number;
}

function parseColor(color: string): Rgba | null {
  const value = color.trim();
  if (value.startsWith("#")) {
    let hex = value.slice(1);
    if (hex.length === 3 || hex.length === 4) {
      hex = [...hex].map((c) => c + c).join("");
    }
    if (!/^[0-9a-f]{6}([0-9a-f]{2})?$/i.test(hex)) return null;
    const channel = (i: number) => Number.parseInt(hex.slice(i, i + 2), 16);
    return {
      r: channel(0),
      g: channel(2),
      b: channel(4),
      a: hex.length === 8 ? channel(6) / 255 : 1,
    };
  }
  const body = /^rgba?\(([^)]+)\)$/i.exec(value)?.[1];
  if (!body) return null;
  const [r, g, b, a = 1] = body
    .split(/[\s,/]+/)
    .filter(Boolean)
    .map(Number);
  if (r === undefined || g === undefined || b === undefined) return null;
  if ([r, g, b, a].some(Number.isNaN)) return null;
  return { r, g, b, a };
}

/** `color` at `alpha` opacity, multiplied with any alpha it already has. Unparseable colours pass through. */
export function withAlpha(color: string, alpha: number): string {
  const rgba = parseColor(color);
  if (!rgba) return color;
  const a = Number((rgba.a * alpha).toFixed(3));
  return `rgba(${rgba.r}, ${rgba.g}, ${rgba.b}, ${a})`;
}

/** Linear blend from `from` towards `to`; `t = 0` returns `from`. */
export function mix(from: string, to: string, t: number): string {
  const a = parseColor(from);
  const b = parseColor(to);
  if (!a || !b) return from;
  const channel = (x: number, y: number) =>
    Math.round(x + (y - x) * t)
      .toString(16)
      .padStart(2, "0");
  return `#${channel(a.r, b.r)}${channel(a.g, b.g)}${channel(a.b, b.b)}`;
}

function isDarkSurface(color: string): boolean {
  const rgba = parseColor(color);
  if (!rgba) return true;
  return (0.299 * rgba.r + 0.587 * rgba.g + 0.114 * rgba.b) / 255 < 0.5;
}

// PluginTheme only carries six colours, so every other surface is derived from
// the host foreground/accent with alpha. That keeps the plugin on-theme for any
// Paseo theme instead of hard-coding a palette that matches only one of them.
export function buildThemeTokens(
  colors: PluginSurfaceColors,
  preferences: EnhancerPreferences = DEFAULT_PREFERENCES,
  codeFontSize: number = DEFAULT_HOST_CODE_FONT_SIZE,
): ExtendedThemeTokens {
  const codeFonts = resolveCodeFonts(preferences);
  const isDark = isDarkSurface(colors.surface0);
  const fg = colors.foreground;
  const accent =
    preferences.accent === "custom"
      ? preferences.accentCustomColor
      : (ACCENT_PRESETS[preferences.accent] ?? colors.accent);
  const success = isDark ? "#4cb782" : "#1f8a5b";
  const warning = isDark ? "#d9a53f" : "#a36a00";
  const danger = colors.statusDanger;
  const tint = isDark ? 0.1 : 0.08;
  const edge = isDark ? 0.22 : 0.18;
  const leading = LINE_SPACING[preferences.lineSpacing];
  const textScale = preferences.textScale;
  const fs = (base: number) => Math.round(base * textScale * 2) / 2;
  const scaledCodeFontSize = fs(codeFontSize);
  const markBase =
    preferences.markColor === "custom"
      ? preferences.markCustomColor
      : (MARK_COLOR_PRESETS[preferences.markColor] ?? null);
  const boldPreset =
    preferences.boldColor === "custom"
      ? preferences.boldCustomColor
      : BOLD_COLOR_PRESETS[preferences.boldColor];

  return {
    isDark,
    leading,
    fontMono: codeFonts.mono,
    fontCode: codeFonts.code,
    fontUi: resolveUiFont(preferences),
    codeFontSize: scaledCodeFontSize,
    codeLineHeight: Math.round(scaledCodeFontSize * 1.5 * leading),
    textScale,
    fs,

    // The highlighter wash thins out on dark surfaces so the text keeps its
    // contrast against the card. The built-in default is the marker yellow.
    markBackground: markBase
      ? withAlpha(markBase, isDark ? 0.3 : 0.42)
      : isDark
        ? "rgba(245, 208, 10, 0.28)"
        : "rgba(245, 208, 10, 0.45)",
    strongColor: boldPreset === "accent" ? accent : (boldPreset ?? null),
    surface0: colors.surface0,
    surface1: withAlpha(fg, isDark ? 0.03 : 0.025),
    surface2: withAlpha(fg, isDark ? 0.06 : 0.045),
    surfaceCode: isDark ? "rgba(0, 0, 0, 0.22)" : withAlpha(fg, 0.03),
    // Translucent so the blur behind them reads, but still dense enough to
    // keep text legible over whatever scrolls past.
    surfaceGlass: preferences.frostedGlass
      ? withAlpha(colors.surface0, isDark ? 0.52 : 0.64)
      : colors.surface0,
    surfaceCodeGlass: preferences.frostedGlass
      ? isDark
        ? "rgba(0, 0, 0, 0.34)"
        : withAlpha(fg, 0.05)
      : isDark
        ? "rgba(0, 0, 0, 0.22)"
        : withAlpha(fg, 0.03),

    foreground: fg,
    foregroundMuted: colors.foregroundMuted,
    foregroundSubtle: withAlpha(colors.foregroundMuted, 0.7),

    accent,
    accentForeground: colors.accentForeground,
    accentBg: withAlpha(accent, isDark ? 0.14 : 0.1),
    userSurface: withAlpha(fg, isDark ? 0.1 : 0.06),
    userBorder: withAlpha(fg, isDark ? 0.14 : 0.12),
    userText: fg,
    userTextMuted: colors.foregroundMuted,

    success,
    successBg: withAlpha(success, tint),
    successBorder: withAlpha(success, edge),

    warning,
    warningBg: withAlpha(warning, tint),
    warningBorder: withAlpha(warning, edge),

    danger,
    dangerBg: withAlpha(danger, tint),
    dangerBorder: withAlpha(danger, edge),

    border: withAlpha(fg, isDark ? 0.09 : 0.1),
    borderSubtle: withAlpha(fg, 0.06),
    boxShadow: {
      shadowColor: "#000000",
      shadowOffset: { width: 0, height: 2 },
      shadowOpacity: isDark ? 0.12 : 0.08,
      shadowRadius: 5,
      elevation: 1,
    },

    // GitHub Dark Dimmed / GitHub Light
    syntax: {
      keyword: isDark ? "#f47067" : "#cf222e",
      string: isDark ? "#96d0ff" : "#0a3069",
      number: isDark ? "#6cb6ff" : "#0550ae",
      comment: isDark ? "#768390" : "#6e7781",
      property: isDark ? "#6cb6ff" : "#0550ae",
      function: isDark ? "#dcbdfb" : "#8250df",
      diffAddBg: withAlpha(success, tint),
      diffAddMarker: success,
      diffRemoveBg: withAlpha(danger, tint),
      diffRemoveMarker: danger,
      hunk: withAlpha(colors.foregroundMuted, 0.7),
    },
  };
}

/** Tokens for a surface, kept in step with the host's Code size when Use Paseo fonts is on. */
export function useThemeTokens(
  colors: PluginSurfaceColors,
  preferences: EnhancerPreferences,
): ExtendedThemeTokens {
  const hostCodeFontSize = useHostCodeFontSize();
  const codeFontSize = preferences.hostFonts ? hostCodeFontSize : DEFAULT_HOST_CODE_FONT_SIZE;
  return useMemo(
    () => buildThemeTokens(colors, preferences, codeFontSize),
    [colors, preferences, codeFontSize],
  );
}
