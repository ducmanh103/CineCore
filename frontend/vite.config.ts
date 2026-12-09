import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import path from 'path';

// https://vitejs.dev/config/
export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: {
      '@': path.resolve(__dirname, './src'),
    },
  },
  build: {
    rollupOptions: {
      output: {
        manualChunks: {
          'vendor-react': ['react', 'react-dom', 'react-router-dom'],
          'vendor-charts': ['chart.js', 'react-chartjs-2'],
          'vendor-icons': ['lucide-react'],
          'vendor-state': ['@tanstack/react-query', 'axios', 'zustand'],
        },
      },
    },
  },
  server: {
    port: 5173,
    proxy: {
      '/api': {
        target: 'http://localhost:3000',
        changeOrigin: true,
      },
      '/uploads': {
        target: 'http://localhost:3000',
        changeOrigin: true,
      },
      '/socket.io': {
        target: 'http://localhost:3000',
        changeOrigin: true,
        ws: true,
        configure: (proxy) => {
          const isBenignDisconnect = (err: NodeJS.ErrnoException) =>
            err?.code === 'ECONNABORTED' ||
            err?.code === 'ECONNRESET' ||
            err?.code === 'EPIPE';
          proxy.on('error', (err) => {
            if (!isBenignDisconnect(err as NodeJS.ErrnoException)) {
              console.error('[vite] socket.io proxy error:', err);
            }
          });
          proxy.on('proxyReqWs', (_proxyReq, _req, socket) => {
            socket.on('error', (err) => {
              if (!isBenignDisconnect(err as NodeJS.ErrnoException)) {
                console.error('[vite] socket.io ws socket error:', err);
              }
            });
          });
        },
      },
    },
  },
});
