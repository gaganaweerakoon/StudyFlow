// A read-only probe for Playwright. Keep assertions independent of app code
// and read the journal, metadata and rows at the same committed revision.
module.exports = function readPhone(key = 'data') {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open('studyflow-standalone', 1);
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const tx = open.result.transaction('phone');
      const store = tx.objectStore('phone');
      const data = store.get('data'), draft = store.get('draft'), journal = store.get('sync-v2');
      const range = IDBKeyRange.bound('part:', 'part;', false, true);
      const keys = store.getAllKeys(range), values = store.getAll(range);
      tx.onabort = () => { open.result.close(); reject(tx.error); };
      tx.oncomplete = () => {
        open.result.close();
        try {
          const result = data.result;
          if (result.format === 2) {
            const parts = new Map(keys.result.map((k, i) => [k, values.result[i]]));
            const get = (...path) => parts.get('part:' + JSON.stringify(path));
            for (const name of Object.keys(result.counts)) {
              result[name] = get(name).map(id => get(name, id));
            }
            result.draft = draft.result;
            for (const name of ['notes', 'draft']) {
              const notes = name === 'notes' ? result.notes : [result.draft];
              for (const note of notes) {
                note?.assets.forEach((a, i) => { a.file = get(name, note.id, i); });
              }
            }
            delete result.counts;
            delete result.format;
          }
          if (key === 'sync-v2') resolve(journal.result);
          else if (key === 'both') resolve({ tasks: result.tasks, journal: journal.result });
          else resolve(result);
        } catch (error) { reject(error); }
      };
    };
  });
};
