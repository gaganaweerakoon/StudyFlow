import { useState, type ReactNode } from 'react';
import { Check, Code2, Copy, WrapText, ListOrdered } from 'lucide-react';
import { Button } from '../button';

// Always render text nodes, including untrusted snippets and tool output.
function highlight(source: string, lang: string) {
  if (
    source.length > 24000 ||
    !/^(python|py|js|jsx|ts|tsx|javascript|typescript|c|cpp|java|rust|sql|json|bash|sh)$/.test(lang)
  )
    return source;
  const tokens =
    /("(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'|\/\/[^\n]*|#[^\n]*|\b(?:class|def|return|for|in|not|if|elif|else|import|from|as|while|break|true|false|True|False|None|const|let|var|function|await|async|export|int|float|double|void|public|static|SELECT|FROM|WHERE|ORDER|BY|AND)\b|\b\d+(?:\.\d+)?\b|\b[a-zA-Z_]\w*(?=\())/g;
  return source.split(tokens).map((part, i) => {
    if (i % 2 === 0) return part;
    const type = /^['"]/.test(part)
      ? 'str'
      : /^(#|\/\/)/.test(part)
        ? 'comment'
        : /^\d/.test(part)
          ? 'num'
          : 'kw';
    return (
      <span key={i} className={'pip-syntax-' + type}>
        {part}
      </span>
    );
  });
}

export function StudyCode({ language, source }: { language: string; source: string }) {
  const [wrapped, setWrapped] = useState(false);
  const [status, setStatus] = useState('Copy');
  const [numbered, setNumbered] = useState(false);
  const lines = source.split('\n').length;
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
          disabled={wrapped}
          aria-pressed={numbered && !wrapped}
          aria-label="Show line numbers"
          title={wrapped ? 'Turn off wrapping for line numbers' : 'Line numbers'}
          onClick={() => setNumbered(!numbered)}
        >
          <ListOrdered />
        </Button>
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
          aria-label={status === 'Copy' ? 'Copy code' : status}
          onClick={copy}
          onBlur={() => setStatus('Copy')}
        >
          {status === 'Copied' ? <Check /> : <Copy />}
          <span aria-live="polite">{status}</span>
        </Button>
      </div>
      <pre tabIndex={0} data-wrap={wrapped}>
        {numbered && !wrapped && (
          <code className="flow-line-numbers" aria-hidden>
            {Array.from({ length: lines }, (_, i) => i + 1).join('\n')}
          </code>
        )}
        <code>{highlight(source, language.replace(/^language-/, ''))}</code>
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
