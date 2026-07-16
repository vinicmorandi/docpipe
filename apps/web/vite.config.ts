import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

// Dev: `pnpm dev:web` sobe em :5173 com proxy pra API em :3000.
// Prod: `pnpm build:web` gera dist/ que a própria API NestJS serve na raiz.
export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    port: 5173,
    proxy: Object.fromEntries(
      ['/documents', '/metrics', '/health', '/api'].map((path) => [
        path,
        { target: 'http://localhost:3000', changeOrigin: true },
      ]),
    ),
  },
  build: { outDir: 'dist' },
});
