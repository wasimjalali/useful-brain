import type { ConfigExtension } from 'tailwind-merge'

// App-owned. List the class names of your own --app-* tokens here (text sizes, shadows, tracking, leading, radius,
// animate, container and spacing names, extra class groups) so cn() doesn't drop them next to a base class. Installed
// once, never updated.
// Useful Brain's names from the @theme inline block in src/app/globals.css.
export const appMergeConfig: ConfigExtension<string, string> = {
  extend: {
    theme: {
      // Documentation only: tailwind-merge v3 already reads any text-, bg- or border- name as a color.
      color: ['success', 'success-tint', 'hover'],
      text: ['metric', 'hero'],
      radius: ['card', 'stage'],
      shadow: ['stage', 'picked', 'edge', 'edge-focus', 'picked-focus', 'field-focus', 'field-raised', 'invalid', 'invalid-focus'],
    },
    classGroups: {},
  },
}
