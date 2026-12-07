import { resolve } from 'node:path';
import { fileURLToPath, URL } from 'node:url';
import process from 'node:process';
import { defineConfig } from 'vite';
import vue from '@vitejs/plugin-vue';

const root = fileURLToPath(new URL('.', import.meta.url));
const proxy = {
  '/api/v1': {
    target: process.env.CORE_GATEWAY_ORIGIN ?? 'http://127.0.0.1:3000',
  },
};
export default defineConfig({
  plugins: [vue()],
  server: { host: '127.0.0.1', proxy },
  preview: { host: '127.0.0.1', proxy },
  build: {
    rollupOptions: {
      input: {
        app: resolve(root, 'index.html'),
        mockups: resolve(root, 'mockups/index.html'),
      },
    },
  },
});
