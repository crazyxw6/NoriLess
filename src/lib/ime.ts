import type { KeyboardEvent as ReactKeyboardEvent } from 'react';

/**
 * Returns true while an IME (Chinese / Japanese / Korean) is composing text.
 * Checks both `isComposing` and the legacy Chromium/Safari `keyCode === 229` fallback.
 */
export function isImeComposing(
  e: Pick<ReactKeyboardEvent | KeyboardEvent, 'keyCode'> & {
    nativeEvent?: { isComposing?: boolean; keyCode?: number };
    isComposing?: boolean;
  },
): boolean {
  const native = e.nativeEvent ?? e;
  return Boolean(native.isComposing) || native.keyCode === 229 || e.keyCode === 229;
}
