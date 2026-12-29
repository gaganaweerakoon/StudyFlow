// Synthetic desktop IPC in a disposable context. No installed app, profile or external services.
import manifest from '../../../package.json' with { type: 'json' };

export async function desktop(page, {
  count = 0, theme = 'light', reducedMotion = false, title = 'Exercise', preferences = {},
} = {}) {
  await page.addInitScript(({ count, theme, title, preferences }) => {
    const date = new Date().toLocaleDateString('sv-SE');
    const data = {
      preferences, theme, notes: [], goals: [], sessions: [], focusHistory: [],
      subjects: count ? [{
        id: 'math', name: 'Mathematics', code: 'MATH', color: '#4060ac',
        units: [], chapters: [], totalHours: 0, targetGrade: 'A',
      }] : [],
      tasks: Array.from({ length: count }, (_, i) => ({
        id: 'task' + i, subjectId: 'math', title: title + ' ' + i,
        dueDate: date, dueLabel: date, estimatedMinutes: 25,
        priority: 'medium', status: 'todo', subtasks: [], description: '',
      })),
    };
    const documents = new Map([['workspace', { data, revision: 1 }]]);
    window.isTauri = true;
    window.__TAURI_INTERNALS__ = {
      metadata: { currentWindow: { label: 'main' }, currentWebview: { label: 'main' } },
      transformCallback: () => 1,
      unregisterCallback() {},
      async invoke(cmd, args = {}) {
        if (cmd === 'load_snapshot') return documents.get(args.document) ?? null;
        if (cmd === 'save_snapshot') {
          const revision = args.revision + 1;
          documents.set(args.document, { revision, data: args.data });
          return revision;
        }
        if (cmd === 'plugin:event|listen') return 1;
        if (cmd === 'assistant_saved_providers') return [];
        if (cmd === 'check_for_app_update') return { available: false };
        return null;
      },
    };
  }, {
    count, theme, title,
    preferences: { name: 'Student', reducedMotion, lastSeenReleaseVersion: manifest.version, ...preferences },
  });
}
