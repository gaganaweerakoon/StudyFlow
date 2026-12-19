import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import test from 'node:test';
import assert from 'node:assert/strict';
import { executePython } from './python';

const binary = new WebAssembly.Module(
  readFileSync(
    createRequire(import.meta.url).resolve('@micropython/micropython-webassembly-pyscript/micropython.wasm'),
  ),
);
const run = (code: string) => executePython(binary, code);
test('offline MicroPython evaluates functions, loops, math and Unicode output', () => {
  assert.equal(
    run('import math\ndef roots(xs):\n return [math.sqrt(x) for x in xs]\nprint("λ", roots([4,9]))'),
    'λ [2.0, 3.0]\n',
  );
  assert.throws(() => run('print(1/0)'), /ZeroDivisionError/);
});
test('each run has new memory, no JS bridge, no network, no filesystem', () => {
  run('answer=42');
  assert.throws(() => run('print(answer)'), /NameError/);
  assert.throws(() => run('import js'), /Unsupported|ImportError/);
  assert.throws(() => run('import socket'), /Unsupported|ImportError/);
  assert.throws(() => run('open("notes.txt","w")'), /Unsupported|OSError/);
});
test('code and stdout limits apply to encoded bytes', () => {
  assert.throws(() => run('#' + 'λ'.repeat(17000)), /32 KB/);
  assert.throws(() => run('print("x"*33000)'), /32 KB/);
});
