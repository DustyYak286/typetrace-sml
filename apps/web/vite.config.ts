import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

// `base` is relative so the build works on GitHub Pages or any static host.
export default defineConfig({
  plugins: [react()],
  base: './',
  build: {
    // The checker itself is about 600 kB; it runs in a worker.
    chunkSizeWarningLimit: 700,
    rollupOptions: {
      output: {
        // Libraries change rarely; separate chunks stay cached across deploys.
        manualChunks(id) {
          if (/node_modules\/(react|react-dom|scheduler)\//.test(id)) return 'react';
          if (/node_modules\/(@codemirror|@lezer|crelt|style-mod|w3c-keyname)\//.test(id))
            return 'codemirror';
          return undefined;
        },
      },
    },
  },
});
