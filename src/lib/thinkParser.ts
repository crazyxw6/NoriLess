/**
 * Incrementally separates `<think>...</think>` segments from visible reply text.
 * Handles partial tags at the end of a streaming chunk smoothly.
 */
export function splitThinkTags(raw: string): { reasoning: string; content: string; inThink: boolean } {
  const openTag = '<think>';
  const closeTag = '</think>';

  let reasoning = '';
  let content = '';
  let cursor = 0;
  let inThink = false;

  while (cursor < raw.length) {
    if (!inThink) {
      const openIdx = raw.indexOf(openTag, cursor);
      if (openIdx === -1) {
        // Hold back a potential partial `<think>` prefix at the very end
        const partialLen = getPartialTagSuffixLength(raw.slice(cursor), openTag);
        content += raw.slice(cursor, raw.length - partialLen);
        break;
      }
      content += raw.slice(cursor, openIdx);
      cursor = openIdx + openTag.length;
      inThink = true;
    } else {
      const closeIdx = raw.indexOf(closeTag, cursor);
      if (closeIdx === -1) {
        const partialLen = getPartialTagSuffixLength(raw.slice(cursor), closeTag);
        reasoning += raw.slice(cursor, raw.length - partialLen);
        break;
      }
      reasoning += raw.slice(cursor, closeIdx);
      cursor = closeIdx + closeTag.length;
      inThink = false;
    }
  }

  return {
    reasoning: reasoning.trim(),
    content: content.replace(/^\s+/, ''),
    inThink,
  };
}

function getPartialTagSuffixLength(text: string, tag: string): number {
  const maxCheck = Math.min(text.length, tag.length - 1);
  for (let len = maxCheck; len >= 1; len -= 1) {
    if (tag.startsWith(text.slice(text.length - len))) {
      return len;
    }
  }
  return 0;
}
