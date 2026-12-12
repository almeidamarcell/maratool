import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { resolve } from 'node:path';

// One HTML entry per calculator page, so each has its own title and
// description and a static host can serve /hp12c and /hp15c directly; the
// same for the program editor windows at /editor/12c and /editor/15c.
//
// maratool serves the build under /hp-calculators/ (scripts/build-hp-calculators.mjs
// at the maratool root copies it into public/), and frames the calculator
// pages from its own tool pages.
export default defineConfig({
  base: '/hp-calculators/',
  plugins: [react(), tailwindcss()],
  // The artwork layouts live in the repo's layout/ folder, shared with the apps.
  server: { fs: { allow: ['..'] } },
  build: {
    rollupOptions: {
      input: {
        hp12c: resolve(import.meta.dirname, 'hp12c.html'),
        hp15c: resolve(import.meta.dirname, 'hp15c.html'),
        'editor-12c': resolve(import.meta.dirname, 'editor/12c.html'),
        'editor-15c': resolve(import.meta.dirname, 'editor/15c.html'),
        'editor-help': resolve(import.meta.dirname, 'editor-help.html'),
      },
    },
  },
  test: { include: ['src/**/*.test.ts', 'src/**/*.test.tsx'] },
});
