import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  server: {
    host: '0.0.0.0',
    port: 5173,
    allowedHosts: true,
    cors: true,
    proxy: {
      '/api': {
        target: 'http://127.0.0.1:8000',
        changeOrigin: true,
      },
    },
  },
  build: {
    chunkSizeWarningLimit: 1800,
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (id.includes('node_modules/mathlive')) return 'vendor-mathlive';
          if (id.includes('node_modules/@cortex-js/compute-engine')) return 'vendor-compute-engine';
          if (id.includes('node_modules/katex')) return 'vendor-katex';
          if (id.includes('node_modules/react') || id.includes('node_modules/lucide-react')) {
            return 'vendor-react';
          }
        },
      },
    },
  },
});
