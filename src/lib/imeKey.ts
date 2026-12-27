/**
 * Whether a key belongs to an input method that is still composing (Japanese, Chinese, dead keys). Safari ends the
 * composition first and sends its Enter with `isComposing` false; the old key code 229 tells it apart.
 */
export function isComposingKey(e: { keyCode: number; nativeEvent: { isComposing: boolean } }): boolean {
  return e.nativeEvent.isComposing || e.keyCode === 229;
}
