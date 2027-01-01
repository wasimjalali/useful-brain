"use client";

import { useId } from "react";

import { Controls, Lockup, Picture } from "@/components/settings/section-parts";
import { useWorkspaceBranding } from "@/components/shell/workspace-branding";
import { initials } from "@/lib/format";
import { useTheme, type ThemeChoice } from "@/lib/theme";
import { companyWords } from "@/lib/workspace-branding";

const THEMES: { value: ThemeChoice; label: string }[] = [
  { value: "light", label: "Light" },
  { value: "dark", label: "Dark" },
  { value: "system", label: "Same as device" },
];

/** The choice in one word, for the sidebar. */
export const THEME_WORD: Record<ThemeChoice, string> = { light: "Light", dark: "Dark", system: "Device" };

function Mini({ dark = false }: { dark?: boolean }) {
  return (
    <span className="ub-set-mini" data-dark={dark}>
      <span>
        <i />
        <i />
        <i />
      </span>
      <span>
        <i />
        <i />
        <i />
        <i />
      </span>
    </span>
  );
}

/** The app in the theme that's on, over the themes to choose from. */
export function LookSection({ name }: { name: string }) {
  const { choice, setChoice } = useTheme();
  const branding = useWorkspaceBranding();
  const group = useId();
  return (
    <>
      <Picture decorative>
        <div className="ub-set-app">
          <div className="ub-set-app-rail">
            <Lockup name={branding.productName} />
            <i />
            <i />
            <i />
            <div className="ub-set-app-you">
              <span className="ub-set-avatar">{initials(name)}</span>
              <i />
            </div>
          </div>
          <div className="ub-set-app-page">
            <p className="ub-set-question">How many vacation days do I get?</p>
            <p>
              The answer, and where it says so.<sup>1</sup>
            </p>
            <p className="ub-set-app-ask">Ask {companyWords(branding)} anything</p>
          </div>
        </div>
      </Picture>
      <Controls>
        <div aria-label="Theme" className="ub-set-themes" role="radiogroup">
          {THEMES.map(({ value, label }) => (
            <label className="ub-set-theme" key={value}>
              <input checked={choice === value} name={group} onChange={() => setChoice(value)} type="radio" value={value} />
              <span aria-hidden="true" className="ub-set-theme-art">
                {value === "dark" ? null : <Mini />}
                {value === "light" ? null : <Mini dark />}
              </span>
              <span className="ub-set-theme-name">{label}</span>
            </label>
          ))}
        </div>
      </Controls>
    </>
  );
}
