import { useState, type ReactNode } from 'react';
import { Check, Code2, Copy, WrapText } from 'lucide-react';
import { Button } from '../button';

export function StudyCode({ language, source }: { language: string; source: string }) {
  const [wrapped, setWrapped] = useState(false);
  const [status, setStatus] = useState('Copy');
  async function copy() {
    try {
      await navigator.clipboard.writeText(source);
      setStatus('Copied');
    } catch {
      setStatus('Copy failed');
    }
  }
  return (
    <section aria-label="Code block" className="pip-snippet">
      <div className="pip-rich-head work">
        <Code2 size={16} />
        <strong>{language.replace(/^language-/, '') || 'Plain text'}</strong>
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          aria-label="Wrap lines"
          title="Wrap lines"
          aria-pressed={wrapped}
          onClick={() => setWrapped(!wrapped)}
        >
          <WrapText />
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          aria-label="Copy code"
          onClick={copy}
          onBlur={() => setStatus('Copy')}
        >
          {status === 'Copied' ? <Check /> : <Copy />}
          <span aria-live="polite">{status}</span>
        </Button>
      </div>
      <pre tabIndex={0} data-wrap={wrapped}>
        <code>{source}</code>
      </pre>
    </section>
  );
}
export function StudyTable({ children }: { children: ReactNode }) {
  return (
    <div className="pip-scroll-table" role="region" aria-label="Data table" tabIndex={0}>
      <table>{children}</table>
    </div>
  );
}
