import { defineSettings, settingsRpc } from "@getpaseo/plugin";
import { z } from "zod";

/** Every field is optional: a missing one keeps the client's default. */
function optional<Schema extends z.ZodType>(schema: Schema) {
  return schema.optional();
}

const boolean = optional(z.boolean());
/** A custom colour from the picker: `#rrggbb`, stored lower-case. */
const hex = optional(
  z
    .string()
    .regex(/^#[0-9a-fA-F]{6}$/)
    .transform((value) => value.toLowerCase()),
);

/**
 * Explicit choices only, so a reset restores the defaults without replaying
 * legacy browser settings. Every field is optional: a missing one falls back
 * to the client's default. Preferences are shared by all clients of the host.
 */
export const preferenceOverridesSchema = z.object({
  accent: optional(z.enum(["host", "jade", "violet", "amber", "rose", "custom"])),
  uiFont: optional(z.enum(["inter", "system", "custom"])),
  customUiFont: optional(z.string().max(200)),
  /**
   * A stylesheet that declares web fonts, such as a Google Fonts css2 link.
   * Saved as typed so a half-entered URL is not rejected; the client loads it
   * only once it is a well-formed https URL.
   */
  customFontUrl: optional(z.string().max(500)),
  codeFont: optional(z.enum(["code", "plain", "custom"])),
  customCodeFont: optional(z.string().max(200)),
  textScale: optional(z.number().transform((value) => Math.min(1.35, Math.max(0.85, value)))),
  frostedGlass: boolean,
  hostFonts: boolean,
  lineSpacing: optional(z.enum(["compact", "balanced", "spacious"])),
  pointerGlow: boolean,
  enhancedUserBubble: boolean,
  userBubbleVariant: optional(z.enum(["panel", "accent", "glass", "rail"])),
  selectionActions: boolean,
  confirmOpenPath: boolean,
  assistantMarkdown: boolean,
  markdownVariant: optional(z.enum(["document", "compact", "terminal"])),
  markSyntax: boolean,
  markColor: optional(z.enum(["default", "yellow", "green", "blue", "pink", "orange", "custom"])),
  boldColor: optional(
    z.enum(["inherit", "accent", "rose", "orange", "green", "blue", "violet", "custom"]),
  ),
  accentCustomColor: hex,
  markCustomColor: hex,
  boldCustomColor: hex,
  paseoToolFolding: boolean,
  overviewReasoning: boolean,
  collapseTools: optional(
    z.array(z.enum(["shell", "write", "edit", "read", "other"])).transform((groups) => [...new Set(groups)]),
  ),
  collapseLineLimit: optional(z.union([z.literal(0), z.literal(10), z.literal(20), z.literal(50)])),
  expandWhileRunning: boolean,
  collapseReasoning: boolean,
  latestReasoningOnly: boolean,
  liveChecklist: boolean,
  codeFoldLimit: optional(z.union([z.literal(0), z.literal(30), z.literal(60)])),
  promptFoldLimit: optional(z.union([z.literal(0), z.literal(15), z.literal(30)])),
});

export const presentationSettings = defineSettings({
  id: "presentation",
  scope: "host",
  version: 1,
  schema: z.object({
    preferences: preferenceOverridesSchema.default({}),
    legacyMigrated: z.boolean().default(false),
  }),
});

export type PreferenceOverrides = z.output<typeof preferenceOverridesSchema>;
export type PresentationSettings = z.output<typeof presentationSettings.schema>;
export const presentationSettingsRpc = settingsRpc(presentationSettings.id);
