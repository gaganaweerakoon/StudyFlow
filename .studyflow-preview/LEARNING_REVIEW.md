# Browser review

The initial preview opens on Dashboard. Use a disposable browser profile for edits. Each browser origin stores its own snapshot. Native integrations and online generation have separate capability checks.

## Interaction inventory

- **Subjects & Courses** — Subjects / Chapters, grid / list, Active / Archived, counts and empty states. Add a subject by code, title, instructor and color. Edit also controls grades. Open, edit, archive, restore or confirm deletion. Check hours, weekly plan, tasks and next exam.
- **Subject** — Syllabus, Overview, Tasks, Notes, Flashcards and Performance. Check task toggles and note navigation. Filter chapters, review a PDF or DOCX import, add/rename/reorder/archive/restore units, collapse individually or together, jump to chapters, view or create linked notes. Add chapters with an active unit and optional topic lines, rename, move between units, reorder, archive, restore or confirm deletion.
- **Chapter** — Return via breadcrumbs, edit, archive, restore or delete. Add a topic with difficulty, mark complete, set confidence 1–5 or remove it. Confirm bulk confidence changes and test Undo. Create task opens a prefilled draft. Check totals at chapter, unit and subject levels.
- **Notes** — Search, folder tree, syllabus scope, selection, create, pin, delete with confirmation. Check title and body autosave on switching and reload, properties, syllabus links, ribbon, keyboard formatting, edit/split/preview, distraction-free mode, Markdown/math, drawing, imports, attachments, links, PDF drawer and Pip actions.
- **Flashcards** — Decks and Retention, deck and syllabus filters, creation, links, delete, generation, import preview, TSV export, due counts and review history. Check that grades appear only after reveal. Undo the last rating, including the last card, and verify that both the due date and daily total are restored. Try Practice and Review due separately.
- **Practice Tests** — Filter, organize links, generate, open previous scores or delete. Check that the list, summary and history follow the same filters. Test answer types, the navigator, timer expiry, saving and resuming, discarding, grading errors, review and history. A saved test retains its original deadline.
- **Exams** — Add, select by countdown or calendar, edit title, subject, date, time, venue and target, review import, preparation, mock scores, assistant actions and Dashboard summary.

## Repeatable browser checks

Use a running preview and Playwright installed in the test environment. Run `node --test learning.browser.mjs` with `PREVIEW_PORT` set to the local Vite port (default 5173). Set `CHROMIUM_PATH` to use a system Chromium executable. These checks use fresh, isolated browser contexts. No desktop workspace or existing browser profile is used.

## Production bundle checks

Run the following in a test environment with Node 24, installed project dependencies and Playwright Chromium. Set CHROMIUM_PATH when using a system browser.

```sh
npm run check
npm run build
node --test dashboard.test.mjs
TEST_DIST=1 node --test learning.browser.mjs
```

For a slower, coordinate-ordered sweep of the rendered controls, run the following. Each enabled target gets a fresh disposable browser context. The sweep excludes disabled controls and records changed labels, unreachable targets and rendering errors. Its click totals include repeated actions on different rows. Use the interaction tests above to verify the outcomes of multi-step workflows.

```sh
TEST_DIST=1 TEST_SWEEP='subjects,subjects:Chapters,subjects:List,notes,notes:Home,notes:Insert,notes:Draw,notes:View,flashcards,flashcards:Review,flashcards:Retention,practice,practice:Start,exams,dashboard,planner,focus,tasks,goals' node --test --test-name-pattern='Desktop control sweep' learning.browser.mjs
```

The production tests intercept requests and load the local build. They check missing-provider messaging and setup links. They do not send credentials or verify external AI responses.
