import type { PluginClientContext } from "@getpaseo/plugin/client";
import { z } from "zod";
import { BeautifulChatSettingsPage } from "./client/settings-page";
import { embedFonts } from "./client/components/embed-fonts";
import { installFrostedGlass } from "./client/components/frosted";
import { installShimmer } from "./client/components/shimmer";
import { installPointerGlow } from "./client/components/glow";
import { installHostNoticeStyle } from "./client/components/host-notice";
import { installChatFind } from "./client/components/chat-find";
import { installPathLinkMenu } from "./client/components/path-link-menu";
import { extractPromptImages } from "./client/prompt-images";
import { parseMarkdown } from "./client/components/markdown/parse";
import {
  areEnhancerPreferencesReady,
  getEnhancerPreferences,
  initializeEnhancerPreferences,
  subscribeEnhancerPreferences,
} from "./client/preferences";
import { hostFoldsToolCalls, observeHostToolFolding } from "./client/host-settings";
import {
  checklistKey,
  isSupersededChecklist,
  subscribeSupersededChecklist,
} from "./client/components/checklist-live";
import {
  isSupersededReasoning,
  reasoningKey,
  subscribeSupersededReasoning,
} from "./client/components/reasoning-live";
import { buildToolCallPayload } from "./client/tool-call-data";
import {
  LiveToolCallRenderer,
  LiveReasoningRenderer,
  LiveTodoRenderer,
  LiveUserMessageRenderer,
  LiveNoticeRenderer,
  LiveAssistantRenderer,
} from "./client/live-renderers";

type JsonValue = boolean | null | number | string | JsonValue[] | { [key: string]: JsonValue };

// A generative-UI fence open line (```ui / ```app, up to three spaces of
// indent, backticks or tildes), mirroring the fence languages generative-UI
// plugins accept. Matched case-insensitively; `uix`-style suffixes don't count.
const GENUI_FENCE = /(?:^|\n) {0,3}(?:`{3,}|~{3,})[ \t]*(?:ui|app)(?![A-Za-z0-9_-])/i;

function toJsonValue(value: unknown): JsonValue {
  return value as JsonValue;
}

export default function contribute(client: PluginClientContext) {
  // Preferences live on the host, so iOS and Android keep them too.
  void initializeEnhancerPreferences((contract, input) => client.rpc(contract, input));
  // Install the bundled faces before any surface paints.
  const removeFonts = embedFonts();
  const removeFrost = installFrostedGlass();
  const removeShimmer = installShimmer();
  const removeGlow = installPointerGlow();
  // The host draws  rows itself; this only re-chromes them.
  const removeNoticeStyle = installHostNoticeStyle();
  // Paseo's Ctrl+F cannot reveal rows this plugin draws; this bar can.
  const removeChatFind = installChatFind();
  // Add copy, open, and reveal actions to path targets.
  const removePathLinkMenu = installPathLinkMenu(client);

  // Configuration lives in the host Settings area. The plugin has no showcase
  // surface, panels, or Command Center item.
  client.addSettingsScreen({
    id: "chat-presentation",
    title: "Chat presentation",
    icon: "Blocks",
    Component: BeautifulChatSettingsPage,
  });

  let foldsToolCalls = getEnhancerPreferences().paseoToolFolding && hostFoldsToolCalls();
  let hidesReasoning = foldsToolCalls && !getEnhancerPreferences().overviewReasoning;
  let toolFoldingEnabled = getEnhancerPreferences().paseoToolFolding;

  // Live chat timeline interception: render real tool calls, reasoning, and todos with enhanced UI.
  const registerToolTransformer = () => client.addTimelineTransformer({
    id: "omp-enhanced-tool-call",
    query: { itemType: "tool_call" },
    transform(input) {
      const { item, phase } = input;
      if (item.type !== "tool_call") return undefined;
      // Preserve the host source row so Paseo can retain native group summaries
      // and turn anchors while the plugin renderer supplies the expanded card.
      const preserveSourceForFolding = toolFoldingEnabled &&
        "supportsSourceFolding" in input && input.supportsSourceFolding === true;
      // Older SDK clients cannot retain source rows; leave their native folded
      // rendering untouched as before.
      if (foldsToolCalls && !preserveSourceForFolding) return undefined;
      return {
        items: [
          {
            type: "plugin" as const,
            kind: "omp-tool-call",
            version: 1,
            // `metadata` carries the host's `source`/`customType`: omp's
            // retry, fallback and goal rows share a tool name, and the
            // unclaimed `custom` messages are only identifiable there.
            data: buildToolCallPayload(item, phase) as unknown as JsonValue,
          },
        ],
        ...(preserveSourceForFolding ? { preserveSourceForFolding: true } : {}),
      };
    },
  });
  let removeToolTransformer = registerToolTransformer();

  const removeToolRenderer = client.addTimelineRenderer({
    kind: "omp-tool-call",
    version: 1,
    schema: z.object({
      name: z.string(),
      status: z.string(),
      detail: z.record(z.string(), z.unknown()).optional(),
      callId: z.string().optional(),
      error: z.string().nullable().optional(),
      phase: z.string().optional(),
      metadata: z.record(z.string(), z.unknown()).optional(),
    }),
    Component: LiveToolCallRenderer,
  });

  const registerReasoningTransformer = () => client.addTimelineTransformer({
    id: "omp-enhanced-reasoning",
    query: { itemType: "reasoning" },
    transform({ item, phase }) {
      if (item.type !== "reasoning") return undefined;
      if (hidesReasoning) return { items: [] };
      const key = reasoningKey(item.text);
      if (
        phase !== "streaming" &&
        getEnhancerPreferences().latestReasoningOnly &&
        isSupersededReasoning(key)
      ) {
        return { items: [] };
      }
      return {
        items: [
          {
            type: "plugin" as const,
            kind: "omp-reasoning",
            version: 1,
            data: {
              text: item.text,
              phase,
              key,
            },
          },
        ],
      };
    },
  });
  let removeReasoningTransformer = registerReasoningTransformer();
  let reasoningRefresh: NodeJS.Timeout | undefined;
  const refreshReasoningTransformer = () => {
    removeReasoningTransformer();
    removeReasoningTransformer = registerReasoningTransformer();
  };
  // Refresh at most once per frame. A timer, not a frame callback, also runs in a hidden window.
  const stopSupersededReasoningWatch = subscribeSupersededReasoning(() => {
    if (reasoningRefresh !== undefined || !getEnhancerPreferences().latestReasoningOnly) return;
    reasoningRefresh = setTimeout(() => {
      reasoningRefresh = undefined;
      refreshReasoningTransformer();
    }, 16);
  });
  let latestReasoningOnly = getEnhancerPreferences().latestReasoningOnly;
  const stopReasoningPrefWatch = subscribeEnhancerPreferences(() => {
    const next = getEnhancerPreferences().latestReasoningOnly;
    if (next === latestReasoningOnly) return;
    latestReasoningOnly = next;
    clearTimeout(reasoningRefresh);
    reasoningRefresh = undefined;
    refreshReasoningTransformer();
  });
  let stopObservingHost: (() => void) | undefined;
  const refreshToolFolding = () => {
    const preferences = getEnhancerPreferences();
    if (preferences.paseoToolFolding) {
      stopObservingHost ??= observeHostToolFolding(refreshToolFolding);
    } else {
      stopObservingHost?.();
      stopObservingHost = undefined;
    }
    const nextToolFoldingEnabled = preferences.paseoToolFolding;
    const nextFoldsToolCalls = nextToolFoldingEnabled && hostFoldsToolCalls();
    const nextHidesReasoning = nextFoldsToolCalls && !preferences.overviewReasoning;
    if (
      nextFoldsToolCalls === foldsToolCalls &&
      nextHidesReasoning === hidesReasoning &&
      nextToolFoldingEnabled === toolFoldingEnabled
    ) return;
    foldsToolCalls = nextFoldsToolCalls;
    hidesReasoning = nextHidesReasoning;
    toolFoldingEnabled = nextToolFoldingEnabled;
    // A new transformer identity invalidates Paseo's cached rows.
    removeToolTransformer();
    removeReasoningTransformer();
    removeToolTransformer = registerToolTransformer();
    removeReasoningTransformer = registerReasoningTransformer();
  };
  const unsubscribePreferences = subscribeEnhancerPreferences(refreshToolFolding);
  refreshToolFolding();

  const removeReasoningRenderer = client.addTimelineRenderer({
    kind: "omp-reasoning",
    version: 1,
    schema: z.object({
      text: z.string(),
      phase: z.string().optional(),
      key: z.string().optional(),
    }),
    Component: LiveReasoningRenderer,
  });

  // Transformers have no agent context. Suppress only content that no observed agent needs as its newest list.
  const registerTodoTransformer = () => client.addTimelineTransformer({
    id: "omp-enhanced-todo",
    query: { itemType: "todo" },
    transform({ item }) {
      if (item.type !== "todo") return undefined;
      const key = checklistKey(item.items);
      if (getEnhancerPreferences().liveChecklist && isSupersededChecklist(key)) return { items: [] };
      return {
        items: [
          {
            type: "plugin" as const,
            kind: "omp-todo",
            version: 1,
            data: { items: toJsonValue(item.items), key },
          },
        ],
      };
    },
  });
  let removeTodoTransformer = registerTodoTransformer();
  let todoRefresh: NodeJS.Timeout | undefined;
  const refreshTodoTransformer = () => {
    removeTodoTransformer();
    removeTodoTransformer = registerTodoTransformer();
  };
  // Refresh at most once per frame. A timer, not a frame callback, also runs in a hidden window.
  const stopSupersededWatch = subscribeSupersededChecklist(() => {
    if (todoRefresh !== undefined || !getEnhancerPreferences().liveChecklist) return;
    todoRefresh = setTimeout(() => {
      todoRefresh = undefined;
      refreshTodoTransformer();
    }, 16);
  });
  let liveChecklist = getEnhancerPreferences().liveChecklist;
  const stopChecklistWatch = subscribeEnhancerPreferences(() => {
    const next = getEnhancerPreferences().liveChecklist;
    if (next === liveChecklist) return;
    liveChecklist = next;
    clearTimeout(todoRefresh);
    todoRefresh = undefined;
    refreshTodoTransformer();
  });

  const removeTodoRenderer = client.addTimelineRenderer({
    kind: "omp-todo",
    version: 1,
    schema: z.object({
      items: z.array(z.record(z.string(), z.unknown())),
      key: z.string(),
    }),
    Component: LiveTodoRenderer,
  });

  const registerUserTransformer = () => client.addTimelineTransformer({
    id: "omp-enhanced-user-message",
    query: { itemType: "user_message" },
    transform(input) {
      const { item } = input;
      if (item.type !== "user_message") return undefined;
      // The host strips images while mapping the stream item, so an enhanced
      // bubble would silently swallow a pasted screenshot. The preference lets
      // the reader trade the bubble for the host's image previews.
      // Until the host's saved choice is read, the prompt stays Paseo's, so a
      // reader who turned the bubble off never sees it flash in.
      if (!areEnhancerPreferencesReady() || !getEnhancerPreferences().enhancedUserBubble) {
        return undefined;
      }
      const images = extractPromptImages(item);
      // Replacing the item drops whatever this renderer does not carry, so a
      // message with an attachment it cannot show is left to the host.
      if (images.hasUnrenderable) return undefined;
      // `messageId` rides along so the renderer can carry the host's own
      // `data-history-row-id`, which is the id the chat outline scrolls to.
      // Replacing the item leaves the outline nothing to find otherwise.
      const preserveSourceForFolding = toolFoldingEnabled &&
        "supportsSourceFolding" in input && input.supportsSourceFolding === true;
      return {
        items: [
          {
            type: "plugin" as const,
            kind: "omp-user-message",
            version: 1,
            data: toJsonValue({
              text: item.text,
              ...(images.uris.length > 0 ? { images: images.uris } : {}),
              ...(item.messageId ? { messageId: item.messageId } : {}),
            }),
          },
        ],
        ...(preserveSourceForFolding ? { preserveSourceForFolding: true } : {}),
      };
    },
  });

  const removeUserRenderer = client.addTimelineRenderer({
    kind: "omp-user-message",
    version: 1,
    schema: z.object({
      text: z.string(),
      images: z.array(z.string()).optional(),
      messageId: z.string().optional(),
    }),
    Component: LiveUserMessageRenderer,
  });

  // The assistant's reply. A reply the plugin should not own is left to the host.
  const registerAssistantTransformer = () => client.addTimelineTransformer({
    id: "omp-enhanced-assistant",
    query: { itemType: "assistant_message" },
    transform({ item }) {
      if (item.type !== "assistant_message") return undefined;
      if (!areEnhancerPreferencesReady() || !getEnhancerPreferences().assistantMarkdown) {
        return undefined;
      }
      if (!item.text.trim()) return undefined;
      // A generative-UI fence (```ui / ```app) is rendered by its own plugin's
      // timeline items; claiming the message here would strand it as a plain
      // code block, because Paseo applies only the first transformer that
      // claims a message.
      if (GENUI_FENCE.test(item.text)) return undefined;
      // Paseo renders Mermaid diagrams; the plugin's code renderer only shows their source.
      if (
        /mermaid/i.test(item.text) &&
        parseMarkdown(item.text).some(
          (block) => block.kind === "code" && block.language.toLowerCase() === "mermaid",
        )
      ) {
        return undefined;
      }
      return {
        items: [
          {
            type: "plugin" as const,
            kind: "omp-assistant",
            version: 1,
            data: { text: item.text },
          },
        ],
      };
    },
  });

  let removeUserTransformer = registerUserTransformer();
  let removeAssistantTransformer = registerAssistantTransformer();
  // Paseo caches transformed rows per transformer. Re-register both when the
  // saved preferences arrive or either choice changes, so rows already drawn
  // follow it too.
  const messageOwnership = () => {
    const preferences = getEnhancerPreferences();
    const ready = areEnhancerPreferencesReady();
    return `${ready}:${ready && preferences.enhancedUserBubble}:${ready && preferences.assistantMarkdown}:${preferences.paseoToolFolding}`;
  };
  let ownership = messageOwnership();
  const stopOwnershipWatch = subscribeEnhancerPreferences(() => {
    const next = messageOwnership();
    if (next === ownership) return;
    ownership = next;
    removeUserTransformer();
    removeAssistantTransformer();
    removeUserTransformer = registerUserTransformer();
    removeAssistantTransformer = registerAssistantTransformer();
  });

  const removeAssistantRenderer = client.addTimelineRenderer({
    kind: "omp-assistant",
    version: 1,
    schema: z.object({ text: z.string() }),
    Component: LiveAssistantRenderer,
  });

  // Only `error` is intercepted here. Paseo 0.8 accepts transformers for
  // user_message, assistant_message, reasoning, tool_call, todo, error, and
  // compaction; `notification` — the ⓘ row a finished background job produces —
  // is not on that list, and registering it throws. Every contribution in this
  // function shares one call frame, so that throw drops every renderer the
  // plugin installs and the whole chat falls back to native styling. Add the
  // notification transformer the day the host accepts the type, not before.

  const removeErrorTransformer = client.addTimelineTransformer({
    id: "omp-enhanced-error",
    query: { itemType: "error" },
    transform({ item }) {
      if (item.type !== "error") return undefined;
      return {
        items: [
          {
            type: "plugin" as const,
            kind: "omp-notice",
            version: 1,
            data: { level: "error", message: item.message, fatal: true },
          },
        ],
      };
    },
  });

  const removeNoticeRenderer = client.addTimelineRenderer({
    kind: "omp-notice",
    version: 1,
    schema: z.object({
      level: z.string(),
      message: z.string(),
      fatal: z.boolean().optional(),
    }),
    Component: LiveNoticeRenderer,
  });

  return () => {
    unsubscribePreferences();
    stopObservingHost?.();
    removeFonts();
    removeFrost();
    removeShimmer();
    removeGlow();
    removeNoticeStyle();
    removeChatFind();
    removePathLinkMenu();
    removeToolTransformer();
    removeToolRenderer();
    stopSupersededReasoningWatch();
    stopReasoningPrefWatch();
    clearTimeout(reasoningRefresh);
    removeReasoningTransformer();
    removeReasoningRenderer();
    stopSupersededWatch();
    stopChecklistWatch();
    clearTimeout(todoRefresh);
    removeTodoTransformer();
    removeTodoRenderer();
    stopOwnershipWatch();
    removeUserTransformer();
    removeUserRenderer();
    removeAssistantTransformer();
    removeAssistantRenderer();
    removeErrorTransformer();
    removeNoticeRenderer();
  };
}
