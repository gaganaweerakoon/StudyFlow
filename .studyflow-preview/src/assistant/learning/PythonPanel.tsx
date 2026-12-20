import { useState } from 'react';
import { runDisposableWorker } from '../../lab/workerRun';

export default function Python({ snippet, points }: { snippet?: string; points?: number[][] }) {
  const [code, setCode] = useState(
    snippet || 'values = [2, 4, 8, 10]\nmean = sum(values) / len(values)\nprint("Mean", mean)',
  );
  const [result, setResult] = useState('');
  const [running, setRunning] = useState(false);
  async function run() {
    setRunning(true);
    setResult('Starting MicroPython…');
    const output = await runDisposableWorker(
      () => new Worker(new URL('./python.worker.ts', import.meta.url), { type: 'module' }),
      code,
      { loadMs: 15000, runMs: 2500, onReady: () => setResult('Running…') },
    );
    setResult(output.ok ? output.stdout || 'Finished. Use print() to display a result.' : output.stderr);
    setRunning(false);
  }
  const assignment = points ? 'points = ' + JSON.stringify(points) + '\n' : '';
  return (
    <section>
      <h3>Python · offline</h3>
      <small>
        MicroPython runs in a fresh worker with a 2.5 second limit. Use print() for output. No files, network,
        browser access or third-party packages.
      </small>
      {snippet && <small>Code copied from the selected reply. Review before running.</small>}
      <textarea
        disabled={running}
        rows={6}
        aria-label="Python code"
        maxLength={32000}
        value={code}
        spellCheck={false}
        onChange={(e) => {
          setCode(e.target.value);
          setResult('');
        }}
      />
      <div className="st-line">
        <button className="st-primary" disabled={running || !code.trim()} onClick={run}>
          Run Python
        </button>
        {points && (
          <button
            disabled={running || assignment.length + code.length > 32000}
            onClick={() => {
              setCode(assignment + code);
              setResult('');
            }}
          >
            Insert plotted points
          </button>
        )}
      </div>
      {result && (
        <pre aria-label="Python output" role="status">
          {result}
        </pre>
      )}
    </section>
  );
}
