/** Letters that carry a stroke instead of an accent, so NFD leaves them whole. */
const STROKED: Record<string, string> = { ø: "o", ł: "l", đ: "d" };

/**
 * Text as a name search compares it: no case and no accents, whether they're stored composed or decomposed. Only the
 * combining accents go, so the vowel marks of other scripts stay.
 */
export function foldForSearch(text: string): string {
  return text
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[øłđ]/g, (letter) => STROKED[letter]!);
}
