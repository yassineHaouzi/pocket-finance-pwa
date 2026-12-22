import { defineConfig } from 'vite';
export default defineConfig({
  // For GitHub Pages project sites, set this to '/REPOSITORY-NAME/'.
  // For a custom domain or local development, use '/'.
  base: process.env.GITHUB_PAGES === 'true' ? '/pocket-finance-pwa/' : '/'
});
