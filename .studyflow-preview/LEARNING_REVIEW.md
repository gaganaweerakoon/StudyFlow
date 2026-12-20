# Browser review

The initial preview opens on Dashboard. Use a disposable browser profile for edits. Each browser origin stores its own snapshot. Native integrations and online generation have separate capability checks.

## Interaction inventory before restyling

- **Subjects & Courses** — Subjects / Chapters, grid / list, Active / Archived, counts and empty states. Add a subject by code, title, instructor and color. Edit also controls grades. Open, edit, archive, restore or confirm deletion. Check hours, weekly plan, tasks and next exam.
- **Subject** — Syllabus, Overview, Tasks, Notes, Flashcards and Performance. Check task toggles and note navigation. Filter chapters, review a PDF or DOCX import, add/rename/reorder/archive/restore units, collapse individually or together, jump to chapters, view or create linked notes. Add chapters with an active unit and optional topic lines, rename, move between units, reorder, archive, restore or confirm deletion.
- **Chapter** — Return via breadcrumbs, edit, archive, restore or delete. Add a topic with difficulty, mark complete, set confidence 1–5 or remove it. Check totals at chapter, unit and subject levels.
- **Notes** — Search, folder tree, syllabus scope, selection, create, pin, delete with confirmation. Check title and body autosave on switching and reload, properties, syllabus links, ribbon, keyboard formatting, edit/split/preview, distraction-free mode, Markdown/math, drawing, imports, attachments, links, PDF drawer and Pip actions.
- **Flashcards** — Study and Intelligence, deck and syllabus filters, creation, links, delete, generation, import preview, TSV export, due counts and review history. Check flip, hints, previous/next, ratings, finish, reload, readiness and micro-review actions.
- **Practice Tests** — Filter, organize links, generate, open previous scores or delete. Check answer types, previous/next and navigator, timer expiry, exit, submit/cancel, grading errors, review and attempt history.
- **Exams** — Add, select by countdown or calendar, edit title, subject, date, time, venue and target, review import, preparation, mock scores, assistant actions and Dashboard summary.

## Repeatable browser checks

Use a running preview and Playwright installed in the test environment. Run `node --test learning.browser.mjs` with `PREVIEW_PORT` set to the local Vite port (default 5173). Set `CHROMIUM_PATH` to use a system Chromium executable. These checks use fresh, isolated browser contexts. No desktop workspace or existing browser profile is used.
