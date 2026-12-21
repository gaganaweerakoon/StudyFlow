# StudyFlow desktop UI and browser preview

The Windows build uses this UI with `src/main.offline.tsx` and the native SQLite workspace. From the repository root run `bun install --frozen-lockfile`, `npm ci --prefix .studyflow-preview`, then `bun run build:offline`. The desktop build writes to the repository's `dist` folder and never uses the sample initializer. The handoff below describes the earlier browser checkpoint.

## Browser preview

Read [LEARNING_HANDOFF.md](../LEARNING_HANDOFF.md) first. This is the browser preview of the Workspace redesign. Run the following here on Node 24 with npm 11.

```sh
npm ci
npm run check
node --test dashboard.test.mjs
npm run build
npm run dev
```

Open the printed URL. This preview loads synthetic records into local IndexedDB on first use. The preview has no access to the installed desktop workspace. Windows uses a separate entry point. This copy uses a generic profile and excludes private hosting metadata.
