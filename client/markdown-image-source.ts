/**
 * One CommonMark image, `![alt](<uri>)`, safe for any alt text and source.
 *
 * Paseo's own markdown renderer is the only route to its image viewer, so
 * every image the plugin draws goes through it as markdown. The source sits in
 * the angle-bracket form, where spaces and parentheses are legal. What can
 * still end the destination early is `>`, a line break, or a backslash that
 * would escape the closing `>`, so those are percent-encoded.
 */
export function markdownImage(uri: string, alt: string): string {
  const label = alt.replace(/[\r\n]+/g, " ").replace(/[\\[\]]/g, "\\$&");
  const destination = uri.replace(/[<>\\\r\n]/g, (char) =>
    `%${char.charCodeAt(0).toString(16).toUpperCase().padStart(2, "0")}`,
  );
  return `![${label}](<${destination}>)`;
}
