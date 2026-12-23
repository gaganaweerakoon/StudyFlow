// Use only in a fresh, disposable Chromium context. Seed the previous on-disk
// format so each run also exercises opening a pre-upgrade workspace.
export const origin = 'http://127.0.0.1:' + (process.env.QA_PORT || 4182);
export async function fixture(browser, count, mib, lists = false) {
  const context = await browser.newContext({ viewport: { width: 360, height: 740 }, isMobile: true });
  await context.route('**/*', route =>
    new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
  const page = await context.newPage();
  page.setDefaultTimeout(10000);
  await page.route(origin + '/seed', route => route.fulfill({ contentType: 'text/html', body: 'seed' }));
  await page.goto(origin + '/seed');
  await page.evaluate(async ({ count, mib, lists }) => {
    const date = new Date().toLocaleDateString('sv-SE');
    const tasks = Array.from({ length: count }, (_, i) => ({
      id: 't' + i, title: 'Synthetic task ' + i, date, time: '', minutes: 25, subject: '',
      goal: '', series: '', details: 'Practice', priority: 'Normal', done: false,
    }));
    const note = { subject: '', folder: '', ink: [], assets: [] };
    const notes = Array.from({ length: Math.ceil(count / 10) }, (_, i) => ({
      ...note, id: 'n' + i, title: 'Note ' + i, body: 'offline '.repeat(256),
    }));
    if (mib) notes[0].assets = [{ id: 'attachment', name: 'file.txt', ink: [],
      file: new Blob([new Uint8Array(mib * 1048576)], { type: 'text/plain' }) }];
    const data = { version: 1, theme: 'light', scale: 1, breakMinutes: 5, notifications: false,
      tasks, notes, subjects: [], goals: [], exams: [], logs: [], timer: null, decks: [], cards: [],
      reviews: {}, quizzes: [], attempts: [], chats: [],
      draft: count ? { ...note, id: 'draft', title: 'Typing', body: 'test '.repeat(10000) } : null };
    if (lists) {
      data.subjects = [{ id: 'course', title: 'Course', color: '#123456', topics: [] }];
      tasks.forEach(t => { t.subject = 'course'; });
      data.logs = tasks.map((t, i) => ({ id: 'log' + i, title: 'Session ' + i, subject: 'course',
        task: t.id, date, ms: 60000, rating: 3 }));
      data.decks = [{ id: 'deck', title: 'Deck fixture', subject: 'course' }];
      data.cards = tasks.map((t, i) => ({ id: 'card' + i, front: 'Card ' + i, back: t.title,
        deckId: 'deck', intervalDays: 1, easeFactor: 2.5, mastery: 'new', dueToday: true }));
    }
    await new Promise((resolve, reject) => {
      const open = indexedDB.open('studyflow-standalone', 1);
      open.onupgradeneeded = () => {
        const store = open.result.createObjectStore('phone');
        store.put(data, 'data');
        store.put(7, 'revision');
      };
      open.onsuccess = () => { open.result.close(); resolve(); };
      open.onerror = () => reject(open.error);
    });
  }, { count, mib, lists });
  return page;
}
