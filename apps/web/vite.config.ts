import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  server: {
    // Development tunnels use random subdomains. Allow only the official
    // Cloudflare and ngrok tunnel suffixes instead of disabling validation.
    allowedHosts: ['.trycloudflare.com', '.ngrok-free.app', '.ngrok-free.dev'],
    proxy: { '/api': { target: 'http://127.0.0.1:4000', changeOrigin: true } }
  }
});
