import { usePhone } from '../shell/usePhone';
import {Popover,PopoverTrigger,PopoverContent} from '../ui/popover';
import {ChevronDown as ParagraphArrow} from 'lucide-react';
import { WorkDialog } from '../work/Controls';
import { CalendarDays, Omega, CaseUpper, CaseLower, X } from 'lucide-react';
import { Tabs, TabsList, TabsTrigger } from '../ui/tabs';
import React, { useRef, useState } from 'react';
import {
  AlignCenter,
  AlignJustify,
  AlignLeft,
  AlignRight,
  Bold,
  CheckSquare,
  ChevronDown,
  ChevronUp,
  Code,
  Columns2,
  Eraser,
  Eye,
  EyeOff,
  Highlighter,
  Image as ImageIcon,
  IndentDecrease,
  IndentIncrease,
  Italic,
  Link2,
  List,
  ListOrdered,
  Maximize2,
  MessageSquareQuote,
  Minimize2,
  Minus,
  MousePointer2,
  Palette,
  PenTool,
  Pencil,
  Redo2,
  Sigma,
  Strikethrough,
  Table,
  Trash2,
  Underline,
  Undo2,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import './noteRibbon.css';
import type { NoteFontMode } from '../../notes/unicodeFonts';
import type { NoteEditorPrefs } from '../../types/studyflow';
import type { DrawTool } from './NoteDrawingCanvas';
import type { ActiveNoteFormats, NoteFormatAction } from './noteEditorLogic';

export type RibbonTab = 'home' | 'insert' | 'draw' | 'view';

const TEXT_COLORS = ['#F8FAFC', '#DC143C', '#F59E0B', '#10B981', '#38BDF8', '#A78BFA', '#FB7185', '#94A3B8'];
const HIGHLIGHT_COLORS = ['#FACC15', '#34D399', '#38BDF8', '#F472B6', '#FB923C', '#A78BFA'];
const DRAW_COLORS = ['#DC143C', '#38BDF8', '#10B981', '#FACC15', '#A78BFA', '#F8FAFC', '#0F172A'];
const DRAW_SIZES = [2, 4, 7, 12];
const dialogTitles = {textColor:'Text color',highlight:'Highlight',link:'Insert link',table:'Insert table',equation:'Insert equation',callout:'Insert callout',symbol:'Insert symbol'};
const FONT_SIZES = [12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22];

interface NoteRibbonProps {
  activeTab: RibbonTab;
  onChangeTab: (tab: RibbonTab) => void;
  collapsed: boolean;
  onToggleCollapsed: () => void;
  viewMode: 'preview' | 'edit' | 'split';
  onChangeViewMode: (mode: 'preview' | 'edit' | 'split') => void;
  canUndo: boolean;
  canRedo: boolean;
  onUndo: () => void;
  onRedo: () => void;
  activeFormats: ActiveNoteFormats;
  onFormatAction: (action: NoteFormatAction) => void;
  fontMode: NoteFontMode;
  originalFontName?: string;
  onChangeFontMode: (mode: NoteFontMode) => void;
  editorPrefs: Required<NoteEditorPrefs>;
  onChangeEditorPrefs: (patch: Partial<NoteEditorPrefs>) => void;
  distractionFree: boolean;
  onToggleDistractionFree: () => void;
  // Draw state
  drawActive: boolean;
  onToggleDrawActive: (active: boolean) => void;
  inkVisible: boolean;
  onToggleInkVisible: () => void;
  drawTool: DrawTool;
  onChangeDrawTool: (tool: DrawTool) => void;
  drawColor: string;
  onChangeDrawColor: (color: string) => void;
  drawSize: number;
  onChangeDrawSize: (size: number) => void;
  canUndoStroke: boolean;
  canRedoStroke: boolean;
  onUndoStroke: () => void;
  onRedoStroke: () => void;
  hasStrokes: boolean;
  onClearStrokes: () => void;
  onInsertImageFile: (file: File) => void;
}

export const NoteRibbon: React.FC<NoteRibbonProps> = ({
  activeTab,
  onChangeTab,
  collapsed,
  onToggleCollapsed,
  viewMode,
  onChangeViewMode,
  canUndo,
  canRedo,
  onUndo,
  onRedo,
  activeFormats,
  onFormatAction,
  fontMode,
  originalFontName,
  onChangeFontMode,
  editorPrefs,
  onChangeEditorPrefs,
  distractionFree,
  onToggleDistractionFree,
  drawActive,
  onToggleDrawActive,
  inkVisible,
  onToggleInkVisible,
  drawTool,
  onChangeDrawTool,
  drawColor,
  onChangeDrawColor,
  drawSize,
  onChangeDrawSize,
  canUndoStroke,
  canRedoStroke,
  onUndoStroke,
  onRedoStroke,
  hasStrokes,
  onClearStrokes,
  onInsertImageFile,
}) => {
  const [openPopover, setOpenPopover] = useState<
    null | 'textColor' | 'highlight' | 'link' | 'table' | 'equation' | 'callout' | 'symbol'
  >(null);
  const [linkLabel, setLinkLabel] = useState('');
  const [linkUrl, setLinkUrl] = useState('https://');
  const [eqLatex, setEqLatex] = useState('\\int_a^b f(x)\\,dx = F(b) - F(a)');
  const [eqDisplay, setEqDisplay] = useState<'inline' | 'block'>('block');

  const imageInputRef = useRef<HTMLInputElement>(null);

  const phone = usePhone();
  const reading = viewMode === 'preview';
  const showCommands = !collapsed && (!reading || activeTab === 'view');

  const btnCls = (active?: boolean) =>
    `h-9 min-w-9 px-1.5 rounded-md inline-flex items-center justify-center gap-1 text-[12px] font-medium transition-colors cursor-pointer disabled:opacity-35 disabled:cursor-not-allowed whitespace-nowrap ${
      active
        ? 'bg-[var(--accent-soft)] text-[var(--accent-text)] border border-[var(--accent-border)]'
        : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-surface-hover)] border border-transparent'
    }`;

  const groupDivider = (
    <span className="h-5 w-px mx-1 shrink-0" style={{ backgroundColor: 'var(--border-subtle)' }} aria-hidden="true" />
  );

  const [compact,setCompact]=useState(()=>window.innerWidth<640);
  const ribbon=useRef<HTMLDivElement>(null);
  React.useLayoutEffect(()=>{
    const el=ribbon.current;
    if(!el)return;
    const sync=()=>setCompact(el.clientWidth<608);
    const obs=new ResizeObserver(sync);
    obs.observe(el);sync();
    return ()=>obs.disconnect();
  },[]);
  const paragraph=<>
              <div className="note-group" role="group" aria-label="Alignment">

                {/* Alignment */}
                {(
                  [
                    { id: 'left', icon: AlignLeft, label: 'Align left' },
                    { id: 'center', icon: AlignCenter, label: 'Align center' },
                    { id: 'right', icon: AlignRight, label: 'Align right' },
                    { id: 'justify', icon: AlignJustify, label: 'Justify' },
                  ] as const
                ).map((al) => {
                  const Icon = al.icon;
                  return (
                    <button
                      key={al.id}
                      type="button"
                      onClick={() => onFormatAction({ type: 'align', align: al.id })}
                      title={al.label}
                      aria-label={al.label}
                      aria-pressed={activeFormats.align === al.id}
                      className={btnCls(activeFormats.align === al.id)}
                    >
                      <Icon className="w-5 h-5" />
                    </button>
                  );
                })}
              </div>
              <div className="note-group" role="group" aria-label="Lists and indentation">

                {/* Lists & Indentation */}
                <button type="button" onClick={() => onFormatAction({ type: 'bulletList' })} title="Bullet list" aria-label="Bullet list" aria-pressed={activeFormats.bulletList} className={btnCls(activeFormats.bulletList)}>
                  <List className="w-5 h-5" />
                </button>
                <button type="button" onClick={() => onFormatAction({ type: 'orderedList' })} title="Numbered list" aria-label="Numbered list" aria-pressed={activeFormats.orderedList} className={btnCls(activeFormats.orderedList)}>
                  <ListOrdered className="w-5 h-5" />
                </button>
                <button type="button" onClick={() => onFormatAction({ type: 'checklist' })} title="Checklist" aria-label="Checklist" aria-pressed={activeFormats.checklist} className={btnCls(activeFormats.checklist)}>
                  <CheckSquare className="w-5 h-5" />
                </button>
                <button type="button" onClick={() => onFormatAction({ type: 'outdent' })} title="Decrease indent" aria-label="Decrease indent" className={btnCls()}>
                  <IndentDecrease className="w-5 h-5" />
                </button>
                <button type="button" onClick={() => onFormatAction({ type: 'indent' })} title="Increase indent" aria-label="Increase indent" className={btnCls()}>
                  <IndentIncrease className="w-5 h-5" />
                </button>
              </div></>;
  const handleTabClick = (tab: RibbonTab) => {
    if (reading && tab !== 'view') onChangeViewMode('edit');
    if (collapsed) onToggleCollapsed();
    onChangeTab(tab);
    setOpenPopover(null);
    if (tab === 'draw') {
      onToggleDrawActive(true);
    } else if (drawActive) {
      onToggleDrawActive(false);
    }
  };

  return (
    <div
      ref={ribbon} data-compact={compact} className="note-ribbon shrink-0 select-none"
      style={{
        backgroundColor: 'var(--bg-surface-subtle)',
        borderBottom: '1px solid var(--border-subtle)',
      }}
      role="region"
      aria-label="Notes Editing Ribbon"
    >
      <input
        ref={imageInputRef}
        type="file"
        accept="image/png,image/jpeg,image/webp,image/gif"
        className="hidden"
        onChange={(e) => {
          const file = e.target.files?.[0];
          if (file) onInsertImageFile(file);
          e.target.value = '';
        }}
      />

      {/* Ribbon Tab Strip */}
      <div className="px-3 py-1 flex flex-wrap items-center justify-between gap-1">
        {(!phone || showCommands) && <Tabs value={showCommands ? activeTab : ''} onValueChange={tab => handleTabClick(tab as RibbonTab)}>
          <TabsList aria-label="Ribbon tabs">
            <TabsTrigger value="home">Home</TabsTrigger>
            <TabsTrigger value="insert">Insert</TabsTrigger>
            <TabsTrigger value="draw" onClick={() => {
              if (showCommands && activeTab === 'draw' && !drawActive) onToggleDrawActive(true);
            }}>Draw</TabsTrigger>
            <TabsTrigger value="view">View</TabsTrigger>
          </TabsList>
        </Tabs>}
        <div className="note-mode flex items-center gap-1.5">
          <Tabs value={viewMode} onValueChange={mode => {
            setOpenPopover(null);
            if (mode === 'preview' && drawActive) onToggleDrawActive(false);
            onChangeViewMode(mode as typeof viewMode);
          }}>
            <TabsList aria-label="Note view">
              <TabsTrigger value="edit"><Pencil />Edit</TabsTrigger>
              <TabsTrigger value="split" className="hidden xl:inline-flex"><Columns2 />Split</TabsTrigger>
              <TabsTrigger value="preview"><Eye />Read</TabsTrigger>
            </TabsList>
          </Tabs>
          <button
            type="button"
            onClick={() => {
              if (reading && activeTab !== 'view') handleTabClick('view');
              else onToggleCollapsed();
            }}
            aria-expanded={showCommands}
            aria-label={!showCommands ? 'Expand ribbon' : 'Collapse ribbon'}
            title={!showCommands ? 'Expand ribbon' : 'Collapse ribbon'}
            className="w-8 h-8 rounded-md flex items-center justify-center text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-surface-hover)] cursor-pointer"
          >
            {phone && 'Tools'}
            {!showCommands ? <ChevronDown className="w-5 h-5" /> : <ChevronUp className="w-5 h-5" />}
          </button>
        </div>
      </div>

      {/* Ribbon Command Strip */}
      {showCommands && (
        <div
          className="note-commands px-3 py-2 flex flex-wrap items-center gap-1"
          data-tab={activeTab}
          style={{
            backgroundColor: 'var(--bg-surface)',
            borderTop: '1px solid var(--border-subtle)',
          }}
        >
          {/* HOME TAB */}
          {activeTab === 'home' && (
            <div className="note-home">
              <div className="note-group note-history" role="group" aria-label="History">
                <button
                  type="button"
                  disabled={!canUndo}
                  onClick={onUndo}
                  title="Undo (Ctrl+Z)"
                  aria-label="Undo"
                  className={btnCls()}
                >
                  <Undo2 className="w-5 h-5" />
                </button>
                <button
                  type="button"
                  disabled={!canRedo}
                  onClick={onRedo}
                  title="Redo (Ctrl+Y)"
                  aria-label="Redo"
                  className={btnCls()}
                >
                  <Redo2 className="w-5 h-5" />
                </button>
              </div>
              <div className="note-group" role="group" aria-label="Text style">

                {/* Text Style */}
                <select
                  aria-label="Text style"
                  value={activeFormats.style}
                  onChange={(e) =>
                    onFormatAction({
                      type: 'style',
                      style: e.target.value as 'normal' | 'h1' | 'h2' | 'h3' | 'quote',
                    })
                  }
                  className="h-9 px-2 rounded-md text-[12px] font-medium bg-[var(--bg-surface-subtle)] text-[var(--text-primary)] border border-[var(--border-subtle)]"
                >
                  <option value="normal">Normal</option>
                  <option value="h1">Heading 1</option>
                  <option value="h2">Heading 2</option>
                  <option value="h3">Heading 3</option>
                  <option value="quote">Quote</option>
                </select>

                {/* Font Family */}
                <select
                  aria-label="Font family"
                  value={fontMode}
                  onChange={(e) => onChangeFontMode(e.target.value as NoteFontMode)}
                  className="h-9 px-2 rounded-md text-[12px] font-medium bg-[var(--bg-surface-subtle)] text-[var(--text-primary)] border border-[var(--border-subtle)] max-w-[128px]"
                >
                  <option value="original">{originalFontName ? `Original (${originalFontName})` : 'Auto'}</option>
                  <option value="unicode">Noto Unicode</option>
                  <option value="sans">DM Sans</option>
                  <option value="jakarta">Plus Jakarta Sans</option>
                  <option value="serif">Lora</option>
                  <option value="mono">JetBrains Mono</option>
                </select>

                {/* Font Size */}
                <select
                  aria-label="Font size"
                  value={editorPrefs.fontSize}
                  onChange={(e) => onChangeEditorPrefs({ fontSize: Number(e.target.value) })}
                  className="h-9 px-1.5 rounded-md text-[12px] font-mono-num bg-[var(--bg-surface-subtle)] text-[var(--text-primary)] border border-[var(--border-subtle)]"
                >
                  {FONT_SIZES.map((sz) => (
                    <option key={sz} value={sz}>
                      {sz}px
                    </option>
                  ))}
                </select>
              </div>
              <div className="note-group" role="group" aria-label="Formatting">

                {/* Emphasis */}
                <button type="button" onClick={() => onFormatAction({ type: 'bold' })} title="Bold (Ctrl+B)" aria-label="Bold" aria-pressed={activeFormats.bold} className={btnCls(activeFormats.bold)}>
                  <Bold className="w-5 h-5" />
                </button>
                <button type="button" onClick={() => onFormatAction({ type: 'italic' })} title="Italic (Ctrl+I)" aria-label="Italic" aria-pressed={activeFormats.italic} className={btnCls(activeFormats.italic)}>
                  <Italic className="w-5 h-5" />
                </button>
                <button type="button" onClick={() => onFormatAction({ type: 'underline' })} title="Underline (Ctrl+U)" aria-label="Underline" aria-pressed={activeFormats.underline} className={btnCls(activeFormats.underline)}>
                  <Underline className="w-5 h-5" />
                </button>
                <button type="button" onClick={() => onFormatAction({ type: 'strike' })} title="Strikethrough" aria-label="Strikethrough" aria-pressed={activeFormats.strike} className={btnCls(activeFormats.strike)}>
                  <Strikethrough className="w-5 h-5" />
                </button>
                <button type="button" onClick={() => onFormatAction({ type: 'code' })} title="Inline code" aria-label="Inline code" aria-pressed={activeFormats.code} className={btnCls(activeFormats.code)}>
                  <Code className="w-5 h-5" />
                </button>

                {/* Text Color & Highlight */}
                <button
                  type="button"
                  onClick={() => setOpenPopover((p) => (p === 'textColor' ? null : 'textColor'))}
                  title="Text color"
                  aria-label="Text color"
                  aria-expanded={openPopover === 'textColor'}
                  className={btnCls(openPopover === 'textColor')}
                >
                  <Palette className="w-5 h-5" />
                </button>
                <button
                  type="button"
                  onClick={() => setOpenPopover((p) => (p === 'highlight' ? null : 'highlight'))}
                  title="Highlight text"
                  aria-label="Highlight text"
                  aria-expanded={openPopover === 'highlight'}
                  className={btnCls(openPopover === 'highlight')}
                >
                  <Highlighter className="w-5 h-5" />
                </button>
                <button type="button" title="Uppercase selection" aria-label="Uppercase selection" className={btnCls()} onClick={()=>onFormatAction({type:'changeCase',upper:true})}><CaseUpper/></button>
                <button type="button" title="Lowercase selection" aria-label="Lowercase selection" className={btnCls()} onClick={()=>onFormatAction({type:'changeCase',upper:false})}><CaseLower/></button>
              </div>
              {compact?<Popover>
                <PopoverTrigger asChild><button type="button" className="note-paragraph px-2 rounded-md border border-[var(--border-subtle)]" aria-label="Paragraph tools">¶ <ParagraphArrow className="size-3"/></button></PopoverTrigger>
                <PopoverContent align="end" className="work note-paragraph-menu" onOpenAutoFocus={e=>e.preventDefault()}>{paragraph}</PopoverContent>
              </Popover>:paragraph}
            </div>
          )}

          {/* INSERT TAB */}
          {activeTab === 'insert' && (
            <>
              <button type="button" onClick={() => imageInputRef.current?.click()} className={btnCls()} title="Insert image from computer">
                <ImageIcon className="w-5 h-5" />
                <span>Image</span>
              </button>
              <button
                type="button"
                onClick={() => setOpenPopover((p) => (p === 'link' ? null : 'link'))}
                className={btnCls(openPopover === 'link')}
                title="Insert hyperlink (Ctrl+K)"
              >
                <Link2 className="w-5 h-5" />
                <span>Link</span>
              </button>
              <button
                type="button"
                onClick={() => setOpenPopover((p) => (p === 'table' ? null : 'table'))}
                className={btnCls(openPopover === 'table')}
                title="Insert Markdown table"
              >
                <Table className="w-5 h-5" />
                <span>Table</span>
              </button>
              <button
                type="button"
                onClick={() => setOpenPopover((p) => (p === 'equation' ? null : 'equation'))}
                className={btnCls(openPopover === 'equation')}
                title="Insert KaTeX math equation"
              >
                <Sigma className="w-5 h-5" />
                <span>Equation</span>
              </button>
              <button type="button" onClick={() => onFormatAction({ type: 'insertDivider' })} className={btnCls()} title="Insert horizontal divider">
                <Minus className="w-5 h-5" />
                <span>Divider</span>
              </button>
              <button
                type="button"
                onClick={() => setOpenPopover((p) => (p === 'callout' ? null : 'callout'))}
                className={btnCls(openPopover === 'callout')}
                title="Insert styled study callout box"
              >
                <MessageSquareQuote className="w-5 h-5" />
                <span>Callout</span>
              </button>
              <button type="button" className={btnCls()} onClick={()=>setOpenPopover('symbol')}><Omega/>Symbol</button>
              <button type="button" className={btnCls()} onClick={()=>onFormatAction({type:'insertText',text:new Date().toLocaleDateString(undefined,{dateStyle:'medium'})})}><CalendarDays/>Date</button>
            </>
          )}

          {/* DRAW TAB */}
          {activeTab === 'draw' && (
            <>
              {(
                [
                  { id: 'pen', label: 'Pen', icon: PenTool },
                  { id: 'highlighter', label: 'Highlighter', icon: Highlighter },
                  { id: 'eraser', label: 'Eraser', icon: Eraser },
                  { id: 'select', label: 'Select', icon: MousePointer2 },
                ] as const
              ).map((t) => {
                const Icon = t.icon;
                const active = drawActive && drawTool === t.id;
                return (
                  <button
                    key={t.id}
                    type="button"
                    aria-pressed={active}
                    onClick={() => {
                      onToggleDrawActive(true);
                      onChangeDrawTool(t.id);
                    }}
                    className={btnCls(active)}
                  >
                    <Icon className="w-5 h-5" />
                    <span>{t.label}</span>
                  </button>
                );
              })}
              {groupDivider}

              {/* Color Swatches */}
              <div className="flex items-center gap-1 px-1" role="group" aria-label="Ink color">
                {DRAW_COLORS.map((hex) => (
                  <button
                    key={hex}
                    type="button"
                    aria-pressed={drawColor===hex} aria-label={`Ink color ${hex}`}
                    onClick={() => {
                      onToggleDrawActive(true);
                      onChangeDrawColor(hex);
                    }}
                    className="w-5 h-5 rounded-full cursor-pointer transition-transform hover:scale-110"
                    style={{
                      backgroundColor: hex,
                      border: drawColor === hex ? '2px solid var(--accent)' : '1px solid var(--border-strong)',
                    }}
                  />
                ))}
              </div>
              {groupDivider}

              {/* Thickness */}
              <div className="flex items-center gap-1 px-1" role="group" aria-label="Stroke thickness">
                {DRAW_SIZES.map((sz) => (
                  <button
                    key={sz}
                    type="button"
                    onClick={() => onChangeDrawSize(sz)}
                    title={`${sz}px thickness`}
                    aria-pressed={drawSize===sz} aria-label={`${sz}px thickness`}
                    className={btnCls(drawSize === sz)}
                  >
                    <span
                      className="rounded-full bg-current inline-block"
                      style={{ width: Math.min(12, sz + 2), height: Math.min(12, sz + 2) }}
                    />
                  </button>
                ))}
              </div>
              {groupDivider}

              <button type="button" disabled={!canUndoStroke} onClick={onUndoStroke} title="Undo stroke" aria-label="Undo stroke" className={btnCls()}>
                <Undo2 className="w-5 h-5" />
              </button>
              <button type="button" disabled={!canRedoStroke} onClick={onRedoStroke} title="Redo stroke" aria-label="Redo stroke" className={btnCls()}>
                <Redo2 className="w-5 h-5" />
              </button>
              <button type="button" onClick={onToggleInkVisible} title={inkVisible ? 'Hide drawings' : 'Show drawings'} className={btnCls(!inkVisible)}>
                {inkVisible ? <Eye className="w-5 h-5" /> : <EyeOff className="w-5 h-5" />}
                <span>{inkVisible ? 'Ink On' : 'Ink Off'}</span>
              </button>
              <button
                type="button"
                disabled={!hasStrokes}
                onClick={onClearStrokes}
                title="Clear all drawings on this note"
                className={btnCls()}
              >
                <Trash2 className="w-5 h-5 text-rose-400" />
                <span>Clear</span>
              </button>
              {drawActive && (
                <button
                  type="button"
                  onClick={() => onToggleDrawActive(false)}
                  className="ml-auto h-7 px-2.5 rounded-md text-[11px] font-semibold bg-[var(--accent)] text-white cursor-pointer whitespace-nowrap"
                >
                  Done Drawing
                </button>
              )}
            </>
          )}

          {/* VIEW TAB */}
          {activeTab === 'view' && (
            <>
              <button
                type="button"
                disabled={editorPrefs.zoomPercent <= 75}
                onClick={() => onChangeEditorPrefs({ zoomPercent: Math.max(75, editorPrefs.zoomPercent - 10) })}
                title="Zoom out"
                aria-label="Zoom out"
                className={btnCls()}
              >
                <ZoomOut className="w-5 h-5" />
              </button>
              <button
                type="button"
                onClick={() => onChangeEditorPrefs({ zoomPercent: 100 })}
                title="Reset zoom to 100%"
                className={btnCls(editorPrefs.zoomPercent === 100)}
              >
                <span className="font-mono-num">{editorPrefs.zoomPercent}%</span>
              </button>
              <button
                type="button"
                disabled={editorPrefs.zoomPercent >= 150}
                onClick={() => onChangeEditorPrefs({ zoomPercent: Math.min(150, editorPrefs.zoomPercent + 10) })}
                title="Zoom in"
                aria-label="Zoom in"
                className={btnCls()}
              >
                <ZoomIn className="w-5 h-5" />
              </button>
              {groupDivider}

              <span className="text-[11px] text-[var(--text-muted)] px-1">Width:</span>
              {(['narrow', 'standard', 'wide', 'full'] as const).map((w) => (
                <button
                  key={w}
                  type="button"
                  onClick={() => onChangeEditorPrefs({ pageWidth: w })}
                  aria-pressed={editorPrefs.pageWidth===w} className={btnCls(editorPrefs.pageWidth === w)}
                >
                  {w[0].toUpperCase() + w.slice(1)}
                </button>
              ))}
              {groupDivider}

              <button type="button" onClick={onToggleCollapsed} className={btnCls()}>
                <ChevronUp className="w-5 h-5" />
                <span>Hide Ribbon</span>
              </button>
              <button
                type="button"
                onClick={onToggleDistractionFree}
                className={btnCls(distractionFree)}
                title="Toggle distraction-free writing mode (Esc to exit)"
              >
                {distractionFree ? <Minimize2 className="w-5 h-5" /> : <Maximize2 className="w-5 h-5" />}
                <span>{distractionFree ? 'Exit Focus Mode' : 'Distraction-Free'}</span>
              </button>
            </>
          )}
        </div>
      )}

      {showCommands && openPopover && (
        <WorkDialog label={dialogTitles[openPopover]} onDismiss={()=>setOpenPopover(null)}>
          <div className="note-insert">
            <div className="flex items-center justify-between px-5 py-3">
              <h2>{dialogTitles[openPopover]}</h2>
              <button aria-label="Close dialog" onClick={()=>setOpenPopover(null)}><X size={18}/></button>
            </div>
            <section className="flex flex-wrap gap-2 items-center p-5">
            {openPopover==='symbol' && Array.from('±×÷≈≠≤≥∞√∑∫πΔθλαβγμΩ°²³₀₁₂₃→⇌').map(text=>
              <button key={text} className="size-9 rounded border hover:bg-[var(--accent-soft)]" onClick={()=>{
                onFormatAction({type:'insertText',text});setOpenPopover(null);
              }}>{text}</button>)}
          {openPopover === 'textColor' && (
            <>
              <span className="text-[11.5px] font-medium text-[var(--text-secondary)]">Text color:</span>
              {TEXT_COLORS.map((hex) => (
                <button
                  key={hex}
                  type="button"
                  aria-label={`Apply text color ${hex}`}
                  onClick={() => {
                    onFormatAction({ type: 'textColor', color: hex });
                    setOpenPopover(null);
                  }}
                  className="w-6 h-6 rounded-full cursor-pointer border border-[var(--border-strong)] hover:scale-110 transition-transform"
                  style={{ backgroundColor: hex }}
                />
              ))}
            </>
          )}

          {openPopover === 'highlight' && (
            <>
              <span className="text-[11.5px] font-medium text-[var(--text-secondary)]">Highlight color:</span>
              {HIGHLIGHT_COLORS.map((hex) => (
                <button
                  key={hex}
                  type="button"
                  aria-label={`Apply highlight ${hex}`}
                  onClick={() => {
                    onFormatAction({ type: 'highlight', color: hex });
                    setOpenPopover(null);
                  }}
                  className="w-6 h-6 rounded-md cursor-pointer border border-[var(--border-strong)] hover:scale-110 transition-transform"
                  style={{ backgroundColor: hex }}
                />
              ))}
            </>
          )}

          {openPopover === 'link' && (
            <form
              className="flex flex-wrap items-center gap-2 w-full"
              onSubmit={(e) => {
                e.preventDefault();
                onFormatAction({ type: 'insertLink', label: linkLabel, url: linkUrl });
                setLinkLabel('');
                setLinkUrl('https://');
                setOpenPopover(null);
              }}
            >
              <label>Link text (optional)
              <input
                type="text"
                value={linkLabel}
                onChange={(e) => setLinkLabel(e.target.value)}
                placeholder="Link text (optional)"
                className="h-7 px-2 rounded-md text-[12px] bg-[var(--bg-surface-subtle)] border border-[var(--border-subtle)] text-[var(--text-primary)]"
              /></label>
              <label>Web address
              <input
                type="url"
                required
                value={linkUrl}
                onChange={(e) => setLinkUrl(e.target.value)}
                placeholder="https://example.com"
                className="h-7 px-2 rounded-md text-[12px] flex-1 min-w-[180px] bg-[var(--bg-surface-subtle)] border border-[var(--border-subtle)] text-[var(--text-primary)]"
              /></label>
              <button type="submit" className="h-7 px-3 rounded-md text-[11.5px] font-semibold bg-[var(--accent)] text-white cursor-pointer">
                Insert Link
              </button>
              <button type="button" onClick={() => setOpenPopover(null)} className="h-7 px-2 text-[var(--text-muted)] cursor-pointer">
                Cancel
              </button>
            </form>
          )}

          {openPopover === 'table' && <TablePicker cancel={()=>setOpenPopover(null)} insert={(rows,cols)=>{
            onFormatAction({type:'insertTable',rows,cols});
            setOpenPopover(null);
          }}/>}

          {openPopover === 'equation' && (
            <form
              className="flex flex-wrap items-center gap-2 w-full"
              onSubmit={(e) => {
                e.preventDefault();
                onFormatAction({ type: 'insertEquation', latex: eqLatex, display: eqDisplay });
                setOpenPopover(null);
              }}
            >
              <select
                aria-label="Equation display mode"
                value={eqDisplay}
                onChange={(e) => setEqDisplay(e.target.value as 'inline' | 'block')}
                className="h-7 px-2 rounded-md text-[11.5px] bg-[var(--bg-surface-subtle)] border border-[var(--border-subtle)] text-[var(--text-primary)]"
              >
                <option value="block">Block ($$)</option>
                <option value="inline">Inline ($)</option>
              </select>
              <label>LaTeX expression
              <input
                type="text"
                value={eqLatex}
                onChange={(e) => setEqLatex(e.target.value)}
                placeholder="LaTeX expression (e.g. \frac{-b \pm \sqrt{b^2-4ac}}{2a})"
                className="h-7 px-2.5 rounded-md font-mono text-[12px] flex-1 min-w-[200px] bg-[var(--bg-surface-subtle)] border border-[var(--border-subtle)] text-[var(--text-primary)]"
              /></label>
              <button type="submit" className="h-7 px-3 rounded-md text-[11.5px] font-semibold bg-[var(--accent)] text-white cursor-pointer">
                Insert Equation
              </button>
              <button type="button" onClick={() => setOpenPopover(null)} className="h-7 px-2 text-[var(--text-muted)] cursor-pointer">
                Cancel
              </button>
            </form>
          )}

          {openPopover === 'callout' && (
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-[11.5px] font-medium text-[var(--text-secondary)]">Insert callout:</span>
              {(['info', 'tip', 'warning', 'note'] as const).map((kind) => (
                <button
                  key={kind}
                  type="button"
                  onClick={() => {
                    onFormatAction({ type: 'insertCallout', kind });
                    setOpenPopover(null);
                  }}
                  className="h-7 px-2.5 rounded-md text-[11.5px] font-medium bg-[var(--bg-surface-subtle)] border border-[var(--border-subtle)] text-[var(--text-primary)] hover:border-[var(--accent)] cursor-pointer"
                >
                  {kind[0].toUpperCase() + kind.slice(1)}
                </button>
              ))}
              <button type="button" onClick={() => setOpenPopover(null)} className="h-7 px-2 text-[var(--text-muted)] cursor-pointer">
                Cancel
              </button>
            </div>
          )}
          </section>
          </div>
        </WorkDialog>
      )}
    </div>
  );
};

function TablePicker({insert,cancel}:{insert:(rows:number,cols:number)=>void;cancel:()=>void}) {
  const [rows,setRows] = useState('3');
  const [cols,setCols] = useState('3');
  const [hover,setHover] = useState<number>();
  const height = hover===undefined?Number(rows):Math.floor(hover/6)+1;
  const width = hover===undefined?Number(cols):hover%6+1;
  return <form className="table-picker" onSubmit={event=>{
    event.preventDefault();
    insert(Number(rows),Number(cols));
  }}>
    <div className="table-grid" onMouseLeave={()=>setHover(undefined)}>
      {Array.from({length:30},(_,i)=>{
        const r=Math.floor(i/6)+1, c=i%6+1;
        return <button key={i} type="button" aria-label={`Insert ${r} by ${c} table`}
          data-filled={r<=height&&c<=width} onMouseEnter={()=>setHover(i)}
          onFocus={()=>setHover(i)} onBlur={()=>setHover(undefined)}
          onClick={()=>insert(r,c)}/>;
      })}
      <output>{height} rows × {width} columns</output>
    </div>
    <div className="table-fields">
      <label>Data rows<input required type="number" min={1} max={200} value={rows} onChange={e=>setRows(e.target.value)}/></label>
      <label>Columns<input required type="number" min={1} max={50} value={cols} onChange={e=>setCols(e.target.value)}/></label>
      <small>Includes a separate header row.</small>
    </div>
    <footer><button type="button" onClick={cancel}>Cancel</button><button type="submit">Insert table</button></footer>
  </form>;
}
