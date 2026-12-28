type Image = {
  /** The file's name in public/open, before "-light.webp" and "-dark.webp". */
  name: string;
  /** Its size on the page, half the file's: every capture is at 2x. */
  width: number;
  height: number;
};

const THEMES = [
  { theme: "light", shown: "block dark:hidden" },
  { theme: "dark", shown: "hidden dark:block" },
] as const;

/**
 * A product screenshot in the page's theme. Both themes are in the markup and the root's `.dark` shows one, because the
 * theme can be the person's own choice, which a media query can't see. Lazy, so a browser never fetches the hidden one.
 * `phone` is a narrower capture of the same thing, so its text stays readable below 640px.
 * `bleed` is ground kept on each side of a wide capture for its panels' shadows: it hangs outside the column, so the
 * panels themselves line up with it.
 */
export function OpenShot({ alt, wide, phone, bleed = 0 }: { alt: string; wide: Image; phone: Image; bleed?: number }) {
  const hang = `${(-100 * bleed) / (wide.width - 2 * bleed)}%`;
  return THEMES.map(({ theme, shown }) => (
    <picture className={`${shown} sm:mx-(--open-shot-hang)`} key={theme} style={{ ["--open-shot-hang" as string]: hang }}>
      <source
        height={phone.height}
        media="(max-width: 639px)"
        srcSet={`/open/${phone.name}-${theme}.webp`}
        width={phone.width}
      />
      <img
        alt={alt}
        className="h-auto w-full"
        decoding="async"
        height={wide.height}
        loading="lazy"
        src={`/open/${wide.name}-${theme}.webp`}
        width={wide.width}
      />
    </picture>
  ));
}
