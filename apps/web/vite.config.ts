import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  server: {
    // Quick Tunnels use a random subdomain. Limit the development exception to
    // Cloudflare's Quick Tunnel domain instead of disabling host validation.
    allowedHosts: ['.trycloudflare.com']
  }
});

