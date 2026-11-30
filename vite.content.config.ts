import { defineConfig } from 'vite';
import { resolve } from 'node:path';

// Content scripts cannot be ES modules: build each one as a self-contained IIFE into dist/content/.
// One build per script: `vite build -c vite.content.config.ts --mode linkedinCapture|formAssistant`.
const ENTRIES = { linkedinCapture: 'JobHunterLinkedInCapture', formAssistant: 'JobHunterFormAssistant', emailAssistant: 'JobHunterEmailAssistant' } as const;

export default defineConfig(({ mode }) => {
  const entry = (mode in ENTRIES ? mode : 'linkedinCapture') as keyof typeof ENTRIES;
  return {
    build: {
      outDir: 'dist',
      emptyOutDir: false,
      sourcemap: true,
      lib: {
        entry: resolve(import.meta.dirname, `src/content/${entry}.ts`),
        formats: ['iife'],
        name: ENTRIES[entry],
        fileName: () => `content/${entry}.js`,
      },
    },
  };
});
