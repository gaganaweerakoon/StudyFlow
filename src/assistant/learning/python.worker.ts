import url from '@micropython/micropython-webassembly-pyscript/micropython.wasm?url';
import { executePython } from './python';
import type { WorkerMessage } from '../../lab/workerRun';

const scope = globalThis as unknown as {
  onmessage: ((event: MessageEvent<{ code: string }>) => void) | null;
  postMessage(message: WorkerMessage): void;
};
scope.onmessage = async ({ data }) => {
  scope.onmessage = null;
  try {
    // Only this build asset is loaded. The guest has no fetch/import hooks.
    const asset = await fetch(url, { redirect: 'error', credentials: 'omit' });
    if (!asset.ok) throw Error('MicroPython could not load. Check the app installation.');
    const binary = await WebAssembly.compile(await asset.arrayBuffer());
    scope.postMessage({ type: 'ready' });
    const stdout = executePython(binary, data.code);
    scope.postMessage({ type: 'result', result: { ok: true, stdout, stderr: '' } });
  } catch (e) {
    scope.postMessage({
      type: 'result',
      result: { ok: false, stdout: '', stderr: e instanceof Error ? e.message : 'Python stopped.' },
    });
  }
};
