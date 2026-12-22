# Pocket Finance PWA

A mobile-first personal finance tracker. Transactions and preferences are stored in this browser's localStorage. No account, server, analytics, or paid API is required.

## Run on Windows

1. Install the current Node.js LTS from https://nodejs.org/
2. Open this folder in VS Code.
3. Open Terminal → New Terminal.
4. Run:

   ```bash
   npm install
   npm run dev
   ```

5. Open the local URL Vite prints (usually http://localhost:5173).

## Build

```bash
npm run build
npm run preview
```

## Deploy to GitHub Pages

This repository is configured for the repository name `pocket-finance-pwa`.

1. Create a GitHub repository named exactly `pocket-finance-pwa`.
2. Upload the project files to the repository root (not the enclosing folder).
3. In `vite.config.js`, the base is already set to `/pocket-finance-pwa/` when `GITHUB_PAGES=true`.
4. Add the workflow below at `.github/workflows/deploy.yml`.
5. In GitHub, open Settings → Pages and choose GitHub Actions as the build/deployment source.
6. Push to the `main` branch. Wait for the Actions workflow to finish.
7. Your app will be at `https://YOUR-USERNAME.github.io/pocket-finance-pwa/`.

### GitHub Actions workflow

Create `.github/workflows/deploy.yml`:

```yaml
name: Deploy Pocket Finance PWA
on:
  push:
    branches: [main]
  workflow_dispatch:
permissions:
  contents: read
  pages: write
  id-token: write
concurrency:
  group: pages
  cancel-in-progress: true
jobs:
  build:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with:
          node-version: 22
      - run: npm install
      - run: npm run build
        env:
          GITHUB_PAGES: 'true'
      - uses: actions/upload-pages-artifact@v3
        with:
          path: dist
  deploy:
    environment:
      name: github-pages
      url: ${{ steps.deployment.outputs.page_url }}
    runs-on: ubuntu-latest
    needs: build
    steps:
      - id: deployment
        uses: actions/deploy-pages@v4
```

## Install on iPhone

1. Open the deployed HTTPS address in Safari (not an in-app browser).
2. Tap Share → Add to Home Screen.
3. Keep the suggested app name, enable Open as Web App if offered, then tap Add.
4. Launch Pocket Finance from the Home Screen.

## Notes and privacy

- Data is saved locally in the browser storage on this device. It does not automatically sync to another device.
- Clearing Safari website data, removing site data, or using a different browser/profile can remove or separate the records. Use Settings → Save backup regularly, and Restore backup to bring the data back.
- The app is not password-protected. Anyone with access to your unlocked phone/browser profile may be able to open it.
- The service worker caches the app shell for offline use after the first successful online load. Google Fonts are optional; the app uses system fonts as fallbacks.
- Currency selection changes display formatting only; it does not convert amounts.
- This is a PWA, not a native iOS app.
