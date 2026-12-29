import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { Platform } from "react-native";
import { usePaseo, useRpc } from "@getpaseo/plugin/client";
import type { PluginPaseoApi } from "@getpaseo/plugin/client";

type PaseoApi = PluginPaseoApi;
type PaseoAgentTimelineSubscription = ReturnType<
  ReturnType<PluginPaseoApi["agents"]["ref"]>["timeline"]["subscribe"]
>;
import { imageRpc } from "../../shared/image-rpc";
import { extractPromptImages } from "../prompt-images";

export interface PromptImageSource {
  /** Renderable URI (`data:`, `https:`, `blob:`) when already available. */
  uri?: string;
  /** Daemon filesystem path (`UploadedImage.path`) to load via `file.image` RPC. */
  path?: string;
}

export interface PromptImageEntry {
  at: number;
  seq?: number;
  text: string;
  messageId?: string;
  clientMessageId?: string;
  sources: PromptImageSource[];
}

export interface PromptImageSnapshot {
  entries: PromptImageEntry[];
}

interface Feed {
  users: number;
  snapshot?: PromptImageSnapshot;
  stop: () => void;
}

const feeds = new Map<string, Feed>();
const listeners = new Set<() => void>();
let notifyQueued = false;

const DIRECT_URI_RE = /^(?:data:image\/|blob:|https?:\/\/)/i;
const MAX_IMAGE_CACHE = 64;
const resolvedImageCache = new Map<string, string>();
const MATCH_TIME_WINDOW_MS = 15_000;

export interface PromptImageSize {
  width: number;
  height: number;
  /** The image as a `data:` URI, on iOS and Android only. */
  data?: string;
}

/** Pixel sizes of loaded images by URI, so a bubble can fit its thumbnails. */
const imageSizes = new Map<string, PromptImageSize>();

export function promptImageSize(uri: string): PromptImageSize | undefined {
  return imageSizes.get(uri);
}

function cachePut(key: string, uri: string): void {
  if (resolvedImageCache.has(key)) resolvedImageCache.delete(key);
  resolvedImageCache.set(key, uri);
  if (resolvedImageCache.size > MAX_IMAGE_CACHE) {
    const oldest = resolvedImageCache.keys().next().value;
    if (oldest !== undefined) {
      imageSizes.delete(resolvedImageCache.get(oldest)!);
      resolvedImageCache.delete(oldest);
    }
  }
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function notify(): void {
  if (notifyQueued) return;
  notifyQueued = true;
  queueMicrotask(() => {
    notifyQueued = false;
    for (const listener of listeners) listener();
  });
}

/**
 * Extracts image paths and direct URIs from a canonical daemon `user_message`
 * item (`images?: UploadedImage[]`, added in Paseo 0.20/0.21).
 */
export function extractDaemonUserImages(item: unknown): PromptImageSource[] {
  if (!item || typeof item !== "object") return [];
  const record = item as Record<string, unknown>;
  const sources: PromptImageSource[] = [];
  const seen = new Set<string>();

  const addSource = (source: PromptImageSource) => {
    const key = source.uri ? `u:${source.uri}` : source.path ? `p:${source.path}` : "";
    if (!key || seen.has(key)) return;
    seen.add(key);
    sources.push(source);
  };

  if (Array.isArray(record.images)) {
    for (const raw of record.images) {
      if (typeof raw === "string" && raw.trim()) {
        const trimmed = raw.trim();
        addSource(DIRECT_URI_RE.test(trimmed) ? { uri: trimmed } : { path: trimmed });
        continue;
      }
      if (!raw || typeof raw !== "object") continue;
      const img = raw as Record<string, unknown>;
      if (typeof img.path === "string" && img.path.trim()) {
        addSource({ path: img.path.trim() });
        continue;
      }
      if (typeof img.uri === "string" && img.uri.trim()) {
        addSource({ uri: img.uri.trim() });
      }
    }
  }

  // Also preserve any inline data:/http(s) URIs if a host passes them directly.
  for (const uri of extractPromptImages(item).uris) {
    if (DIRECT_URI_RE.test(uri)) addSource({ uri });
  }

  return sources;
}

export interface PromptImageLookup {
  text: string;
  timestampMs: number;
  messageId?: string;
  clientMessageId?: string;
}

/**
 * Matches a rendered user prompt bubble to its canonical daemon timeline item:
 * 1. Exact `messageId`
 * 2. Exact `clientMessageId`
 * 3. Identical `text` with closest timestamp within `MATCH_TIME_WINDOW_MS`
 */
export function findPromptImagesForMessage(
  snapshot: PromptImageSnapshot | undefined,
  lookup: PromptImageLookup,
): PromptImageSource[] {
  if (!snapshot || snapshot.entries.length === 0) return [];

  if (lookup.messageId) {
    const byId = snapshot.entries.find((entry) => entry.messageId === lookup.messageId);
    if (byId) return byId.sources;
  }

  if (lookup.clientMessageId) {
    const byClientId = snapshot.entries.find(
      (entry) => entry.clientMessageId === lookup.clientMessageId,
    );
    if (byClientId) return byClientId.sources;
  }

  let best: PromptImageEntry | undefined;
  let bestDelta = Infinity;
  for (const entry of snapshot.entries) {
    if (entry.text !== lookup.text) continue;
    const delta = Math.abs(entry.at - lookup.timestampMs);
    if (delta <= MATCH_TIME_WINDOW_MS && delta < bestDelta) {
      best = entry;
      bestDelta = delta;
    }
  }
  return best ? best.sources : [];
}

const PAGE = 200;
const MAX_PAGES = 5;

type DaemonItem = {
  type: string;
  text?: unknown;
  messageId?: unknown;
  clientMessageId?: unknown;
  images?: unknown;
};

type NoteItem = (item: DaemonItem, timestamp: string, seq?: number) => void;

async function backfill(
  paseo: PaseoApi,
  agentId: string,
  live: () => boolean,
  note: NoteItem,
): Promise<void> {
  const timeline = paseo.agents.ref(agentId).timeline;
  let page = await timeline.refetch({ direction: "tail", limit: PAGE });
  for (let pages = 1; live(); pages++) {
    for (const entry of page.entries) {
      note(entry.item as DaemonItem, entry.timestamp, entry.seqEnd);
    }
    if (!page.hasOlder || !page.startCursor || pages >= MAX_PAGES) return;
    page = await timeline.refetch({ direction: "before", cursor: page.startCursor, limit: PAGE });
  }
}

/** Shares one canonical timeline observation per agent for prompt image metadata. */
function acquireFeed(paseo: PaseoApi, agentId: string): () => void {
  let feed = feeds.get(agentId);
  if (!feed) {
    const timeline = paseo.agents.ref(agentId).timeline;
    const created: Feed = { users: 0, stop: () => {} };
    feeds.set(agentId, created);
    let live = true;
    let attempt = 0;
    let retryDelay = 500;
    let retry: NodeJS.Timeout | undefined;
    let release: PaseoAgentTimelineSubscription | undefined;

    const connect = () => {
      retry = undefined;
      const current = ++attempt;
      const active = () => live && attempt === current;
      const entries = new Map<number | string, PromptImageEntry>();
      let ready = false;
      let scan = 0;

      const publish = () => {
        created.snapshot = { entries: [...entries.values()] };
        notify();
      };

      const note: NoteItem = (item, timestamp, seq) => {
        if (!active() || item.type !== "user_message") return;
        const sources = extractDaemonUserImages(item);
        if (sources.length === 0) return;
        const at = Date.parse(timestamp);
        if (!Number.isFinite(at)) return;
        const messageId = typeof item.messageId === "string" ? item.messageId : undefined;
        const clientMessageId =
          typeof item.clientMessageId === "string" ? item.clientMessageId : undefined;
        const text = typeof item.text === "string" ? item.text : "";
        const id = seq ?? messageId ?? clientMessageId ?? `${at}:${text.slice(0, 32)}`;
        entries.set(id, { at, seq, text, messageId, clientMessageId, sources });
        publish();
      };

      const fail = () => {
        if (!active()) return;
        attempt += 1;
        release?.();
        release = undefined;
        retry = setTimeout(connect, retryDelay);
        retryDelay = Math.min(retryDelay * 2, 10_000);
      };

      const rescan = () => {
        const currentScan = ++scan;
        entries.clear();
        if (!ready) return;
        void backfill(paseo, agentId, () => active() && scan === currentScan, note)
          .then(() => {
            if (!active() || scan !== currentScan) return;
            retryDelay = 500;
            publish();
          })
          .catch(() => {
            if (scan === currentScan) fail();
          });
      };

      try {
        const observation = timeline.subscribe((event) => {
          if (!active()) return;
          if (event.event.type === "error") {
            fail();
          } else if (
            event.event.type === "replacement" ||
            event.event.type === "subscription_restored"
          ) {
            rescan();
          } else if (event.event.type === "timeline" && "timestamp" in event) {
            note(event.event.item as DaemonItem, event.timestamp, event.seq);
          }
        });
        if (!active()) {
          observation();
          void observation.ready.catch(() => {});
        } else {
          release = observation;
          void observation.ready
            .then(() => {
              if (!active()) return;
              ready = true;
              rescan();
            })
            .catch(fail);
        }
      } catch {
        fail();
      }
    };

    created.stop = () => {
      live = false;
      attempt += 1;
      clearTimeout(retry);
      release?.();
    };
    feed = created;
    connect();
  }
  feed.users += 1;
  const owned = feed;
  return () => {
    owned.users -= 1;
    if (owned.users > 0) return;
    owned.stop();
    feeds.delete(agentId);
  };
}

/**
 * Hydrates pasted prompt images from the agent's canonical daemon timeline
 * (`UploadedImage[]`, Paseo >=0.20) and loads their local daemon paths via
 * `file.image` RPC so enhanced prompt bubbles keep pasted screenshots visible.
 */
export function useHydratedPromptImages(
  agentId: string,
  lookup: PromptImageLookup,
  initialImages: string[] | undefined,
  cwd: string | null | undefined,
): string[] | undefined {
  const paseo = usePaseo();
  const loadImage = useRpc(imageRpc);
  const hasInitial = Boolean(initialImages && initialImages.length > 0);

  useEffect(
    () => (hasInitial ? undefined : acquireFeed(paseo, agentId)),
    [hasInitial, paseo, agentId],
  );

  const readSnapshot = useCallback(() => feeds.get(agentId)?.snapshot, [agentId]);
  const snapshot = useSyncExternalStore(subscribe, readSnapshot, readSnapshot);

  const sources = useMemo(
    () => (hasInitial ? [] : findPromptImagesForMessage(snapshot, lookup)),
    [hasInitial, snapshot, lookup.messageId, lookup.clientMessageId, lookup.text, lookup.timestampMs],
  );

  const sourceKey = useMemo(
    () => sources.map((s) => s.uri ?? s.path ?? "").join("\0"),
    [sources],
  );

  const [resolved, setResolved] = useState<string[]>([]);

  useEffect(() => {
    if (hasInitial || sources.length === 0) {
      setResolved([]);
      return;
    }

    let cancelled = false;
    const immediate: Array<string | null> = sources.map((source) => {
      if (source.uri) return source.uri;
      if (!source.path) return null;
      return resolvedImageCache.get(`${cwd ?? ""}\0${source.path}`) ?? null;
    });

    const readyNow = immediate.filter((u): u is string => u !== null);
    if (readyNow.length > 0) setResolved(readyNow);
    if (immediate.every((u) => u !== null)) return;

    void Promise.all(
      sources.map(async (source, idx) => {
        if (immediate[idx]) return immediate[idx];
        if (!source.path) return null;
        const cacheKey = `${cwd ?? ""}\0${source.path}`;
        try {
          const result = await loadImage({
            cwd: cwd ?? "",
            path: source.path,
            inline: Platform.OS !== "web",
          });
          if (result.uri) {
            if (result.width && result.height) {
              imageSizes.set(result.uri, {
                width: result.width,
                height: result.height,
                data: result.data,
              });
            }
            cachePut(cacheKey, result.uri);
            return result.uri;
          }
        } catch {
          // Unreadable upload: omit rather than breaking the bubble.
        }
        return null;
      }),
    ).then((uris) => {
      if (cancelled) return;
      const valid = uris.filter((u): u is string => u !== null);
      setResolved(valid);
    });

    return () => {
      cancelled = true;
    };
  }, [hasInitial, sourceKey, cwd, loadImage]);

  if (hasInitial) return initialImages;
  return resolved.length > 0 ? resolved : undefined;
}
