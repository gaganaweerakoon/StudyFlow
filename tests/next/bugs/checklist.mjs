// Legacy backups can reuse a checklist ID within one subject or goal.
import assert from 'node:assert/strict';
import { build } from 'esbuild';
const { chromium } = await import(process.env.PLAYWRIGHT_CORE || 'playwright-core');
const bundle = await build({
  bundle: true, write: false, loader: { '.css': 'empty' }, jsx: 'automatic',
  define: { 'process.env.NODE_ENV': '"production"' },
  stdin: { resolveDir: process.cwd(), loader: 'tsx', contents: `
    import { createRoot } from 'react-dom/client';
    import { useState } from 'react';
    import { Checklist } from './src/mobile/standalone/shared';
    import { empty } from './src/mobile/standalone/model';
    import { restore } from './src/mobile/standalone/storage';
    const items = ['First', 'Second'].map(title => ({ id: 'same', title, done: false }));
    const data = restore(JSON.stringify({ ...empty(),
      subjects: [{ id: 's', title: 'Course', color: '#123456', topics: items }],
      goals: [{ id: 'g', title: 'Goal', subject: 's', deadline: '', milestones: items }],
    }));
    function Test({ name, initial }) {
      const [rows, change] = useState(initial);
      window[name] = rows;
      return <Checklist name={name} rows={rows} change={change} />;
    }
    createRoot(document.body).render(<>
      <Test name="Syllabus" initial={data.subjects[0].topics} />
      <Test name="Milestones" initial={data.goals[0].milestones} />
    </>);
  ` },
});
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM || '/usr/bin/chromium' });
try {
  const page = await browser.newPage();
  await page.addScriptTag({ content: bundle.outputFiles[0].text });
  await page.getByRole("heading", { name: "Syllabus" }).waitFor();
  for (const name of ['Syllabus', 'Milestones']) {
    const form = page.locator('section').filter({ has: page.getByRole('heading', { name }) });
    const click = label => form.getByRole('button', { name: label, exact: true }).click();
    const read = () => page.evaluate(key => window[key], name);
    const first = (await read())[0];
    await click('Second');
    assert.deepEqual((await read()).map(row => row.done), [false, true]);
    if (name === 'Syllabus') {
      await click('Organize Second');
      await form.getByLabel('Chapter').fill('Chapter 2');
      assert.deepEqual((await read()).map(row => row.chapter), [undefined, 'Chapter 2']);
    }
    await click('Remove Second');
    assert.deepEqual(await read(), [first]);
  }
  console.log('Duplicate local topic and milestone IDs do not couple edits or removals');
} finally {
  await browser.close();
}
