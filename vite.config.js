import { defineConfig } from 'vite';

// O frontend fala com a API no mesmo domínio: /api é encaminhado para o serviço
// de backend. Isso mantém o cookie de sessão como same-site.
export default defineConfig({
  server: {
    host: '0.0.0.0',
    port: 3000,
    proxy: {
      '/api': {
        target: process.env.API_PROXY_TARGET || 'http://api:4000',
        changeOrigin: false,
      },
    },
  },
});
