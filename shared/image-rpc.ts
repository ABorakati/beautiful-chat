import { defineRpc } from "@getpaseo/plugin";
import { z } from "zod";

/**
 * Describes an image file so the chat can show it.
 *
 * A read of a `.png` arrives as a tool call whose `code` is the reader's
 * placeholder text, because the bytes never travel through the timeline. The
 * client cannot reach the filesystem, so the daemon side checks the file and
 * returns a `file://` URI plus the pixel size read out of the file's own
 * header and the file size. The host reads the file itself from that URI.
 *
 * `uri` is null whenever the file cannot be shown (missing, too large, not an
 * image) and `error` says which.
 */
export const imageRpc = defineRpc({
  // The host accepts lower-case, dotted RPC names only.
  name: "file.image",
  input: z.object({
    cwd: z.string(),
    path: z.string(),
    /** Also return the file itself, for native image views that cannot open the daemon's URI. */
    inline: z.boolean().optional(),
  }),
  output: z.object({
    uri: z.string().nullable(),
    mime: z.string().nullable(),
    width: z.number().nullable(),
    height: z.number().nullable(),
    bytes: z.number().nullable(),
    error: z.string().nullable(),
    data: z.string().optional(),
  }),
});
