import { useDateLocale } from './dateLocale';
import { Segments } from './WorkspaceUI';
import { Card } from '../../components/ui/card';
import { Button } from '../../components/ui/button';
import { Play, NotebookPen, SquareTerminal, Sigma, Database, PencilLine } from 'lucide-react';
import { Picker } from './Picker';
import { useState } from 'react';
import { Paper, Body } from './Notes';
import { id, put, type Stroke } from './model';
import { usePhone } from './shared';
import {
  runMathSolver,
  runJavaScriptSandbox,
  runSqlSandbox,
  type MathOperation,
} from '../../lab/playgroundRunners';

export default function StudyLab() {
  const locale = useDateLocale();
  const { data, save, go } = usePhone();
  const [mode, choose] = useState('Math'),
    [operation, op] = useState<MathOperation>('evaluate');
  const [drafts, edit] = useState<Record<string, string>>({});
  const [upper, hi] = useState('1'),
    [lower, lo] = useState('0'),
    [expected, compare] = useState('');
  const [last, setLast] = useState<{ key: string; text: string }>(),
    [busy, set] = useState(false),
    [ink, draw] = useState<Stroke[]>([]);
  const input = drafts[mode] ?? '';
  const key = JSON.stringify([mode, input, operation, upper, lower, expected]);
  const result = last?.key === key ? last.text : '';
  const show = (text: string) => setLast({ key, text });
  const math = mode === 'Math',
    board = mode === 'Whiteboard';
  const ToolIcon = math ? Sigma : board ? PencilLine : mode === 'SQL' ? Database : SquareTerminal;
  const note = {
    id: id(),
    title: mode + ' · ' + new Date().toLocaleDateString(locale),
    folder: 'Study Lab',
    subject: '',
    body: board ? '' : [input, result].join('\n\n'),
    ink: board ? ink : [],
    assets: [],
  };
  async function run() {
    set(true);
    try {
      if (math) {
        const answer = runMathSolver(input, operation, { upper, lower, expected });
        show([answer.outputText, answer.error, ...(answer.steps ?? [])].filter(Boolean).join('\n'));
      } else {
        const answer = await (mode === 'SQL' ? runSqlSandbox(input) : runJavaScriptSandbox(input));
        show(
          [
            answer.stdout,
            answer.stderr,
            answer.returnValue,
            ...(answer.tables ?? []).map((t) => JSON.stringify(t, null, 2)),
          ]
            .filter(Boolean)
            .join('\n') || 'Completed.',
        );
      }
    } catch (e) {
      show(String(e));
    } finally {
      set(false);
    }
  }
  return (
    <>
      <Segments
        label="Study tool"
        disabled={busy}
        values={['Math', 'JavaScript', 'SQL', 'Whiteboard']}
        value={mode}
        change={(picked) => {
          choose(picked);
          show('');
        }}
      />
      <Card className="study-lab">
        <h2><ToolIcon /> {math ? 'Math solver' : mode === 'SQL' ? 'SQL query' : mode === 'JavaScript' ? 'JavaScript editor' : 'Whiteboard'}</h2>
        {board ? (
          <Paper ink={ink} change={draw} />
        ) : (
          <>
            {math ? (
              <label>
                Operation
                <Picker value={operation} onValueChange={(picked) => op(picked as MathOperation)}>
                  {['evaluate', 'simplify', 'derivative', 'integral', 'equivalence'].map((s) => (
                    <option key={s} value={s}>{s[0].toUpperCase() + s.slice(1)}</option>
                  ))}
                </Picker>
              </label>
            ) : (
              <small>
                Only run code you wrote or trust. Python and C++ tracing are unavailable on this phone.
              </small>
            )}
            <label>
              {math ? 'Expression in x' : 'Code'}
              <textarea
                className="study-source"
                spellCheck={false}
                autoCapitalize="off"
                placeholder={math ? 'e.g. 2x + 3' : undefined}
                rows={math ? 3 : 8}
                value={input}
                onChange={(e) => edit({ ...drafts, [mode]: e.target.value })}
                maxLength={math ? 500 : 12000}
              />
            </label>
            {math && operation === 'integral' && (
              <div className="row">
                <label>
                  Lower
                  <input value={lower} onChange={(e) => lo(e.target.value)} />
                </label>
                <label>
                  Upper
                  <input value={upper} onChange={(e) => hi(e.target.value)} />
                </label>
              </div>
            )}
            {math && operation === 'equivalence' && (
              <label>
                Compare with
                <input value={expected} onChange={(e) => compare(e.target.value)} />
              </label>
            )}
            {math && input.includes('$') && <Body n={{ ...note, body: input }} />}
            <Button className="primary" disabled={busy || !input.trim()} onClick={run}>
              <Play />
              {busy ? 'Running…' : math ? 'Solve' : mode === 'SQL' ? 'Run query' : 'Run code'}
            </Button>
            {result && <div className="study-output">
              <h3>{math ? 'Result' : 'Output'}</h3>
              <pre role="status">{result}</pre>
            </div>}
          </>
        )}
      </Card>
      <Button
        disabled={busy || (board ? !ink.length : !input.trim() || !result)}
        onClick={() => {
          save({ notes: put(data.notes, note) });
          go('Read', note.id);
        }}
      >
        <NotebookPen />
        Save to Notes
      </Button>
    </>
  );
}
