import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

export default defineConfig({
  root: 'src/renderer',
  plugins: [react(), tailwindcss()],
  worker: { format: 'es' },
  optimizeDeps: {
    include: ['@extend-ai/react-docx', '@extend-ai/react-xlsx', 'pdfjs-dist', '@aiden0z/pptx-renderer'],
  },
  server: {
    host: '127.0.0.1',
    port: 5188,
    strictPort: true,
    proxy: {
      '/api': {
        target: 'http://127.0.0.1:4879',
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
});
