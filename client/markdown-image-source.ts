/**
 * One CommonMark image, `![alt](uri)`, safe for any alt text and source.
 *
 * Paseo's own markdown renderer is the only route to its image viewer, so
 * every image the plugin draws goes through it as markdown. A source with no
 * space, parenthesis, `<`, `>`, backslash, `&` or control character is written
 * bare. Any other goes in the angle-bracket form, where spaces and parentheses
 * are legal; `<`, `>`, backslash and control characters are percent-encoded
 * there and `&` is backslash-escaped.
 */
export function markdownImage(uri: string, alt: string): string {
  // No `<` in the source lets the host skip its HTML pass, which costs seconds on a large data URI.
  const label = alt
    .replace(/[\r\n]+/g, " ")
    .replace(/[!-/:-;=-@[-`{-~]/g, "\\$&")
    .replace(/</g, "&lt;");
  if (/^[^\s()<>\\&\x00-\x1f\x7f]+$/.test(uri)) return `![${label}](${uri})`;
  const destination = uri
    .replace(/[<>\\\x00-\x1f\x7f]/g, (char) =>
      `%${char.charCodeAt(0).toString(16).toUpperCase().padStart(2, "0")}`,
    )
    .replace(/&/g, "\\&");
  return `![${label}](<${destination}>)`;
}
