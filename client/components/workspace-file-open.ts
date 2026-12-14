import type { PluginClientContext } from "@getpaseo/plugin/client";
import { useToast } from "@getpaseo/plugin/client/ui";
import { normalizeOpenPath } from "../../shared/path-open-policy";

/** Subset of Paseo >=0.19 `PluginWorkspaceLayout` used for in-app file viewing. */
interface WorkspaceLayoutLike {
  open(
    target: {
      panelId: string;
      params?: Readonly<Record<string, string | number | undefined>>;
    },
    options?: {
      placement?: { type: "beside" } | { type: "focused" } | { type: "explorer" };
    },
  ): unknown;
}

type ClientWithWorkspaceLayout = PluginClientContext & {
  workspaceLayout?: (workspaceId: string) => WorkspaceLayoutLike;
};

let activeClient: ClientWithWorkspaceLayout | null = null;

/** Registers the Paseo client so renderers and the path menu can open files in-app. */
export function installWorkspaceFileClient(client: PluginClientContext): () => void {
  activeClient = client as ClientWithWorkspaceLayout;
  return () => {
    if (activeClient === client) activeClient = null;
  };
}

/** True when the running Paseo host exposes `workspaceLayout` (Paseo >=0.19). */
export function canOpenInWorkspaceFilePanel(
  client: ClientWithWorkspaceLayout | null = activeClient,
): boolean {
  return Boolean(client && typeof client.workspaceLayout === "function");
}

export interface ParsedPathSelector {
  path: string;
  lineStart?: number;
  lineEnd?: number;
}

const LINE_HASH_RE = /#L(\d+)(?:-L?(\d+))?$/;
const LINE_COLON_RE = /:(\d+)(?::\d+)?(?:-(\d+)(?::\d+)?)?$/;

/**
 * Splits a path and any trailing line/range selector (`:42`, `:42:3`,
 * `:10-20`, `#L10`, `#L10-L20`). Leaves Windows drive colons (`C:\...`)
 * untouched because the selector requires digits immediately after `:`.
 */
export function parsePathLineSelector(raw: string): ParsedPathSelector {
  const trimmed = raw.trim();
  const hashMatch = LINE_HASH_RE.exec(trimmed);
  if (hashMatch !== null) {
    const path = trimmed.slice(0, hashMatch.index);
    const start = Number(hashMatch[1]);
    const end = hashMatch[2] ? Number(hashMatch[2]) : undefined;
    return withValidRange(path, start, end);
  }
  const colonMatch = LINE_COLON_RE.exec(trimmed);
  if (colonMatch !== null && colonMatch.index > 0) {
    const path = trimmed.slice(0, colonMatch.index);
    const start = Number(colonMatch[1]);
    const end = colonMatch[2] ? Number(colonMatch[2]) : undefined;
    return withValidRange(path, start, end);
  }
  return { path: trimmed };
}

function withValidRange(path: string, start: number, end?: number): ParsedPathSelector {
  if (!Number.isInteger(start) || start < 1) return { path };
  if (end !== undefined && Number.isInteger(end) && end >= start) {
    return { path, lineStart: start, lineEnd: end };
  }
  return { path, lineStart: start };
}

function isAbsolutePath(path: string): boolean {
  return /^(?:[A-Za-z]:[\\/]|\\\\|\/)/.test(path);
}

function normalizeSlashes(path: string): string {
  return path.replace(/\\/g, "/");
}

/**
 * Converts a workspace path into a clean relative path without `..` for
 * `paseo/files` (`{ reveal }`). Returns null when the path lies outside `cwd`
 * or cannot be represented as a clean relative path.
 */
export function toWorkspaceRelativePath(rawPath: string, cwd?: string | null): string | null {
  const { path } = parsePathLineSelector(rawPath);
  if (!path || path.startsWith("~")) return null;
  const normalized = normalizeOpenPath(path);
  if (!normalized) return null;

  if (!isAbsolutePath(normalized)) {
    const rel = normalizeSlashes(normalized).replace(/^\/+/, "");
    if (!rel || rel === "." || rel === ".." || rel.startsWith("../")) return null;
    return rel;
  }

  if (!cwd) return null;
  const normCwd = normalizeSlashes(normalizeOpenPath(cwd)).replace(/\/+$/, "");
  const normTarget = normalizeSlashes(normalized);
  const windows = /^[A-Za-z]:\//.test(normCwd);
  const lhs = windows ? normTarget.toLowerCase() : normTarget;
  const rhs = windows ? normCwd.toLowerCase() : normCwd;
  if (!lhs.startsWith(`${rhs}/`)) return null;
  const rel = normTarget.slice(normCwd.length + 1).replace(/^\/+/, "");
  if (!rel || rel.startsWith("../")) return null;
  return rel;
}

/**
 * Opens `rawPath` inside Paseo's in-app file viewer (`paseo/file`) so remote,
 * mobile, and headless-daemon clients view the file locally in Paseo rather
 * than launching an OS app on the daemon machine.
 *
 * Returns true when opened in-app, false when unavailable so callers can fall
 * back to daemon-side reveal.
 */
export function openInWorkspaceFilePanel(
  workspaceId: string | null | undefined,
  rawPath: string,
  cwd?: string | null,
  client: ClientWithWorkspaceLayout | null = activeClient,
): boolean {
  if (!workspaceId || !client || typeof client.workspaceLayout !== "function") return false;
  const { path, lineStart, lineEnd } = parsePathLineSelector(rawPath);
  if (!path || path.startsWith("~")) return false;
  // Prefer workspace-relative path when inside cwd, otherwise pass normalized path.
  const relative = toWorkspaceRelativePath(path, cwd);
  const targetPath = relative ?? normalizeOpenPath(path);
  if (!targetPath) return false;
  try {
    const layout = client.workspaceLayout(workspaceId);
    layout.open(
      {
        panelId: "paseo/file",
        params: {
          path: targetPath,
          ...(lineStart !== undefined ? { lineStart } : {}),
          ...(lineEnd !== undefined ? { lineEnd } : {}),
        },
      },
      { placement: { type: "beside" } },
    );
    return true;
  } catch {
    return false;
  }
}

/**
 * Reveals `rawPath` inside Paseo's in-app Explorer file tree (`paseo/files`).
 * Returns false if the path is outside the workspace or the host lacks
 * `workspaceLayout`.
 */
export function revealInWorkspaceFilesPanel(
  workspaceId: string | null | undefined,
  rawPath: string,
  cwd?: string | null,
  client: ClientWithWorkspaceLayout | null = activeClient,
): boolean {
  if (!workspaceId || !client || typeof client.workspaceLayout !== "function") return false;
  const reveal = toWorkspaceRelativePath(rawPath, cwd);
  if (!reveal) return false;
  try {
    const layout = client.workspaceLayout(workspaceId);
    layout.open(
      { panelId: "paseo/files", params: { reveal } },
      { placement: { type: "explorer" } },
    );
    return true;
  } catch {
    return false;
  }
}

/** Safe wrapper around Paseo's `useToast` so headless/test renders never throw. */
export function useOptionalToast(): { error: (message: string) => void } | null {
  try {
    if (typeof useToast === "function") return useToast();
  } catch {
    // Host toast provider unavailable (e.g. unit test harness).
  }
  return null;
}
