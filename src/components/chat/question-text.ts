/** The longest question Brain accepts (workers/brain/src/index.ts). */
export const QUESTION_MAX_LENGTH = 2000;

/**
 * Whether Brain refuses this character code in a question: every C0 control except tab, line feed and carriage
 * return, plus DEL. Text copied from a PDF can carry them (a form feed between pages).
 */
const refused = (code: number) => (code < 0x20 && code !== 0x09 && code !== 0x0a && code !== 0x0d) || code === 0x7f;

/** The text with each control character Brain refuses turned into a space. Same length as the input. */
export function withoutControls(text: string): string {
  let out = "";
  for (let i = 0; i < text.length; i += 1) {
    out += refused(text.charCodeAt(i)) ? " " : text[i];
  }
  return out;
}
