import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  openPip,
  closePip,
  releasePip,
} from '../../../.studyflow-preview/src/assistant/window/host.ts';

function fixture(t) {
  const previous = globalThis.window;
  const actions = [],
    children = [];
  let generation = 0;
  globalThis.window = {
    __TAURI_INTERNALS__: {
      async invoke(cmd, args) {
        actions.push([cmd, args]);
        if (cmd === 'open_pip_window') return ++generation;
        assert.equal(cmd, 'pip_window_state');
      },
    },
    dispatchEvent() {},
    open(url) {
      assert.equal(url, 'about:blank');
      const child = {
        document: {
          createElement: () => ({ querySelector: () => null }),
          body: { replaceChildren() {} },
        },
        addEventListener(_, callback) {
          this.unload = callback;
        },
      };
      children.push(child);
      return child;
    },
  };
  t.after(() => {
    closePip();
    globalThis.window = previous;
  });
  return { actions, children };
}

test('parallel launches create one document and never show an unstyled window', async (t) => {
  const { actions, children } = fixture(t);
  await Promise.all([openPip(), openPip(), openPip()]);
  await openPip();
  assert.equal(children.length, 1);
  assert.equal(children[0].opener, null);
  assert.deepEqual(actions, [['open_pip_window', {}]]);
});

test('late native close and pagehide cannot close a reopened portal', async (t) => {
  const { children } = fixture(t);
  await openPip();
  assert.ok(releasePip(1));
  await openPip();
  children[0].unload();
  assert.equal(releasePip(1), false);
  assert.ok(releasePip(2));
});

test('owner teardown while native window creation is pending cancels the launch', async (t) => {
  const { actions, children } = fixture(t);
  const opening = openPip();
  closePip();
  await assert.rejects(opening, /workspace changed/);
  assert.equal(children.length, 0);
  assert.deepEqual(actions.at(-1), ['pip_window_state', { generation: 1, close: true }]);
});
