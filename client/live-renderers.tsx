import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { Platform, View } from "react-native";
import { useAgent, usePaseo, useRpc } from "@getpaseo/plugin/client";
import { useRevealedText } from "@getpaseo/plugin/client/react-native";
import type { PluginTimelineItemProps } from "@getpaseo/plugin/client";
import type { PluginTheme } from "@getpaseo/plugin";
import { useThemeTokens } from "./components/theme-tokens";
import { ToolCallout } from "./components/tool-callouts";
import { toolCardStartsExpanded } from "./tool-collapse";
import { reasoningStartsExpanded, useHostAutoExpandReasoning } from "./reasoning-collapse";
import { ReasoningTrace } from "./components/reasoning-trace";
import { TaskList } from "./components/task-list";
import { UserMessage } from "./components/user-message";
import { hostFontEscape } from "./components/host-font-escape";
import { pathContextProps } from "./components/path-link-menu";
import { promptRowAnchor } from "./components/prompt-anchor";
import { surfaceProps } from "./components/view-props";
import { agentSurfaceProps, useSelectionActions } from "./components/selection-actions";
import { openInWorkspaceFilePanel, useOptionalToast } from "./components/workspace-file-open";
import { usePointerGlow } from "./components/glow";
import { useFrostedGlass } from "./components/frosted";
import type { TurnUsage } from "./components/user-message";
import { NoticeCallout } from "./components/notice-callout";
import { StatusLine } from "./components/status-line";
import { useEnhancerPreferences } from "./preferences";
import { publishHubSnapshot } from "./hub-activity";
import { MarkdownView } from "./components/markdown/markdown-view";
import { TimelineTailHub } from "./components/hub-live";
import { ChecklistFeed, toTaskListData, useChecklistRowMarker, useChecklistRowVisible } from "./components/checklist-live";
import { useHydratedPromptImages } from "./components/prompt-images-live";
import {
  ReasoningFeed,
  reasoningKey,
  useReasoningRowVisible,
} from "./components/reasoning-live";
import { AssistantFooter } from "./components/turn-footer";
import { SystemCard } from "./components/system-card";
import { parseSystemEnvelope } from "./system-envelope";
import { useIsTimelineTail, noteTimelineItem } from "./timeline-tail";
import { buildToolCalloutData } from "./tool-call-data";
import type { ToolCallPayload } from "./tool-call-data";
import type { ToolCalloutData, ReasoningTraceData, NoticeCalloutData } from "../shared/contracts";
import { revealPathRpc } from "../shared/file-rpc";
import { useImageFile } from "./image-file";
import { activityKind, type ActivityKind } from "./activity-kind";
import { createActivityStore, registerActivity } from "./activity-groups";

export type LiveToolCallPayload = ToolCallPayload;

export interface LiveReasoningPayload {
  text: string;
  phase?: string;
  key?: string;
}

export interface LiveTodoPayload {
  items: Array<Record<string, unknown>>;
  key: string;
}

export interface LiveNoticePayload {
  level: string;
  message: string;
  fatal?: boolean;
}

export function LiveToolCallRenderer({
  agentId,
  item,
  theme,
  layout,
  timestamp,
}: PluginTimelineItemProps<LiveToolCallPayload>) {
  const preferences = useEnhancerPreferences();
  const data = item.data;

  const calloutData = useMemo(() => buildToolCalloutData(data), [data]);

  // The dock has no access to the job manager, so the timeline is its only
  // source: every job snapshot that passes through a card is republished, and
  // the store drops the agent's entry once a snapshot reports nothing running.
  const hubData = calloutData.hub;
  useEffect(() => {
    if (!hubData || hubData.kind !== "jobs") return;
    publishHubSnapshot(agentId, {
      at: timestamp.getTime(),
      running: hubData.data.jobs.filter((job) => job.status === "running"),
      agents: hubData.data.agents ?? [],
    });
  }, [hubData, agentId]);

  // A relayed `custom` message without a readable envelope reads as prose.
  const displayData: ToolCalloutData =
    calloutData.tool === "system" ? { ...calloutData, tool: "note" } : calloutData;
  const envelope = calloutData.tool === "system" ? parseSystemEnvelope(calloutData.text ?? "") : null;
  const group = Platform.OS === "web" && typeof document !== "undefined" && !envelope &&
    preferences.smartGrouping && !preferences.paseoToolFolding;
  const activity = group ? activityKind(data, displayData, preferences.groupFailedCalls) : null;
  const manual = useRef<boolean | null>(null);
  const at = timestamp.getTime();
  const itemKey = `tool:${data.callId ?? calloutData.title}:${at}`;
  const card = (
    <ToolDetails agentId={agentId} theme={theme} calloutData={displayData} data={data}
      envelope={envelope} at={at} manual={manual} />
  );
  if (envelope || calloutData.telemetry) return card;
  if (!activity) return <>{card}<ToolFeeds agentId={agentId} itemKey={itemKey} theme={theme} at={at} /></>;
  return (
    <ActivityRow agentId={agentId} theme={theme} compact={layout.compact} itemKey={itemKey}
      at={at} kind={activity} failed={data.status === "failed"}>
      {card}
    </ActivityRow>
  );
}

// A folded member keeps only its mount point. Expensive card bodies are only
// mounted when visible, including reasoning traces interleaved with tools.
function ActivityRow({ agentId, theme, compact, itemKey, at, kind, failed = false, children }: {
  agentId: string;
  theme: PluginTheme;
  compact: boolean;
  itemKey: string;
  at: number;
  kind: ActivityKind;
  failed?: boolean;
  children: React.ReactNode;
}) {
  const summary = useRef<HTMLButtonElement>(null);
  const [slot] = useState(createActivityStore);
  const view = useSyncExternalStore(slot.subscribe, slot.read, slot.read);
  useLayoutEffect(() => {
    if (summary.current) {
      return registerActivity(summary.current, { agentId, kind, failed, itemKey, at }, slot.update);
    }
  }, [kind, agentId, failed, slot, itemKey, at]);
  useEffect(() => noteTimelineItem(agentId, itemKey, at), [agentId, itemKey, at]);

  const { mode } = view;
  const showHeader = mode === "open" || mode === "summary";
  const showCard = mode !== "summary" && mode !== "member";
  const tail = mode === "summary" ? view.tail : undefined;
  const feeds = mode === "member" ? null : (
    <ToolFeeds agentId={agentId} itemKey={tail?.itemKey ?? itemKey} theme={theme} at={tail?.at ?? at} />
  );
  return (
    <View {...hostFontEscape}>
      <button
        type="button"
        data-bc-activity=""
        hidden
        ref={summary}
        title={view.failure ? `${view.label} · ${view.failure}` : view.label}
        style={{
          // Newer Paseo clients supply the UI size separately from the content size.
          fontSize: (theme as PluginTheme & { fontSize?: { base?: number } }).fontSize?.base ?? 14,
          "--bc-muted": theme.colors.foregroundMuted,
          "--bc-foreground": theme.colors.foreground,
          "--bc-surface": theme.colors.surface0,
        } as React.CSSProperties}
      >
        {showHeader && (
          <>
            <span data-bc-icon="" aria-hidden="true">
              <svg viewBox="0 0 24 24" stroke="currentColor" fill="none"
                strokeWidth={compact ? 1.75 : 1.5} strokeLinecap="round" strokeLinejoin="round">
                <path data-bc-lines="" d="M7 4h8 M7 9h12 M7 14h7 M3 4v13q0 2 2 2h16m-3-3 3 3-3 3" />
                <path data-bc-right="" d="m9 6 6 6-6 6" />
                <path data-bc-down="" d="m6 9 6 6 6-6" />
              </svg>
            </span>
            <span data-bc-label="">{view.label}</span>
            <span data-bc-failed="" style={{ color: theme.colors.statusDanger }}>{view.failure}</span>
          </>
        )}
      </button>
      {showCard && <div data-bc-card="" style={{ borderLeftColor: theme.colors.border }}>{children}</div>}
      {feeds}
    </View>
  );
}

function ToolFeeds({ agentId, itemKey, theme, at }: {
  agentId: string; itemKey: string; theme: PluginTheme; at: number;
}) {
  const tokens = useThemeTokens(theme.colors, useEnhancerPreferences());
  return (
    <>
      <ChecklistFeed agentId={agentId} />
      <ReasoningFeed agentId={agentId} />
      <TimelineTailHub agentId={agentId} tokens={tokens} itemKey={itemKey} at={at} kind="tool" />
    </>
  );
}

function ToolDetails({ agentId, theme, calloutData, data, envelope, at, manual }: {
  agentId: string;
  theme: PluginTheme;
  calloutData: ToolCalloutData;
  data: LiveToolCallPayload;
  envelope: ReturnType<typeof parseSystemEnvelope>;
  at: number;
  manual: React.MutableRefObject<boolean | null>;
}) {
  const revealPath = useRpc(revealPathRpc);
  const toast = useOptionalToast();
  const cwd = useAgent(agentId, (agent) => agent.cwd);
  const workspaceId = useAgent(agentId, (agent) => agent.workspaceId);
  const preferences = useEnhancerPreferences();
  const tokens = useThemeTokens(theme.colors, preferences);
  useSelectionActions(tokens, preferences.selectionActions);
  usePointerGlow(preferences.pointerGlow);
  useFrostedGlass(preferences.frostedGlass);
  // Advisor notes open: a collapsed one says only "Advisor · 1 note".
  const isExpanded =
    calloutData.tool === "advisor" || toolCardStartsExpanded(calloutData, preferences, data);

  // Prefer Paseo's in-app file viewer (`paseo/file` on Paseo >=0.19) so remote,
  // mobile, and headless-daemon clients view files locally. Fall back to the
  // daemon shell reveal on older hosts and surface any failure via toast.
  const handleRevealPath = useCallback(
    (path: string) => {
      if (openInWorkspaceFilePanel(workspaceId, path, cwd)) return;
      void revealPath({ cwd: cwd ?? "", path, agentId })
        .then((result) => {
          if (result?.error) toast?.error(`Could not open ${path}: ${result.error}`);
        })
        .catch((error: unknown) => {
          const message = error instanceof Error ? error.message : String(error);
          toast?.error(`Could not open ${path}: ${message}`);
        });
    },
    [agentId, cwd, revealPath, toast, workspaceId],
  );

  // Only a read or write of an image asks the daemon for bytes; the hook
  // itself refuses every other path, so a code read costs no RPC.
  const imageFile = useImageFile(
    calloutData.tool === "read" || calloutData.tool === "write" ? calloutData.filePath : undefined,
    cwd,
  );

  // Telemetry is a status line, not a call: no header, no body, no disclosure.
  if (calloutData.tool === "status" && calloutData.telemetry) {
    return (
      <View {...surfaceProps(hostFontEscape, agentSurfaceProps(agentId))}>
        <StatusLine
          title={calloutData.title}
          data={calloutData.telemetry}
          status={calloutData.status}
          tokens={tokens}
        />
      </View>
    );
  }

  // A relayed `custom` message is not a tool call. When its text is an
  // envelope the plugin can read, the row draws the same standalone card an
  // `error` item uses. Text it cannot read falls through to the prose card
  // below, so an unknown custom type still shows its words.
  if (envelope) {
    return (
      <View {...surfaceProps(hostFontEscape, agentSurfaceProps(agentId))}>
        <SystemCard envelope={envelope} tokens={tokens} />
      </View>
    );
  }

  return (
    <View {...surfaceProps(hostFontEscape, pathContextProps(agentId, cwd, workspaceId) ?? {})}>
      <ToolCallout
        data={calloutData}
        tokens={tokens}
        defaultExpanded={manual.current ?? isExpanded}
        onExpansionChange={(open) => { manual.current = open; }}
        onRevealPath={handleRevealPath}
        imageFile={imageFile}
        startedAt={at}
      />
    </View>
  );
}

export function LiveReasoningRenderer({
  agentId,
  item,
  theme,
  layout,
  timestamp,
}: PluginTimelineItemProps<LiveReasoningPayload>) {
  const preferences = useEnhancerPreferences();
  const data = item.data;
  const manual = useRef<boolean | null>(null);
  const reasoningVisible = useReasoningRowVisible(
    agentId,
    data.key ?? reasoningKey(data.text),
    preferences.latestReasoningOnly && data.phase !== "streaming",
  );
  if (!reasoningVisible) return null;
  const at = timestamp.getTime();
  const itemKey = `reasoning:${at}`;
  const card = <ReasoningDetails agentId={agentId} theme={theme} data={data} manual={manual} />;
  if (Platform.OS === "web" && typeof document !== "undefined" && preferences.smartGrouping &&
      preferences.groupReasoning && !preferences.paseoToolFolding && data.phase === "complete" && data.text.trim()) {
    return (
      <ActivityRow agentId={agentId} theme={theme} compact={layout.compact} itemKey={itemKey}
        at={at} kind="reasoning">
        {card}
      </ActivityRow>
    );
  }
  return <>{card}<ToolFeeds agentId={agentId} itemKey={itemKey} theme={theme} at={at} /></>;
}

function ReasoningDetails({ agentId, theme, data, manual }: {
  agentId: string;
  theme: PluginTheme;
  data: LiveReasoningPayload;
  manual: React.MutableRefObject<boolean | null>;
}) {
  const preferences = useEnhancerPreferences();
  const tokens = useThemeTokens(theme.colors, preferences);
  useSelectionActions(tokens, preferences.selectionActions);
  usePointerGlow(preferences.pointerGlow);
  useFrostedGlass(preferences.frostedGlass);
  // The host owns the reveal cadence, so streamed reasoning animates the same
  // way it does in the native timeline instead of appearing in whole blocks.
  const revealed = useRevealedText(
    data.text || "",
    data.phase === "streaming" ? "streaming" : "complete",
  );

  const reasoningData: ReasoningTraceData = useMemo(() => {
    const rawText = revealed;
    // Split into paragraphs or steps if separated
    const paragraphs = rawText.split("\n\n").filter(Boolean);
    // No fabricated title: slicing the first 60 characters of the body cut
    // words in half and then repeated the same text underneath.
    // The final paragraph is the one still being written, so it reads as
    // active while streaming. That is what advances the timeline rail one
    // tick at a time instead of lighting the whole thing up at once.
    const streaming = data.phase === "streaming";
    const steps = paragraphs.map((p, idx) => ({
      id: `live-step-${idx}`,
      number: idx + 1,
      status:
        streaming && idx === paragraphs.length - 1 ? ("active" as const) : ("completed" as const),
      content: p,
    }));

    return {
      id: "live-reasoning",
      agentModel: "",
      durationMs: 0,
      totalTokens: Math.round(rawText.length / 4),
      status: data.phase === "streaming" ? "thinking" : "completed",
      steps:
        steps.length > 0
          ? steps
          : [
              {
                id: "step-1",
                number: 1,
                title: "Thought Process",
                status: "completed" as const,
                content: rawText,
              },
            ],
    };
  }, [data, revealed]);

  const hostAutoExpand = useHostAutoExpandReasoning();
  const defaultExpanded = reasoningStartsExpanded(preferences, hostAutoExpand);

  return (
    <View {...surfaceProps(hostFontEscape, agentSurfaceProps(agentId))}>
      <ReasoningTrace
        data={reasoningData}
        tokens={tokens}
        defaultExpanded={manual.current ?? defaultExpanded}
        onExpansionChange={(open) => { manual.current = open; }}
      />
    </View>
  );
}

/** Keeps cards visible unless the feed identifies a newer checklist for this agent. */
export function LiveTodoRenderer({
  agentId,
  item,
  theme,
}: PluginTimelineItemProps<LiveTodoPayload>) {
  const preferences = useEnhancerPreferences();
  const tokens = useThemeTokens(theme.colors, preferences);
  useSelectionActions(tokens, preferences.selectionActions);
  usePointerGlow(preferences.pointerGlow);
  useFrostedGlass(preferences.frostedGlass);
  const taskListData = useMemo(() => toTaskListData(item.data.items), [item.data.items]);
  const visible = useChecklistRowVisible(
    agentId,
    item.data.key,
    preferences.liveChecklist,
  );
  const checklistMarker = useChecklistRowMarker(item.data.key, visible && preferences.liveChecklist);
  if (!visible) return null;

  return (
    <View {...surfaceProps(hostFontEscape, agentSurfaceProps(agentId), checklistMarker)}>
      <TaskList data={taskListData} tokens={tokens} />
    </View>
  );
}

export interface LiveAssistantPayload {
  text: string;
}

/**
 * The assistant's own reply, drawn with the plugin's markdown renderer.
 *
 * The host's renderer carries a pipeline this plugin cannot import — mermaid,
 * images, its own file-path links — so `assistantMarkdown` exists to hand the
 * turn back when a reply needs any of that.
 */
export function LiveAssistantRenderer({
  agentId,
  item,
  theme,
  timestamp,
}: PluginTimelineItemProps<LiveAssistantPayload>) {
  const preferences = useEnhancerPreferences();
  const tokens = useThemeTokens(theme.colors, preferences);
  useSelectionActions(tokens, preferences.selectionActions);
  usePointerGlow(preferences.pointerGlow);
  useFrostedGlass(preferences.frostedGlass);
  // A markdown image with a relative path resolves against the agent's cwd.
  const cwd = useAgent(agentId, (agent) => agent.cwd);
  const workspaceId = useAgent(agentId, (agent) => agent.workspaceId);

  // Prefer Paseo's in-app file viewer (`paseo/file` on Paseo >=0.19) so remote,
  // mobile, and headless-daemon clients view files locally instead of opening
  // on the daemon machine. Fall back to daemon reveal on older hosts with toast
  // error reporting.
  const revealPath = useRpc(revealPathRpc);
  const toast = useOptionalToast();
  const revealFile = useCallback(
    (path: string) => {
      if (openInWorkspaceFilePanel(workspaceId, path, cwd)) return;
      void revealPath({ cwd: cwd ?? "", path, agentId })
        .then((result) => {
          if (result?.error) toast?.error(`Could not open ${path}: ${result.error}`);
        })
        .catch((error: unknown) => {
          const message = error instanceof Error ? error.message : String(error);
          toast?.error(`Could not open ${path}: ${message}`);
        });
    },
    [agentId, cwd, revealPath, toast, workspaceId],
  );


  // Replacing the reply costs the host's footer, which the stream layout hangs
  // off an `assistant_message` item that no longer exists. Rebuild it where the
  // host puts it: under the newest message, once, not under every reply.
  const itemKey = `assistant:${timestamp.getTime()}`;
  const isTail = useIsTimelineTail(agentId, itemKey);

  // Job results, IRC relays and reminders once arrived as replies, because an
  // unclaimed `custom` message used to be filed under this item kind. Current
  // hosts send them as synthetic tool calls instead (see `tool-call-data.ts`);
  // the parse stays for rows recorded by older hosts.
  const envelope = useMemo(() => parseSystemEnvelope(item.data.text), [item.data.text]);

  return (
    <View {...surfaceProps(hostFontEscape, pathContextProps(agentId, cwd, workspaceId) ?? {})}>
      {envelope ? (
        <SystemCard envelope={envelope} tokens={tokens} />
      ) : (
        <MarkdownView
          text={item.data.text}
          tokens={tokens}
          variant={preferences.markdownVariant}
          foldCodeAfter={preferences.codeFoldLimit}
          cwd={cwd}
          marks={preferences.markSyntax}
          onRevealFile={revealFile}
        />
      )}
      {isTail && !envelope ? (
        <AssistantFooter text={item.data.text} at={timestamp} tokens={tokens} />
      ) : null}
      <ChecklistFeed agentId={agentId} />
      <ReasoningFeed agentId={agentId} />
      <TimelineTailHub
        agentId={agentId}
        tokens={tokens}
        itemKey={itemKey}
        at={timestamp.getTime()}
        kind="reply"
      />
    </View>
  );
}

/**
 * The host draws a `notification` or `error` item as bare text with an icon,
 * which reads as a different product beside the plugin's callouts. Both carry
 * only a level and a message, so the card is a badge plus that message.
 */
export function LiveNoticeRenderer({ agentId, item, theme }: PluginTimelineItemProps<LiveNoticePayload>) {
  const preferences = useEnhancerPreferences();
  const tokens = useThemeTokens(theme.colors, preferences);
  useSelectionActions(tokens, preferences.selectionActions);
  usePointerGlow(preferences.pointerGlow);
  useFrostedGlass(preferences.frostedGlass);
  const data = item.data;
  const level = data.level === "warning" || data.level === "error" ? data.level : "info";

  const noticeData: NoticeCalloutData = useMemo(
    () => ({
      id: `notice-${data.message.length}-${level}`,
      level,
      message: data.message,
      ...(data.fatal ? { fatal: true } : {}),
    }),
    [data.message, data.fatal, level],
  );

  return (
    <View {...surfaceProps(hostFontEscape, agentSurfaceProps(agentId))}>
      <NoticeCallout data={noticeData} tokens={tokens} />
    </View>
  );
}

export interface LiveUserMessagePayload {
  text: string;
  images?: string[];
  /** The host's own id for this message, when the provider gave one. */
  messageId?: string;
  /** Client-assigned id before provider confirmation, used to hydrate images. */
  clientMessageId?: string;
}

/**
 * Usage is reported on the agent, not on the timeline item, so it is read from
 * the live agent handle while the turn runs and frozen once the agent leaves
 * `running`. A turn this client never observed live has no recoverable usage,
 * so its footer is omitted rather than filled with the current session total.
 */
const LIVE_WINDOW_MS = 5 * 60 * 1000;
const FRESH_PROMPT_POP_WINDOW_MS = 5_000;
const MAX_POPPED_PROMPT_KEYS = 400;
const poppedPromptKeys = new Set<string>();

/**
 * Decides whether a prompt bubble should play the composer-launch pop-in on
 * mount. Only freshly sent prompts qualify, and each key is recorded so scroll
 * virtualization or re-renders never replay the entrance.
 */
export function shouldPopPrompt(
  key: string,
  timestampMs: number,
  enabled: boolean,
  now = Date.now(),
): boolean {
  if (!enabled) return false;
  if (poppedPromptKeys.has(key)) return false;
  const ageMs = now - timestampMs;
  if (ageMs < -5_000 || ageMs > FRESH_PROMPT_POP_WINDOW_MS) return false;
  if (poppedPromptKeys.size >= MAX_POPPED_PROMPT_KEYS) {
    const oldest = poppedPromptKeys.values().next().value;
    if (oldest !== undefined) poppedPromptKeys.delete(oldest);
  }
  poppedPromptKeys.add(key);
  return true;
}

export function LiveUserMessageRenderer({
  item,
  theme,
  agentId,
  timestamp,
}: PluginTimelineItemProps<LiveUserMessagePayload>) {
  const preferences = useEnhancerPreferences();
  const tokens = useThemeTokens(theme.colors, preferences);
  useSelectionActions(tokens, preferences.selectionActions);
  usePointerGlow(preferences.pointerGlow);
  useFrostedGlass(preferences.frostedGlass);
  const paseo = usePaseo();
  const handle = useMemo(() => paseo.agents.ref(agentId), [paseo, agentId]);

  // Decided once, on mount: a replayed turn must not borrow later figures.
  const observedLive = useMemo(
    () => Date.now() - timestamp.getTime() < LIVE_WINDOW_MS,
    [timestamp],
  );
  const promptKey = `${agentId}:${item.data.messageId ?? item.data.clientMessageId ?? timestamp.getTime()}`;
  const animateEntrance = useMemo(
    () => shouldPopPrompt(promptKey, timestamp.getTime(), preferences.promptPopIn),
    // Evaluate once on mount for this prompt key.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [promptKey],
  );

  const snapshot = useAgent(agentId, (agent) => ({
    status: agent.status,
    updatedAt: agent.updatedAt,
    cwd: agent.cwd,
  }));
  const running = snapshot?.status === "running";
  const hydratedImages = useHydratedPromptImages(
    agentId,
    {
      text: item.data.text,
      timestampMs: timestamp.getTime(),
      messageId: item.data.messageId,
      clientMessageId: item.data.clientMessageId,
    },
    item.data.images,
    snapshot?.cwd,
  );

  const [usage, setUsage] = useState<TurnUsage | null>(null);
  const [frozen, setFrozen] = useState(false);

  useEffect(() => {
    if (!observedLive || frozen) return;
    let cancelled = false;
    handle
      .refresh()
      .then((result) => {
        if (cancelled || !result) return;
        const next = result.agent.lastUsage;
        if (next) setUsage(next);
        // The turn has settled, so this reading is final.
        if (next && !running) setFrozen(true);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [handle, observedLive, frozen, running, snapshot?.updatedAt]);

  // The same envelopes reach this item kind on some hosts and on history
  // replay. A job result is not something the user said, so it never takes the
  // user bubble.
  const envelope = useMemo(() => parseSystemEnvelope(item.data.text), [item.data.text]);

  return (
    <View {...surfaceProps(hostFontEscape, agentSurfaceProps(agentId), promptRowAnchor(item.data.messageId))}>
      {envelope ? (
        <SystemCard envelope={envelope} tokens={tokens} />
      ) : (
        <UserMessage
          text={item.data.text}
          images={hydratedImages}
          timestamp={timestamp}
          tokens={tokens}
          usage={observedLive ? usage : null}
          pending={running && !frozen}
          foldAfterLines={preferences.promptFoldLimit}
          markdown={preferences.userMarkdown}
          variant={preferences.userBubbleVariant}
          animateEntrance={animateEntrance}
        />
      )}
      <ChecklistFeed agentId={agentId} />
      <ReasoningFeed agentId={agentId} />
      <TimelineTailHub
        agentId={agentId}
        tokens={tokens}
        itemKey={`prompt:${timestamp.getTime()}`}
        at={timestamp.getTime()}
        kind="tool"
      />
    </View>
  );
}
