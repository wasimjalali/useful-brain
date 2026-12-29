/** Letters NFD leaves whole (stroked, dotless) and the Greek final sigma, as the plain letter typed for them. */
const PLAIN: Record<string, string> = { ø: "o", ł: "l", đ: "d", ı: "i", ς: "σ" };

/**
 * Text as a name search compares it: no case and no accents, whether they're stored composed or decomposed. Only the
 * combining accents go, so the vowel marks of other scripts stay.
 */
export function foldForSearch(text: string): string {
  return text
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[øłđıς]/g, (letter) => PLAIN[letter]!);
}
