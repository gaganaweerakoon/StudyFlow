# StudyFlow browser preview

Read [LEARNING_HANDOFF.md](../LEARNING_HANDOFF.md) first. This is the browser preview of the Workspace redesign. Run the following here on Node 24 with npm 11.

```sh
npm ci
npm run check
node --test dashboard.test.mjs
npm run build
npm run dev
```

Open the printed URL. This preview loads synthetic records into local IndexedDB on first use. The preview has no access to the installed desktop workspace. The root application and its offline Windows workflows are separate. This copy uses a generic profile and excludes private hosting metadata.
