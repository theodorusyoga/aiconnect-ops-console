import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { createApi } from './server/opsMcpServer.ts';

export default defineConfig({
  resolve: { dedupe: ["react", "react-dom"] },
  server: {
    host: 'localhost', port: 4610, strictPort: true, cors: false,
    fs: { deny: ['.env', '.env.*', '*.{crt,pem}', '**/.git/**', '**/data/**', '**/*.jsonl'] },
  },
  plugins: [react(), {
    name: 'ops-api',
    configureServer(server) {
      server.middlewares.use(createApi('http://localhost:4610', true));
    },
  }],
});
