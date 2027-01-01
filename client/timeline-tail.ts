import { useCallback, useSyncExternalStore } from "react";

/**
 * The newest plugin item for each agent.
 *
 * The host gives a renderer no row position. Each item reports its timestamp,
 * and the newest item owns the tail. Separate tails keep cards in each chat.
 */
interface Tail {
  key: string;
  at: number;
}

const tails = new Map<string, Tail>();
type Listener = () => void;
const listeners = new Map<string, Map<string, Set<Listener>>>();

function publish(agentId: string, key: string): void {
  const subscribers = listeners.get(agentId)?.get(key);
  if (!subscribers) return;
  for (const listener of subscribers) listener();
}

/** Records an arrival. A later arrival owns the tail. Ties keep the current item. */
export function noteTimelineItem(agentId: string, key: string, at: number): void {
  const tail = tails.get(agentId);
  if (tail && (at < tail.at || (at === tail.at && key !== tail.key))) return;
  if (tail && tail.key === key && tail.at === at) return;
  tails.set(agentId, { key, at });
  // A newer timestamp for the same row advances the cutoff without changing
  // any boolean snapshot. Only a change of owner needs to wake readers.
  if (tail?.key === key) return;
  if (tail) publish(agentId, tail.key);
  publish(agentId, key);
}

function subscribe(agentId: string, key: string, listener: Listener): () => void {
  let rows = listeners.get(agentId);
  if (!rows) {
    rows = new Map();
    listeners.set(agentId, rows);
  }
  let subscribers = rows.get(key);
  if (!subscribers) {
    subscribers = new Set();
    rows.set(key, subscribers);
  }
  subscribers.add(listener);
  return () => {
    if (!subscribers.delete(listener) || subscribers.size) return;
    rows.delete(key);
    if (!rows.size) listeners.delete(agentId);
  };
}

/** True while this item is the newest plugin item for `agentId`. */
export function useIsTimelineTail(agentId: string, key: string): boolean {
  const subscribeToRow = useCallback(
    (listener: Listener) => subscribe(agentId, key, listener),
    [agentId, key],
  );
  const getSnapshot = useCallback(() => tails.get(agentId)?.key === key, [agentId, key]);
  return useSyncExternalStore(subscribeToRow, getSnapshot, getSnapshot);
}
