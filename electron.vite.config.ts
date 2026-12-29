import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig, externalizeDepsPlugin } from 'electron-vite';

const desktopApiPort = Number(process.env.KNOWRIA_DESKTOP_SERVER_PORT ?? 3880);

export default defineConfig({
  main: {
    plugins: [externalizeDepsPlugin({ include: ['@napi-rs/canvas'] })],
  },
  preload: {
    plugins: [externalizeDepsPlugin()],
    build: {
      rollupOptions: {
        output: {
          format: 'cjs',
          entryFileNames: '[name].cjs',
        },
      },
    },
  },
  renderer: {
    root: 'src/renderer',
    plugins: [react(), tailwindcss()],
    worker: { format: 'es' },
    optimizeDeps: {
      include: ['@extend-ai/react-docx', '@extend-ai/react-xlsx', 'pdfjs-dist', '@aiden0z/pptx-renderer'],
    },
    server: {
      host: '127.0.0.1',
      port: 5173,
      strictPort: true,
      proxy: {
        '/api': {
          target: `http://127.0.0.1:${desktopApiPort}`,
          changeOrigin: true,
        },
      },
    },
    build: {
      rollupOptions: {
        output: {
          manualChunks: {
            tiptap: ['@tiptap/react', '@tiptap/starter-kit', '@tiptap/markdown'],
            prosemirror: ['prosemirror-model', 'prosemirror-state', 'prosemirror-view', 'prosemirror-transform'],
          },
        },
      },
    },
  },
});
