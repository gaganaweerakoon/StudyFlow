// Used by both the installed debug runner and the loopback smoke test.
export async function firstNavigation() {
  const next = () => new Promise(requestAnimationFrame);
  const measure = async (action, selector) => {
    const start = performance.now();
    action();
    do {
      await next();
      const el = document.querySelector(selector);
      if (el?.offsetWidth && !el.disabled) return Math.round(performance.now() - start);
    } while (performance.now() - start < 10000);
    throw Error('Destination did not become actionable');
  };
  const tasks = await measure(() => document.querySelector('nav [data-route=Tasks]').click(),
    'main[data-page=Tasks] input');
  await measure(() => document.querySelector('nav [aria-haspopup=dialog]').click(),
    'dialog.phone-sheet[open] button');
  const notes = await measure(() =>
    [...document.querySelectorAll('dialog.phone-sheet button')].find(b => b.innerText === 'Notes').click(),
    'main[data-page=Notes] input[type=search]');
  await measure(() => document.querySelector('nav [data-route=Today]').click(), 'main[data-page=Today] button');
  return { tasks, notes };
}

export function summary(values) {
  const sorted = [...values].sort((a,b) => a-b);
  const n = sorted.length;
  return { n, median: (sorted[Math.floor((n-1)/2)] + sorted[Math.floor(n/2)]) / 2,
    p95: sorted[Math.ceil(n*.95)-1] };
}
