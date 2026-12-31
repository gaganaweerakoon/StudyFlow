import { StudyTable } from './StudyBlocks';
import { StudyCode } from '../components/ui/pip/StudyBlocks';
import { useRef, useState, Children, createContext, isValidElement, memo, useContext, useMemo, type ReactNode } from 'react';
import Markdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import remarkMath from 'remark-math';
import rehypeKatex from 'rehype-katex';
import 'katex/dist/katex.min.css';
import { AssistantDiagram } from './AssistantDiagram';
import { InteractiveWidget } from './InteractiveWidget';
import { NoteDiagram } from './NoteDiagram';
import { PromptOptionsCard } from './PromptOptionsCard';
import { parseInteractiveSpec, parsePromptSpec } from './interactiveSchema';
import { normalizeMarkdownForDisplay } from './markdownNormalize';
import { buildVisualArtifactId, type PipVisualArtifact } from './visualPanel';
import type { PdfFigure } from '../notes/pdfMarkdown';

import { Copy, Check } from 'lucide-react';
import { Button } from '../components/ui/button';

function Formula({children}:{children:ReactNode}) {
  const expression = useRef<HTMLSpanElement>(null);
  const [status,setStatus] = useState('');
  async function copy() {
    const source = expression.current?.querySelector('annotation[encoding="application/x-tex"]')?.textContent;
    try {
      if (!source) throw new Error('No source');
      await navigator.clipboard.writeText(source);
      setStatus('Formula copied');
    } catch {
      setStatus('Could not copy formula');
    }
  }
  return <span className="flow-math">
    <span ref={expression} role="region" aria-label="Equation" tabIndex={0} className="katex-display">{children}</span>
    <Button type="button" size="icon-sm" variant="ghost" aria-label="Copy formula" title={status||'Copy formula as LaTeX'}
      onClick={copy} onBlur={()=>setStatus('')}>
      {status==='Formula copied'?<Check/>:<Copy/>}
    </Button>
    <span role="status" className="sr-only">{status}</span>
  </span>;
}

function MarkdownSpan({node,className,children,...props}:React.ComponentProps<'span'> & {node?:unknown}) {
  const {messageId,noteDiagrams}=useContext(CodeBlockContext);
  return className==='katex-display' && messageId && !noteDiagrams
    ? <Formula>{children}</Formula>
    : <span {...props} className={className}>{children}</span>;
}

interface AssistantMarkdownProps {
  text: string;
  messageId?: string;
  diagrams?: boolean;
  noteDiagrams?: boolean;
  figures?: PdfFigure[];
  allowDataImages?: boolean;
  dirAuto?: boolean;
  onSendPrompt?: (text: string) => void;
  busy?: boolean;
  visualPanelOpen?: boolean;
  activeVisualPanelId?: string | null;
  inlineVisualIds?: ReadonlySet<string>;
  onOpenVisualInPanel?: (visual: PipVisualArtifact) => void;
  onShowVisualInline?: (visualId: string) => void;
}

const CodeBlockContext = createContext<
  Pick<
    AssistantMarkdownProps,
    | 'messageId'
    | 'diagrams'
    | 'noteDiagrams'
    | 'onSendPrompt'
    | 'busy'
    | 'visualPanelOpen'
    | 'activeVisualPanelId'
    | 'inlineVisualIds'
    | 'onOpenVisualInPanel'
    | 'onShowVisualInline'
  >
>({});

function AssistantCodeBlock({ children }: { children?: ReactNode }) {
  const {
    messageId,
    diagrams,
    noteDiagrams,
    onSendPrompt,
    busy,
    visualPanelOpen,
    activeVisualPanelId,
    inlineVisualIds,
    onOpenVisualInPanel,
    onShowVisualInline,
  } = useContext(CodeBlockContext);
  const child = Children.toArray(children)[0];
  if (
    isValidElement<{ className?: string; children?: unknown }>(child) &&
    typeof child.props.children === 'string'
  ) {
    const cls = (child.props.className ?? '').toLowerCase();
    const rawCode = child.props.children.trim();

    if (cls === 'language-pip-interactive' || cls === 'language-interactive') {
      if (!diagrams && !noteDiagrams) {
        return (
          <div className="pip-diagram-streaming" role="status">
            Building interactive simulator…
          </div>
        );
      }
      const spec = parseInteractiveSpec(rawCode);
      if (spec) {
        const visualId = messageId ? buildVisualArtifactId(messageId, 'interactive', rawCode) : undefined;
        const isOpenedInSidePanel = Boolean(
          !noteDiagrams &&
            visualPanelOpen &&
            visualId &&
            activeVisualPanelId === visualId &&
            !inlineVisualIds?.has(visualId),
        );
        return (
          <InteractiveWidget
            spec={spec}
            visualId={noteDiagrams ? undefined : visualId}
            onSendPrompt={noteDiagrams ? undefined : onSendPrompt}
            busy={busy}
            isOpenedInSidePanel={isOpenedInSidePanel}
            onOpenInSidePanel={
              !noteDiagrams && onOpenVisualInPanel && visualId && messageId
                ? () =>
                    onOpenVisualInPanel({
                      id: visualId,
                      messageId,
                      kind: 'interactive',
                      title: spec.title,
                      subtitle: spec.subtitle,
                      spec,
                    })
                : undefined
            }
            onShowInline={
              visualId && onShowVisualInline ? () => onShowVisualInline(visualId) : undefined
            }
          />
        );
      }
    }

    if (
      cls === 'language-pip-prompt' ||
      cls === 'language-pip-options' ||
      cls === 'language-pip-clarify'
    ) {
      if (!diagrams && !noteDiagrams) {
        return (
          <div className="pip-diagram-streaming" role="status">
            Preparing interactive options…
          </div>
        );
      }
      const promptSpec = parsePromptSpec(rawCode);
      if (promptSpec) {
        return (
          <PromptOptionsCard
            spec={promptSpec}
            onSendPrompt={noteDiagrams ? undefined : onSendPrompt}
            busy={busy}
          />
        );
      }
    }

    const isExplicitSvg = cls === 'language-svg';
    const looksLikeSvg =
      (cls === 'language-xml' || cls === 'language-html' || !cls) &&
      /^(?:<\?xml[\s\S]*?\?>\s*)?<svg(?=[\s>])/i.test(rawCode);
    if (isExplicitSvg || looksLikeSvg) {
      const hasClosingTag = /<\/svg>\s*$/i.test(rawCode);
      if (noteDiagrams) return <NoteDiagram markup={rawCode} />;
      if (diagrams && hasClosingTag) {
        const visualId = messageId ? buildVisualArtifactId(messageId, 'svg', rawCode) : undefined;
        const isOpenedInSidePanel = Boolean(
          visualPanelOpen &&
            visualId &&
            activeVisualPanelId === visualId &&
            !inlineVisualIds?.has(visualId),
        );
        return (
          <AssistantDiagram
            markup={rawCode}
            isOpenedInSidePanel={isOpenedInSidePanel}
            onOpenInSidePanel={
              onOpenVisualInPanel && visualId && messageId
                ? () =>
                    onOpenVisualInPanel({
                      id: visualId,
                      messageId,
                      kind: 'svg',
                      title: 'SVG Diagram',
                      svgMarkup: rawCode,
                    })
                : undefined
            }
            onShowInline={
              visualId && onShowVisualInline ? () => onShowVisualInline(visualId) : undefined
            }
          />
        );
      }
      if (!diagrams) {
        return (
          <div className="pip-diagram-streaming" role="status">
            Drawing SVG diagram…
          </div>
        );
      }
    }
    if (messageId && !noteDiagrams) {
      return <StudyCode language={cls} source={child.props.children.replace(/\n$/, '')} />;
    }
  }
  return <pre>{children}</pre>;
}

const SAFE_HEX_RE = /^#[0-9a-fA-F]{6}$/;
const INLINE_RICH_TOKEN_RE = /(\[color=#[0-9a-fA-F]{6}\][\s\S]*?\[\/color\]|\[hl=#[0-9a-fA-F]{6}\][\s\S]*?\[\/hl\]|\+\+[^\n+]+?\+\+)/g;

function renderSafeRichText(text: string): ReactNode {
  if (!text.includes('[color=') && !text.includes('[hl=') && !text.includes('++')) {
    return text;
  }
  const parts = text.split(INLINE_RICH_TOKEN_RE);
  if (parts.length <= 1) return text;
  return parts.map((part, idx) => {
    const colorMatch = /^\[color=(#[0-9a-fA-F]{6})\]([\s\S]*)\[\/color\]$/.exec(part);
    if (colorMatch && SAFE_HEX_RE.test(colorMatch[1])) {
      return (
        <span key={idx} style={{ color: colorMatch[1] }}>
          {renderSafeRichText(colorMatch[2])}
        </span>
      );
    }
    const hlMatch = /^\[hl=(#[0-9a-fA-F]{6})\]([\s\S]*)\[\/hl\]$/.exec(part);
    if (hlMatch && SAFE_HEX_RE.test(hlMatch[1])) {
      return (
        <mark
          key={idx}
          className="rounded px-1 py-0.5 text-slate-950"
          style={{ backgroundColor: hlMatch[1] }}
        >
          {renderSafeRichText(hlMatch[2])}
        </mark>
      );
    }
    const uMatch = /^\+\+([^\n+]+?)\+\+$/.exec(part);
    if (uMatch) {
      return <u key={idx}>{uMatch[1]}</u>;
    }
    return part;
  });
}

function enhanceRichChildren(children: ReactNode): ReactNode {
  return Children.map(children, (child) => {
    if (typeof child === 'string') return renderSafeRichText(child);
    return child;
  });
}

function extractAlignedParagraph(children: ReactNode): {
  align?: 'left' | 'center' | 'right' | 'justify';
  nodes: ReactNode;
} {
  const arr = Children.toArray(children);
  if (typeof arr[0] === 'string') {
    const match = /^\[align=(left|center|right|justify)\]\s*/.exec(arr[0]);
    if (match) {
      const restFirst = arr[0].slice(match[0].length);
      const next = [restFirst, ...arr.slice(1)];
      return {
        align: match[1] as 'left' | 'center' | 'right' | 'justify',
        nodes: enhanceRichChildren(next),
      };
    }
  }
  return { nodes: enhanceRichChildren(children) };
}

export default memo(function AssistantMarkdown({
  text,
  messageId,
  diagrams = false,
  noteDiagrams = false,
  figures,
  allowDataImages = false,
  dirAuto = false,
  onSendPrompt,
  busy = false,
  visualPanelOpen = false,
  activeVisualPanelId = null,
  inlineVisualIds,
  onOpenVisualInPanel,
  onShowVisualInline,
}: AssistantMarkdownProps) {
  const dirProp = dirAuto ? ({ dir: 'auto' as const } as const) : {};
  const normalized = useMemo(() => normalizeMarkdownForDisplay(text), [text]);

  return (
    <CodeBlockContext.Provider
      value={{
        messageId,
        diagrams,
        noteDiagrams,
        onSendPrompt,
        busy,
        visualPanelOpen,
        activeVisualPanelId,
        inlineVisualIds,
        onOpenVisualInPanel,
        onShowVisualInline,
      }}
    >
      <Markdown
        skipHtml
        remarkPlugins={[remarkGfm, remarkMath]}
        rehypePlugins={[[rehypeKatex, { trust: false, strict: 'ignore', throwOnError: false }]]}
        components={{
          h1: ({ children }) => <h1 {...dirProp}>{enhanceRichChildren(children)}</h1>,
          h2: ({ children }) => <h2 {...dirProp}>{enhanceRichChildren(children)}</h2>,
          h3: ({ children }) => <h3 {...dirProp}>{enhanceRichChildren(children)}</h3>,
          h4: ({ children }) => <h4 {...dirProp}>{enhanceRichChildren(children)}</h4>,
          p: ({ children }) => {
            const aligned = extractAlignedParagraph(children);
            return (
              <p {...dirProp} style={aligned.align ? { textAlign: aligned.align } : undefined}>
                {aligned.nodes}
              </p>
            );
          },
          li: ({ children }) => <li {...dirProp}>{enhanceRichChildren(children)}</li>,
          blockquote: ({ children }) => <blockquote {...dirProp}>{enhanceRichChildren(children)}</blockquote>,
          table: ({ children, node }) => messageId && !noteDiagrams ? <StudyTable node={node}>{children}</StudyTable> : (
            <div className="note-table-wrap">
              <table>{children}</table>
            </div>
          ),
          td: ({ children }) => <td {...dirProp}>{enhanceRichChildren(children)}</td>,
          th: ({ children }) => <th {...dirProp}>{enhanceRichChildren(children)}</th>,
          pre: AssistantCodeBlock,
          span: MarkdownSpan,
          img: ({ src, alt }) => {
            if (src && figures?.length) {
              const figure = figures.find((item) => item.id === src);
              if (figure) {
                return (
                  <img
                    src={figure.image}
                    alt={alt ?? 'Document figure'}
                    className="my-3 max-h-96 rounded-lg border border-[var(--border-subtle)] object-contain"
                  />
                );
              }
            }
            if (allowDataImages && src && /^data:image\/(?:png|jpe?g|webp|gif);base64,/i.test(src)) {
              return (
                <img
                  src={src}
                  alt={alt ?? 'Attached image'}
                  className="my-3 max-h-96 rounded-lg border border-[var(--border-subtle)] object-contain"
                />
              );
            }
            return <span>{alt ?? '[Image]'}</span>;
          },
          a: ({ children, href }) => (
            <a href={href} target="_blank" rel="noopener noreferrer">
              {children}
            </a>
          ),
        }}
      >
        {normalized}
      </Markdown>
    </CodeBlockContext.Provider>
  );
});
