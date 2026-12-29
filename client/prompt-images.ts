const IMAGE_URI = /^(?:data:image\/|blob:|file:\/\/)/i;
const IMAGE_URL = /^https?:\/\/\S+\.(?:png|jpe?g|gif|webp|avif|bmp|svg)(?:\?\S*)?$/i;

/** Keys that announce an attachment even when its payload is shaped oddly. */
const ATTACHMENT_KEYS = new Set(["images", "attachments", "content", "blocks", "parts"]);
/** Keys where every entry must resolve to a renderable image URI. */
const STRICT_ATTACHMENT_KEYS = new Set(["images", "attachments"]);

export interface PromptImages {
  /** Every image source Paseo's markdown renderer can draw. */
  readonly uris: string[];
  /**
   * True when the message clearly carries an attachment that could not be
   * turned into a URI (including `hasAttachments: true` or non-image file
   * attachments alongside images). The caller must then leave the item to the
   * host rather than render a prompt with the attachment missing.
   */
  readonly hasUnrenderable: boolean;
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

/**
 * Collects image sources from a user message.
 *
 * The timeline item's declared type carries only `text`, yet a pasted image
 * or file attachment plainly reaches the host, so the payload is inspected
 * structurally instead of against a field list that would silently miss a
 * rename. Anything that reads as an image source is taken; `hasAttachments:
 * true` or any attachment entry that does not yield an image URI is reported
 * as unrenderable so interception can be declined and the host's own bubble
 * renders the message intact.
 */
export function extractPromptImages(item: unknown): PromptImages {
  const uris: string[] = [];
  let unrenderable = false;

  const root = asRecord(item);
  if (root?.hasAttachments === true) {
    unrenderable = true;
  }

  const visit = (value: unknown, depth: number, strictEntry: boolean): boolean => {
    if (depth > 4 || value === null || value === undefined) return false;

    if (typeof value === "string") {
      if (IMAGE_URI.test(value) || IMAGE_URL.test(value)) {
        uris.push(value);
        return true;
      }
      return false;
    }

    if (Array.isArray(value)) {
      let foundAny = false;
      for (const entry of value) {
        const entryFound = visit(entry, depth + 1, strictEntry);
        if (entryFound) foundAny = true;
        else if (strictEntry) unrenderable = true;
      }
      return foundAny;
    }

    const record = asRecord(value);
    if (!record) return false;

    // A base64 payload plus its mime type is an image even though neither
    // field is a URI on its own.
    const mime = record.mimeType ?? record.mediaType ?? record.type;
    const data = record.data ?? record.base64;
    if (
      typeof mime === "string" &&
      mime.startsWith("image/") &&
      typeof data === "string" &&
      data.length > 0
    ) {
      uris.push(data.startsWith("data:") ? data : `data:${mime};base64,${data}`);
      return true;
    }

    // Paseo >=0.23 passes uploads as `{ mimeType, path }`, with `path` empty right
    // after sending. The live bubble loads those from the daemon timeline.
    if (typeof mime === "string" && mime.startsWith("image/") && typeof record.path === "string") {
      return true;
    }

    let foundAny = false;
    for (const [key, nested] of Object.entries(record)) {
      if (key === "text") continue;
      const isAttachmentKey = ATTACHMENT_KEYS.has(key);
      const isStrictKey = STRICT_ATTACHMENT_KEYS.has(key);
      const nestedFound = visit(nested, depth + 1, isStrictKey);
      if (nestedFound) foundAny = true;
      if (
        isAttachmentKey &&
        !isStrictKey &&
        ((Array.isArray(nested) && nested.length > 0) || asRecord(nested)) &&
        !nestedFound
      ) {
        unrenderable = true;
      } else if (isStrictKey && asRecord(nested) && !nestedFound) {
        unrenderable = true;
      }
    }
    if (record.type === "image" && !foundAny) unrenderable = true;
    return foundAny;
  };

  visit(item, 0, false);

  const unique = [...new Set(uris)];
  return { uris: unique, hasUnrenderable: unrenderable };
}
