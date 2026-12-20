// Deliberately instantiate only the pinned MicroPython WASM binary. Neither the
// PyScript glue nor a JS proxy is installed. Every unrecognized import traps.
// This synchronous interpreter must run in a disposable time-limited worker.
interface Runtime {
  memory: WebAssembly.Memory;
  __indirect_function_table: WebAssembly.Table;
  __wasm_call_ctors(): void;
  emscripten_stack_init(): void;
  emscripten_stack_get_current(): number;
  _emscripten_stack_restore(ptr: number): void;
  setThrew(flag: number, value: number): void;
  malloc(n: number): number;
  mp_js_init(stack: number, heap: number): void;
  mp_js_do_exec(code: number, len: number, result: number): void;
  proxy_c_init(): void;
  fflush(stream: number): void;
}
export function executePython(binary: WebAssembly.Module, code: string): string {
  const encoder = new TextEncoder();
  const source = encoder.encode(code);
  if (source.length > 32000) throw Error('Use up to 32 KB of Python.');
  const out = new Uint8Array(32000);
  let count = 0;
  let vm: Runtime;
  const jump = Symbol();
  function invoke(index: number, ...args: number[]) {
    const sp = vm.emscripten_stack_get_current();
    try {
      return vm.__indirect_function_table.get(index)(...args);
    } catch (error) {
      vm._emscripten_stack_restore(sp);
      if (error !== jump) throw error;
      vm.setThrew(1, 0);
    }
  }
  function write(fd: number, iov: number, n: number, written: number) {
    if (fd !== 1 && fd !== 2) return 8;
    const view = new DataView(vm.memory.buffer);
    const before = count;
    for (let i = 0; i < n; i++) {
      const ptr = view.getUint32(iov + i * 8, true),
        len = view.getUint32(iov + i * 8 + 4, true);
      if (count + len > out.length) throw Error('Output exceeded 32 KB.');
      out.set(new Uint8Array(vm.memory.buffer, ptr, len), count);
      count += len;
    }
    view.setUint32(written, count - before, true);
    return 0;
  }
  const hooks: Record<string, WebAssembly.ImportValue> = Object.create(null);
  for (const { name, kind } of WebAssembly.Module.imports(binary)) {
    if (kind !== 'function') throw Error('Incompatible Python runtime.');
    hooks[name] = /^invoke_[iv]+$/.test(name)
      ? invoke
      : name.startsWith('__syscall_')
        ? () => -2
        : () => {
            throw Error('Unsupported Python operation.');
          };
  }
  Object.assign(hooks, {
    fd_write: write,
    fd_read: () => 8,
    fd_close: () => 8,
    fd_sync: () => 8,
    fd_seek: () => 8,
    mp_js_random_u32: () => Math.floor(Math.random() * 4294967296),
    mp_js_time_ms: () => Date.now(),
    mp_js_ticks_ms: () => Math.trunc(performance.now()),
    emscripten_resize_heap: () => 0,
    _emscripten_throw_longjmp: () => {
      throw jump;
    },
  });
  const instance = new WebAssembly.Instance(binary, { env: hooks, wasi_snapshot_preview1: hooks });
  vm = instance.exports as unknown as Runtime;
  vm.emscripten_stack_init();
  vm.__wasm_call_ctors();
  vm.mp_js_init(2048, 1048576);
  vm.proxy_c_init();
  const input = vm.malloc(source.length + 1),
    result = vm.malloc(12);
  if (!input || !result) throw Error('Insufficient interpreter memory.');
  const buf = new Uint8Array(vm.memory.buffer, input, source.length + 1);
  buf.set(source);
  buf[source.length] = 0;
  vm.mp_js_do_exec(input, source.length, result);
  vm.fflush(0);
  const view = new DataView(vm.memory.buffer);
  const decode = new TextDecoder();
  const output = decode.decode(out.subarray(0, count));
  // MicroPython's exception result is a three-word tag, length and string pointer.
  if (view.getInt32(result, true) === -1) {
    const len = Math.min(view.getUint32(result + 4, true), 4096),
      ptr = view.getUint32(result + 8, true);
    throw Error(output + decode.decode(new Uint8Array(vm.memory.buffer, ptr, len)).replace('\x04', '\n'));
  }
  return output;
}
