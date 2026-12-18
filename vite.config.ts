import { defineConfig, type Plugin } from 'vite';

// GitHub Pages serves the site from /run-away-from-aryan/.
// SITE_URL is the public address, used only for the link-preview meta tags (they need absolute URLs).
// The deploy workflow sets it from the repository owner.
const SITE_URL = (process.env.SITE_URL || 'http://localhost:4173/run-away-from-aryan/').replace(/\/?$/, '/');

function siteUrl(): Plugin {
  return {
    name: 'jf-site-url',
    // 'pre': fill the addresses in before Vite looks at the page, so it leaves them alone
    transformIndexHtml: {
      order: 'pre',
      handler(html) {
        return html.replaceAll('__SITE_URL__', SITE_URL).replaceAll('__BUILD_ID__', process.env.BUILD_ID || 'dev');
      },
    },
  };
}

export default defineConfig(({ command, isPreview }) => ({
  base: command === 'build' || isPreview ? '/run-away-from-aryan/' : '/',
  plugins: [siteUrl()],
  build: {
    target: 'es2020',
    assetsInlineLimit: 0,
    chunkSizeWarningLimit: 900,
  },
  server: { host: true, port: 5173, strictPort: true },
  preview: { host: true, port: 4173, strictPort: true },
}));
