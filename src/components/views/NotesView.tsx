import { NoteFiles } from '../../companion/NoteFiles';
import { buildExcerptPrompt, excerptFromSelection, excerptFromText, MAX_NOTE_EXCERPT, selectionActions, type NoteExcerpt, type SelectionAction } from '../../utils/noteSelection';
import { NoteFolderTree } from './NoteFolderTree';
import { SyllabusLinkPicker } from '../syllabus/SyllabusLinkPicker';
import { formatChapterTitle, groupedChapters, matchesSyllabusScope, syllabusLinkLabels } from '../../utils/syllabusHierarchy';
import { invoke, isTauri } from '@tauri-apps/api/core';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  BookOpen,
  Check,
  ClipboardCheck,
  ExternalLink,
  FileCode2,
  FilePlus2,
  FileSpreadsheet,
  FileText,
  Image as ImageIcon,
  Layers,
  Link2,
  ListTodo,
  Loader2,
  Paperclip,
  Pencil,
  Pin,
  Plus,
  Search,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  Undo2,
  Upload,
  Wand2,
  X,
} from 'lucide-react';
import AssistantMarkdown from '../../assistant/AssistantMarkdown';
import { useAssistant } from '../../assistant/AssistantContext';
import { useApp } from '../../context/AppContext';
import { convertUploadedFileToMarkdown } from '../../notes/fileToMarkdown';
import {
  MarkdownImportModal,
  type MarkdownDestination,
  type PendingMarkdownImport,
} from '../../notes/MarkdownImportModal';
import { PdfPanel } from '../../notes/PdfPanel';
import type { NotesPdfPreviewTestPorts } from '../../notes/NotesPdfLocalPreviewEntry';
import { isSitesBuild } from '../../siteMode';
import {
  detectUnicodeScripts,
  ensureUnicodeFontsForText,
  resolveNoteFontFamily,
  type NoteFontMode,
} from '../../notes/unicodeFonts';
import type { NoteAttachment, NoteDrawingStroke, NoteEditorPrefs } from '../../types/studyflow';
import { NoteDrawingCanvas, type DrawTool } from '../notes/NoteDrawingCanvas';
import { NoteRibbon, type RibbonTab } from '../notes/NoteRibbon';
import {
  applyNoteEditAction,
  createNoteHistory,
  detectActiveFormats,
  pushNoteHistory,
  redoNoteHistory,
  undoNoteHistory,
  type NoteFormatAction,
  type NoteHistoryState,
} from '../notes/noteEditorLogic';

type EditorViewMode = 'preview' | 'edit' | 'split';

function attachmentIcon(type: NoteAttachment['type']) {
  switch (type) {
    case 'pdf':
    case 'doc':
      return FileText;
    case 'markdown':
    case 'text':
      return FileCode2;
    case 'sheet':
      return FileSpreadsheet;
    case 'image':
      return ImageIcon;
    default:
      return Paperclip;
  }
}

// An exact build opt-in. Neither a URL parameter nor stored settings can enable it.
const localPdfPreviewEnabled = !isSitesBuild && import.meta.env.VITE_STUDYFLOW_PDF_LOCAL_PREVIEW === 'true';
const NotesPdfLocalPreviewEntry = React.lazy(() => import('../../notes/NotesPdfLocalPreviewEntry')
  .then(module => ({default: module.NotesPdfLocalPreviewEntry})));

export const NotesView: React.FC<{ readonly pdfPreviewTestPorts?: NotesPdfPreviewTestPorts }> = ({ pdfPreviewTestPorts }) => {
  const {
    folders,
    notes,
    selectedNoteId,
    setSelectedNoteId,
    notesSyllabusScope, setNotesSyllabusScope,
    updateNote,
    createNote,
    deleteNote,
    subjects,
    pushToast,
  } = useApp();
  const { askPip, restructureMarkdown, busy: aiBusy } = useAssistant();

  const [activeFolderId, setActiveFolderId] = useState<string>('fld-all');
  const [searchQuery, setSearchQuery] = useState('');
  const [viewMode, setViewMode] = useState<EditorViewMode>('edit');
  // Temporary files/PDF slide-over drawer (no permanent right sidebar!)
  const [rightPanelOpen, setRightPanelOpen] = useState(false);
  const [rightTab, setRightTab] = useState<'pdf' | 'resources'>('pdf');
  const [propsPopoverOpen, setPropsPopoverOpen] = useState(false);
  const [pipPopoverOpen, setPipPopoverOpen] = useState(false);
  const [ribbonTab, setRibbonTab] = useState<RibbonTab>('home');
  const [ribbonCollapsed, setRibbonCollapsed] = useState(false);
  const [distractionFree, setDistractionFree] = useState(false);
  const [drawActive, setDrawActive] = useState(false);
  const [inkVisible, setInkVisible] = useState(true);
  const [drawTool, setDrawTool] = useState<DrawTool>('pen');
  const [drawColor, setDrawColor] = useState('#DC143C');
  const [drawSize, setDrawSize] = useState(4);
  const [selectionRange, setSelectionRange] = useState<{ start: number; end: number }>({ start: 0, end: 0 });
  const [textHistory, setTextHistory] = useState<NoteHistoryState>(() => createNoteHistory(''));
  const [strokePast, setStrokePast] = useState<NoteDrawingStroke[][]>([]);
  const [strokeFuture, setStrokeFuture] = useState<NoteDrawingStroke[][]>([]);
  const [saveState, setSaveState] = useState<'Saved' | 'Saving...'>('Saved');
  const [pendingImport, setPendingImport] = useState<PendingMarkdownImport | null>(null);
  const [uploadingStatus, setUploadingStatus] = useState('');
  const [addingLink, setAddingLink] = useState(false);
  const [linkUrlInput, setLinkUrlInput] = useState('');
  const [deleteConfirmOpen, setDeleteConfirmOpen] = useState(false);
  const [rightDragActive, setRightDragActive] = useState(false);
  const [aiAction, setAiAction] = useState<'polish' | 'summary' | null>(null);
  const [aiPreview, setAiPreview] = useState<{
    noteId: string;
    content: string;
    originalContent: string;
    label: string;
  } | null>(null);
  const [selectedExcerpt, setSelectedExcerpt] = useState<NoteExcerpt>();

  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const rightFileInputRef = useRef<HTMLInputElement>(null);

  const scopeSubject = subjects.find(subject => subject.id === notesSyllabusScope.subjectId);
  const groups = scopeSubject ? groupedChapters(scopeSubject) : [];
  const filteredNotes = notes
    .filter((n) => {
      if (activeFolderId !== 'fld-all' && n.folderId !== activeFolderId) return false;
      if (!matchesSyllabusScope(n, subjects.find(subject=>subject.id===n.subjectId), notesSyllabusScope)) return false;
      if (
        searchQuery.trim() &&
        !n.title.toLowerCase().includes(searchQuery.toLowerCase()) &&
        !n.content.toLowerCase().includes(searchQuery.toLowerCase())
      ) {
        return false;
      }
      return true;
    })
    .sort((a, b) => Number(b.pinned) - Number(a.pinned));

  const activeNote = filteredNotes.find((n) => n.id === selectedNoteId) ?? filteredNotes[0];
  const activeSubject = subjects.find((s) => s.id === activeNote?.subjectId);
  function createScopedNote() {
    const subjectId = notesSyllabusScope.subjectId || activeSubject?.id || subjects[0]?.id || '';
    const syllabusLinks = notesSyllabusScope.chapterId ? {chapterIds:[notesSyllabusScope.chapterId]} : notesSyllabusScope.unitId ? {unitIds:[notesSyllabusScope.unitId]} : undefined;
    createNote(subjectId, activeFolderId, {syllabusLinks});
    setSearchQuery('');
    setViewMode('edit');
  }

  // Reset undo/redo history and selection when switching notes
  useEffect(() => {
    setSelectedExcerpt(undefined);
    setPropsPopoverOpen(false);
    setPipPopoverOpen(false);
    setDrawActive(false);
    setTextHistory(createNoteHistory(activeNote?.content ?? ''));
    setStrokePast([]);
    setStrokeFuture([]);
    // Preserve Markdown source for editing, but open lesson links as readable titles.
    const hasLink = /(?:^|[^!])\[[^\]\n]+\]\(https?:\/\//i.test(activeNote?.content ?? '');
    setViewMode(hasLink ? 'preview' : 'edit');
  }, [activeNote?.id]);

  // Dismiss modals / popovers / distraction-free mode on Escape
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (deleteConfirmOpen) setDeleteConfirmOpen(false);
      else if (propsPopoverOpen) setPropsPopoverOpen(false);
      else if (pipPopoverOpen) setPipPopoverOpen(false);
      else if (drawActive) setDrawActive(false);
      else if (distractionFree) setDistractionFree(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [deleteConfirmOpen, propsPopoverOpen, pipPopoverOpen, drawActive, distractionFree]);

  // Dynamically load Unicode Noto fonts when non-Latin scripts appear in the note
  const noteFullText = `${activeNote?.title ?? ''}\n${activeNote?.content ?? ''}\n${
    activeNote?.pdf?.pages?.map((p) => p.text).join('\n') ?? ''
  }`;
  const detectedScripts = useMemo(() => detectUnicodeScripts(noteFullText), [noteFullText]);
  useEffect(() => {
    ensureUnicodeFontsForText(noteFullText);
  }, [noteFullText]);

  const effectiveFontMode: NoteFontMode = activeNote?.fontMode ?? 'original';
  const originalFontName = activeNote?.originalFont || activeNote?.pdf?.originalFont;
  const noteFontFamily = useMemo(
    () => resolveNoteFontFamily(effectiveFontMode, originalFontName, noteFullText),
    [effectiveFontMode, originalFontName, noteFullText],
  );

  const allPdfFigures = useMemo(
    () => activeNote?.pdf?.pages?.flatMap((p) => p.figures ?? []) ?? [],
    [activeNote?.pdf?.pages],
  );

  const wordCount = useMemo(() => {
    const cleaned = (activeNote?.content ?? '').trim();
    if (!cleaned) return 0;
    return cleaned.split(/\s+/).filter(Boolean).length;
  }, [activeNote?.content]);

  const editorPrefs: Required<NoteEditorPrefs> = {
    fontSize: activeNote?.editorPrefs?.fontSize ?? 14,
    zoomPercent: activeNote?.editorPrefs?.zoomPercent ?? 100,
    pageWidth: activeNote?.editorPrefs?.pageWidth ?? 'standard',
    ribbonCollapsed: activeNote?.editorPrefs?.ribbonCollapsed ?? ribbonCollapsed,
  };

  const handleChangeEditorPrefs = (patch: Partial<NoteEditorPrefs>) => {
    if (patch.ribbonCollapsed !== undefined) setRibbonCollapsed(patch.ribbonCollapsed);
    if (!activeNote) return;
    updateNote(activeNote.id, {
      editorPrefs: { ...editorPrefs, ...patch },
    });
  };

  const commitContent = useCallback(
    (nextContent: string, pushUndo = true) => {
      if (!activeNote) return;
      if (pushUndo) {
        setTextHistory((prev) => pushNoteHistory(prev, nextContent));
      }
      setSaveState('Saving...');
      updateNote(activeNote.id, { content: nextContent, updatedAt: 'Just now' });
      window.setTimeout(() => setSaveState('Saved'), 450);
    },
    [activeNote, updateNote],
  );

  const handleContentChange = (nextContent: string) => {
    commitContent(nextContent, true);
  };

  const handleUndoText = useCallback(() => {
    if (!activeNote || textHistory.past.length === 0) return;
    const next = undoNoteHistory(textHistory);
    setTextHistory(next);
    commitContent(next.present, false);
  }, [activeNote, textHistory, commitContent]);

  const handleRedoText = useCallback(() => {
    if (!activeNote || textHistory.future.length === 0) return;
    const next = redoNoteHistory(textHistory);
    setTextHistory(next);
    commitContent(next.present, false);
  }, [activeNote, textHistory, commitContent]);

  const activeStrokes = activeNote?.drawings ?? [];

  const handleChangeStrokes = (nextStrokes: NoteDrawingStroke[]) => {
    if (!activeNote) return;
    setStrokePast((prev) => [...prev, activeStrokes].slice(-40));
    setStrokeFuture([]);
    setSaveState('Saving...');
    updateNote(activeNote.id, { drawings: nextStrokes, updatedAt: 'Just now' });
    window.setTimeout(() => setSaveState('Saved'), 450);
  };

  const handleUndoStroke = () => {
    if (!activeNote || strokePast.length === 0) return;
    const previous = strokePast[strokePast.length - 1];
    setStrokePast((prev) => prev.slice(0, -1));
    setStrokeFuture((prev) => [activeStrokes, ...prev].slice(0, 40));
    updateNote(activeNote.id, { drawings: previous, updatedAt: 'Just now' });
  };

  const handleRedoStroke = () => {
    if (!activeNote || strokeFuture.length === 0) return;
    const [next, ...rest] = strokeFuture;
    setStrokePast((prev) => [...prev, activeStrokes].slice(-40));
    setStrokeFuture(rest);
    updateNote(activeNote.id, { drawings: next, updatedAt: 'Just now' });
  };

  const handleClearStrokes = () => {
    if (!activeNote || activeStrokes.length === 0) return;
    handleChangeStrokes([]);
    pushToast('Cleared drawings (Undo available in Draw tab)');
  };

  const handleSyncSelection = () => {
    const ta = textareaRef.current;
    if (!ta || !activeNote) return;
    setSelectionRange({ start: ta.selectionStart, end: ta.selectionEnd });
    setSelectedExcerpt(excerptFromText(activeNote.content.slice(ta.selectionStart, ta.selectionEnd), 'Markdown editor'));
  };
  const capturePreviewSelection = (event: React.SyntheticEvent<HTMLElement>) => {
    setSelectedExcerpt(excerptFromSelection(window.getSelection(),event.currentTarget,'Note preview'));
  };
  const handleAskSelection = (action: SelectionAction) => {
    if (!activeNote || !selectedExcerpt) return;
    const prompt = buildExcerptPrompt(selectedExcerpt,activeNote.title,syllabusLinkLabels(activeSubject,activeNote.syllabusLinks),action,activeNote.id);
    if (!prompt) { pushToast(`Select up to ${MAX_NOTE_EXCERPT.toLocaleString()} characters to ask Pip.`); return; }
    askPip(prompt,{openFloating:true,draftOnly:true,excerptOnly:true});
  };

  const handleAiTransform = async (mode: 'polish' | 'summary') => {
    if (!activeNote || aiBusy || aiAction) return;
    const originalContent = activeNote.content;
    if (!originalContent.trim()) {
      if (mode === 'summary' && activeNote.pdf?.pages?.length) {
        askPip(
          `Create a concise exam cheat sheet (key definitions, formulas, and 3 quick self-check questions) from my note "${activeNote.title}" and its attached PDF.`,
          { openFloating: true },
        );
      }
      return;
    }

    const noteId = activeNote.id;
    const label = mode === 'polish' ? 'AI Polish' : 'Cheat Sheet';
    setAiPreview(null);
    setAiAction(mode);

    const instructions =
      mode === 'polish'
        ? 'Organize headings cleanly, tighten formatting, preserve every fact, equation, and example verbatim, convert tabular data into GFM Markdown tables, format chemical formulas with Unicode subscripts/superscripts, and keep KaTeX math clean.'
        : 'Prepend a concise "## Key Takeaways & Exam Cheat Sheet" section at the very top with: (1) core definitions/concepts, (2) essential formulas or rules, and (3) 3 quick active-recall self-check questions. Then place a horizontal rule (---) and preserve the full original note intact below it.';

    try {
      const result = await restructureMarkdown(originalContent, {
        instructions,
        filterUnwantedImages: false,
      });
      setAiPreview({ noteId, content: result.markdown, originalContent, label });
    } catch (err) {
      pushToast(
        err instanceof Error ? err.message : 'AI note update failed. Check your connection and try again.',
      );
    } finally {
      setAiAction(null);
    }
  };

  const applyAiPreview = () => {
    if (!activeNote || aiPreview?.noteId !== activeNote.id) return;
    if (activeNote.content !== aiPreview.originalContent) {
      pushToast('The note changed during rewriting. Generate a new draft.');
      setAiPreview(null);
      return;
    }
    updateNote(activeNote.id, {
      content: aiPreview.content,
      previousAiRewrite: { content: activeNote.content, label: aiPreview.label },
      updatedAt: 'Just now',
    });
    if (viewMode === 'edit') setViewMode('split');
    setAiPreview(null);
  };

  const handleUndoAi = () => {
    if (!activeNote?.previousAiRewrite) return;
    if (!window.confirm('Replace the current note with the version from before the AI rewrite?')) return;
    updateNote(activeNote.id, {
      content: activeNote.previousAiRewrite.content,
      previousAiRewrite: undefined,
      updatedAt: 'Just now',
    });
    setAiPreview(null);
    pushToast('Restored the previous note version.');
  };

  const activeFormats = useMemo(
    () => detectActiveFormats(activeNote?.content ?? '', selectionRange.start, selectionRange.end),
    [activeNote?.content, selectionRange.start, selectionRange.end],
  );

  const handleFormatAction = useCallback(
    (action: NoteFormatAction) => {
      if (!activeNote) return;
      if (viewMode === 'preview') setViewMode('edit');

      const ta = textareaRef.current;
      const content = activeNote.content;
      const start = ta ? ta.selectionStart : selectionRange.start;
      const end = ta ? ta.selectionEnd : selectionRange.end;
      const result = applyNoteEditAction(content, start, end, action);
      commitContent(result.content, true);
      setSelectionRange({ start: result.selectionStart, end: result.selectionEnd });

      window.requestAnimationFrame(() => {
        if (textareaRef.current) {
          textareaRef.current.focus();
          textareaRef.current.setSelectionRange(result.selectionStart, result.selectionEnd);
        }
      });
    },
    [activeNote, viewMode, selectionRange.start, selectionRange.end, commitContent],
  );

  const handleInsertImageFile = (file: File) => {
    if (!activeNote) return;
    if (file.size > 4 * 1024 * 1024) {
      pushToast('Image is larger than 4 MB. Please use a smaller image.');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string' && reader.result.startsWith('data:image/')) {
        handleFormatAction({
          type: 'insertImage',
          alt: file.name.replace(/\.[^.]+$/, ''),
          src: reader.result,
        });
        pushToast(`Inserted ${file.name}`);
      }
    };
    reader.readAsDataURL(file);
  };

  const handleEditorKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (!(e.ctrlKey || e.metaKey)) return;
    const key = e.key.toLowerCase();
    if (key === 'z' && !e.shiftKey) {
      e.preventDefault();
      handleUndoText();
    } else if (key === 'y' || (key === 'z' && e.shiftKey)) {
      e.preventDefault();
      handleRedoText();
    } else if (key === 'b') {
      e.preventDefault();
      handleFormatAction({ type: 'bold' });
    } else if (key === 'i') {
      e.preventDefault();
      handleFormatAction({ type: 'italic' });
    } else if (key === 'u') {
      e.preventDefault();
      handleFormatAction({ type: 'underline' });
    }
  };

  const openMarkdownImportPrompt = (
    markdown: string,
    sourceLabel?: string,
    detectedFont?: string,
  ) => {
    if (!markdown.trim()) return;
    const label = sourceLabel || activeNote?.pdf?.name || 'Extracted Markdown';
    const suggestedTitle = label.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').trim();
    setPendingImport({
      sourceLabel: label,
      suggestedTitle: suggestedTitle || 'Imported Study Note',
      markdown: markdown.trim(),
      originalFont: detectedFont || originalFontName,
      figures: allPdfFigures,
    });
  };

  const handleUploadFiles = async (fileInput: FileList | File[]) => {
    const files = Array.from(fileInput);
    if (files.length === 0) return;

    const uploadedAttachments: NoteAttachment[] = [];
    const markdownChunks: string[] = [];
    let latestPdf = undefined as PendingMarkdownImport['pdfSource'];
    let latestOriginalFont: string | undefined;

    try {
      for (const file of files) {
        setUploadingStatus(`Processing ${file.name}…`);
        const result = await convertUploadedFileToMarkdown(file, (msg) =>
          setUploadingStatus(msg),
        );
        uploadedAttachments.push(result.attachment);
        if (result.pdfSource) {
          latestPdf = result.pdfSource;
        }
        if (result.originalFont) {
          latestOriginalFont = result.originalFont;
        }
        if (result.markdown.trim()) {
          markdownChunks.push(result.markdown.trim());
        }
      }

      const combinedMarkdown = markdownChunks.join('\n\n---\n\n').trim();

      if (combinedMarkdown) {
        const label =
          files.length === 1 ? files[0].name : `${files.length} uploaded files`;
        const suggestedTitle =
          files.length === 1
            ? files[0].name.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').trim()
            : 'Imported Study Notes';
        const figures = [
          ...allPdfFigures,
          ...(latestPdf?.pages?.flatMap((p) => p.figures ?? []) ?? []),
        ];
        setPendingImport({
          sourceLabel: label,
          suggestedTitle: suggestedTitle || 'Imported Study Note',
          markdown: combinedMarkdown,
          originalFont: latestOriginalFont,
          attachments: uploadedAttachments,
          pdfSource: latestPdf,
          figures,
        });
      } else if (activeNote) {
        // Non-text binary or scanned image-only PDF: attach directly so PDF reader / OCR is immediately usable
        let mergedAttachments = [...activeNote.attachments];
        for (const att of uploadedAttachments) {
          const idx = mergedAttachments.findIndex(
            (a) => a.name.toLowerCase() === att.name.toLowerCase(),
          );
          if (idx >= 0) mergedAttachments[idx] = att;
          else mergedAttachments = [att, ...mergedAttachments];
        }
        updateNote(activeNote.id, {
          attachments: mergedAttachments,
          pdf: latestPdf ?? activeNote.pdf,
          updatedAt: 'Just now',
        });
        pushToast(
          latestPdf
            ? `Attached ${latestPdf.name} (no selectable text — open PDF reader or run OCR)`
            : files.length === 1
              ? `Attached ${files[0].name}`
              : `Attached ${files.length} files`,
        );
      }
    } catch (err) {
      pushToast(`Upload error: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setUploadingStatus('');
    }
  };

  const handleConfirmMarkdownImport = async (destination: MarkdownDestination) => {
    if (!pendingImport) return;

    if (destination.mode === 'clipboard') {
      try {
        await navigator.clipboard.writeText(destination.markdown);
        pushToast('Markdown copied to clipboard');
      } catch {
        pushToast('Could not access clipboard. Use Copy Markdown or Edit Source to copy manually.');
        return;
      }
      setPendingImport(null);
      return;
    }

    if (destination.mode === 'new_note') {
      const updatedAttachments = (pendingImport.attachments ?? []).map((att) =>
        pendingImport.attachments?.length === 1
          ? { ...att, markdown: destination.markdown }
          : att,
      );
      const importScope = destination.subjectId === notesSyllabusScope.subjectId ? notesSyllabusScope : undefined;
      createNote(destination.subjectId, destination.folderId, {
        syllabusLinks: importScope?.chapterId ? { chapterIds: [importScope.chapterId] }
          : importScope?.unitId ? { unitIds: [importScope.unitId] } : undefined,
        title: destination.title,
        content: destination.markdown,
        attachments: updatedAttachments,
        pdf: pendingImport.pdfSource,
        originalFont: pendingImport.originalFont,
        fontMode: 'original',
        tags: ['Imported'],
      });
      setViewMode('preview');
      setPendingImport(null);
      return;
    }

    // Existing note (append or replace)
    const target = notes.find((n) => n.id === destination.noteId);
    if (!target) {
      setPendingImport(null);
      return;
    }

    let mergedAttachments = [...target.attachments];
    for (const att of pendingImport.attachments ?? []) {
      const nextAtt =
        pendingImport.attachments?.length === 1
          ? { ...att, markdown: destination.markdown }
          : att;
      const idx = mergedAttachments.findIndex(
        (a) => a.name.toLowerCase() === nextAtt.name.toLowerCase(),
      );
      if (idx >= 0) mergedAttachments[idx] = nextAtt;
      else mergedAttachments = [nextAtt, ...mergedAttachments];
    }

    const currentTrimmed = target.content.trim();
    const nextContent =
      destination.placement === 'replace' || !currentTrimmed
        ? destination.markdown.trim()
        : `${currentTrimmed}\n\n---\n\n${destination.markdown.trim()}`;

    const patch: Parameters<typeof updateNote>[1] = {
      content: nextContent,
      attachments: mergedAttachments,
      updatedAt: 'Just now',
    };
    if (pendingImport.pdfSource) {
      patch.pdf = pendingImport.pdfSource;
    }
    if (pendingImport.originalFont && !target.originalFont) {
      patch.originalFont = pendingImport.originalFont;
      if (!target.fontMode) patch.fontMode = 'original';
    }

    updateNote(target.id, patch);
    setSelectedNoteId(target.id);
    setViewMode('preview');
    setPendingImport(null);
    pushToast(
      destination.placement === 'replace'
        ? `Replaced content in “${target.title || 'Untitled Note'}”`
        : `Added Markdown to “${target.title || 'Untitled Note'}”`,
    );
  };

  const handleRemoveAttachment = (attId: string) => {
    if (!activeNote) return;
    const removed = activeNote.attachments.find((a) => a.id === attId);
    const nextAttachments = activeNote.attachments.filter((a) => a.id !== attId);
    const patch: Parameters<typeof updateNote>[1] = {
      attachments: nextAttachments,
      updatedAt: 'Just now',
    };
    if (removed && activeNote.pdf && removed.name === activeNote.pdf.name) {
      patch.pdf = undefined;
    }
    updateNote(activeNote.id, patch);
    pushToast('Removed attachment');
  };

  const handleAddLinkSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeNote) return;
    const raw = linkUrlInput.trim();
    if (!raw) return;
    try {
      const normalizedUrl = /^https?:\/\//i.test(raw) ? raw : `https://${raw}`;
      const url = new URL(normalizedUrl);
      if (url.protocol !== 'http:' && url.protocol !== 'https:') {
        pushToast('Enter an HTTP or HTTPS address.');
        return;
      }
      updateNote(activeNote.id, {
        linkedResources: [...new Set([...activeNote.linkedResources, url.href])],
        updatedAt: 'Just now',
      });
      setLinkUrlInput('');
      setAddingLink(false);
      pushToast('Resource link saved');
    } catch {
      pushToast('Please enter a valid URL.');
    }
  };

  const handleRemoveLink = (urlToRemove: string) => {
    if (!activeNote) return;
    updateNote(activeNote.id, {
      linkedResources: activeNote.linkedResources.filter((r) => r !== urlToRemove),
      updatedAt: 'Just now',
    });
  };

  const openNoteLink = (event: React.MouseEvent<HTMLElement>) => {
    const anchor = (event.target as Element).closest('a[href]');
    if (!anchor || !isTauri()) return;
    event.preventDefault();
    const url = anchor.getAttribute('href') ?? '';
    if (!/^https?:\/\//i.test(url)) {
      pushToast('Only web links can open in your browser.');
      return;
    }
    void invoke('open_note_link', { url }).catch(() => pushToast('Could not open this link.'));
  };

  const normalizedPreviewMarkdown = useMemo(() => {
    return activeNote?.content?.trim() ?? '';
  }, [activeNote?.content]);

  const totalResourceCount =
    (activeNote?.attachments.length ?? 0) + (activeNote?.linkedResources.length ?? 0);

  const pageWidthClass =
    editorPrefs.pageWidth === 'narrow'
      ? 'max-w-[56ch] mx-auto'
      : editorPrefs.pageWidth === 'standard'
        ? 'max-w-[78ch] mx-auto'
        : editorPrefs.pageWidth === 'wide'
          ? 'max-w-[104ch] mx-auto'
          : 'max-w-none';

  return (
    <div
      className={
        distractionFree
          ? 'fixed inset-0 z-50 flex flex-col overflow-hidden'
          : 'rounded-xl overflow-hidden flex flex-col lg:flex-row lg:h-[calc(100vh-36px)] min-h-[580px] relative'
      }
      style={{
        backgroundColor: 'var(--bg-surface)',
        border: distractionFree ? 'none' : '1px solid var(--border-subtle)',
      }}
    >
      {/* PANEL 1: Folders + Notes List (hidden in Distraction-Free mode) */}
      {!distractionFree && (
        <div
          className="w-full lg:w-64 xl:w-72 shrink-0 flex flex-col max-h-64 overflow-y-auto lg:max-h-none"
          style={{
            backgroundColor: 'var(--bg-sidebar)',
            borderRight: '1px solid var(--border-subtle)',
          }}
        >
        <div className="p-3 space-y-2.5" style={{ borderBottom: '1px solid var(--border-subtle)' }}>
          <div className="flex items-center justify-between gap-2">
            <h1 className="font-display text-[15px] font-semibold text-[var(--text-primary)]">
              Notes
            </h1>
            <button
              type="button"
              onClick={() => {
                createScopedNote();
              }}
              aria-label="Create new note"
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[11.5px] font-medium transition-opacity hover:opacity-95 whitespace-nowrap shrink-0"
              style={{ backgroundColor: 'var(--accent)', color: 'var(--accent-fg)' }}
            >
              <Plus className="w-3.5 h-3.5" /> New Note
            </button>
          </div>
          {localPdfPreviewEnabled && <React.Suspense fallback={null}>
            <NotesPdfLocalPreviewEntry testPorts={pdfPreviewTestPorts} />
          </React.Suspense>}
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-[var(--text-muted)] absolute left-2.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search notes…"
              aria-label="Search notes"
              className="w-full h-8 pl-8 pr-7 rounded-lg text-[12px]"
              style={{
                backgroundColor: 'var(--bg-surface)',
                border: '1px solid var(--border-subtle)',
                color: 'var(--text-primary)',
              }}
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                aria-label="Clear search"
                className="absolute right-2 top-1/2 -translate-y-1/2 text-[var(--text-muted)] hover:text-[var(--text-primary)]"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
          <div className="space-y-1">
            {scopeSubject && <select aria-label="Filter notes by chapter" value={notesSyllabusScope.chapterId ?? ''} onChange={e=>setNotesSyllabusScope({...notesSyllabusScope,chapterId:e.target.value || undefined})} className="w-full text-xs rounded px-2 py-1.5 bg-[var(--bg-surface)] border border-[var(--border-subtle)]"><option value="">All chapters</option>{groups.filter(({unit})=>!notesSyllabusScope.unitId || unit.id===notesSyllabusScope.unitId).flatMap(({chapters})=>chapters.map(ch=><option key={ch.id} value={ch.id}>{formatChapterTitle(scopeSubject, ch)}</option>))}</select>}
          </div>
        </div>

        <NoteFolderTree folderId={activeFolderId} select={(scope, id) => {
          setActiveFolderId(id);
          setNotesSyllabusScope(scope);
        }} />

        {/* Notes List */}
        <div className="flex-none lg:flex-1 lg:overflow-y-auto divide-y divide-[var(--border-subtle)]">
          {filteredNotes.length === 0 ? (
            <div className="p-5 text-center space-y-2">
              <div className="text-[12.5px] font-medium text-[var(--text-secondary)]">
                No matching notes
              </div>
              <p className="text-[11.5px] text-[var(--text-muted)]">
                Try clearing the search or create a fresh note.
              </p>
            </div>
          ) : (
            filteredNotes.map((n) => {
              const active = activeNote?.id === n.id;
              const sub = subjects.find((s) => s.id === n.subjectId);
              const fileCount = n.attachments.length + (n.pdf && !n.attachments.some((a) => a.name === n.pdf?.name) ? 1 : 0);
              return (
                <button
                  key={n.id}
                  type="button"
                  onClick={() => setSelectedNoteId(n.id)}
                  className="w-full p-3 text-left transition-colors hover:bg-[var(--bg-surface-hover)]"
                  style={{
                    backgroundColor: active ? 'var(--bg-surface)' : 'transparent',
                  }}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span
                      className="inline-flex items-center gap-1.5 text-[11px] font-medium truncate"
                      style={{ color: sub?.color ?? 'var(--text-muted)' }}
                    >
                      {sub && (
                        <span
                          className="w-1.5 h-1.5 rounded-full shrink-0"
                          style={{ backgroundColor: sub.color }}
                        />
                      )}
                      {sub?.code ?? 'General'}
                    </span>
                    <span className="flex items-center gap-1.5 shrink-0">
                      {fileCount > 0 && (
                        <span className="inline-flex items-center gap-0.5 text-[10.5px] text-[var(--text-muted)] tabular-nums">
                          <Paperclip className="w-3 h-3" />
                          {fileCount}
                        </span>
                      )}
                      {n.pinned && <Pin className="w-3 h-3 text-[var(--accent)]" />}
                    </span>
                  </div>
                  <div
                    dir="auto"
                    className="text-[12.5px] font-semibold text-[var(--text-primary)] line-clamp-1 mt-0.5"
                  >
                    {n.title || 'Untitled Note'}
                  </div>
                  <div className="text-[11px] text-[var(--text-muted)] mt-0.5 truncate">{syllabusLinkLabels(sub,n.syllabusLinks).join(' · ') || n.updatedAt}</div>
                </button>
              );
            })
          )}
        </div>
        </div>
      )}

      {/* PANEL 2: Note Workspace with Collapsible Office/Paint Ribbon */}
      {activeNote ? (
        <div className="note-document flex-1 flex flex-col min-w-0 min-h-[480px] lg:min-h-0 relative">
          {/* Compact Document Header Bar */}
          <div
            className="note-document-header px-3 py-1.5 shrink-0 flex flex-wrap items-center justify-between gap-2 min-w-0"
            style={{ borderBottom: '1px solid var(--border-subtle)' }}
          >
            <div className="flex items-center gap-2 min-w-0 flex-1">
              <input
                type="text"
                dir="auto"
                value={activeNote.title}
                onChange={(e) =>
                  updateNote(activeNote.id, { title: e.target.value, updatedAt: 'Just now' })
                }
                placeholder="Untitled Note…"
                aria-label="Note title"
                className="flex-1 min-w-0 bg-transparent text-[16px] font-semibold tracking-tight text-[var(--text-primary)] focus:outline-none truncate"
                style={{ fontFamily: noteFontFamily }}
              />
              <span className="hidden md:inline-flex items-center gap-1 text-[11px] text-[var(--text-muted)] shrink-0 tabular-nums">
                <Check className="w-3 h-3 text-emerald-500" />
                {saveState} · {wordCount}w
              </span>
            </div>

            {/* Contextual Popover & Temporary Drawer Triggers */}
            <div className="flex items-center gap-1.5 shrink-0 text-[11.5px]">
              {activeNote.previousAiRewrite && !aiAction && (
                <button
                  type="button"
                  onClick={handleUndoAi}
                  className="inline-flex items-center gap-1 rounded-md px-2 h-7 text-[11.5px] font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-surface-hover)] cursor-pointer"
                  style={{ border: '1px solid var(--border-subtle)' }}
                  title={`Revert ${activeNote.previousAiRewrite.label}`}
                >
                  <Undo2 className="w-3 h-3" />
                  <span className="hidden sm:inline">Restore</span>
                </button>
              )}

              {/* Properties Popover Trigger (replaces permanent metadata clutter) */}
              <div className="relative">
                <button
                  type="button"
                  onClick={() => {
                    setPropsPopoverOpen((o) => !o);
                    setPipPopoverOpen(false);
                  }}
                  aria-expanded={propsPopoverOpen}
                  className="inline-flex items-center gap-1 rounded-md px-2 h-7 text-[11.5px] font-medium transition-colors cursor-pointer"
                  style={
                    propsPopoverOpen
                      ? { backgroundColor: 'var(--accent-soft)', color: 'var(--accent)', border: '1px solid var(--accent-border)' }
                      : { backgroundColor: 'var(--bg-surface-subtle)', color: 'var(--text-secondary)', border: '1px solid var(--border-subtle)' }
                  }
                  title="Note properties, subject, folder & syllabus links"
                >
                  <SlidersHorizontal className="w-3.5 h-3.5" />
                  <span className="hidden sm:inline">Properties</span>
                </button>

                {propsPopoverOpen && (
                  <div
                    role="dialog"
                    aria-label="Note Properties"
                    className="absolute right-0 top-9 z-40 w-80 rounded-xl p-3.5 space-y-3"
                    style={{
                      backgroundColor: 'var(--bg-elevated)',
                      border: '1px solid var(--border-subtle)',
                      boxShadow: 'var(--shadow-floating)',
                    }}
                  >
                    <div className="flex items-center justify-between">
                      <span className="text-[12px] font-semibold text-[var(--text-primary)]">Note Properties</span>
                      <button type="button" onClick={() => setPropsPopoverOpen(false)} aria-label="Close properties" className="p-1 text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer">
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>
                    <div className="space-y-2 text-[12px]">
                      <div>
                        <label className="block text-[11px] text-[var(--text-muted)] mb-1">Subject</label>
                        <select
                          aria-label="Note subject"
                          value={activeNote.subjectId}
                          onChange={(e) => updateNote(activeNote.id, { subjectId: e.target.value, folderId: 'notes' })}
                          className="w-full h-8 rounded-md px-2 bg-[var(--bg-surface-subtle)] border border-[var(--border-subtle)] text-[var(--text-primary)]"
                        >
                          <option value="">No subject</option>
                          {subjects.map((sub) => (
                            <option key={sub.id} value={sub.id}>
                              {sub.code} — {sub.name}
                            </option>
                          ))}
                        </select>
                      </div>
                      <div>
                        <label className="block text-[11px] text-[var(--text-muted)] mb-1">Folder</label>
                        <select
                          aria-label="Move note to folder"
                          value={activeNote.folderId}
                          onChange={(event) => {
                            const folder = folders.find((item) => item.id === event.target.value);
                            const links = activeNote.syllabusLinks;
                            updateNote(activeNote.id, {
                              folderId: event.target.value,
                              syllabusLinks: folder?.unitId ? { ...links, unitIds: [...(links?.unitIds ?? []), folder.unitId] } : links,
                            });
                          }}
                          className="w-full h-8 rounded-md px-2 bg-[var(--bg-surface-subtle)] border border-[var(--border-subtle)] text-[var(--text-primary)]"
                        >
                          <option value="notes">{folders.find((f) => f.id === 'notes')?.name ?? 'General notes'}</option>
                          {folders
                            .filter((f) => f.id !== 'notes' && f.id !== 'fld-all' && (!f.subjectId || f.subjectId === activeNote.subjectId))
                            .map((f) => (
                              <option key={f.id} value={f.id}>
                                {f.name}
                              </option>
                            ))}
                        </select>
                      </div>
                      {activeSubject && (
                        <div>
                          <label className="block text-[11px] text-[var(--text-muted)] mb-1">Syllabus Links</label>
                          <SyllabusLinkPicker
                            key={activeNote.id + activeSubject.id}
                            subject={activeSubject}
                            links={activeNote.syllabusLinks}
                            onChange={(syllabusLinks) => updateNote(activeNote.id, { syllabusLinks })}
                          />
                        </div>
                      )}
                      <div className="pt-2 border-t border-[var(--border-subtle)] text-[11px] text-[var(--text-muted)] space-y-0.5">
                        <div>Updated: {activeNote.updatedAt} · {wordCount} words</div>
                        {detectedScripts.length > 0 && (
                          <div>Scripts: {detectedScripts.map((s) => s.label).join(', ')}</div>
                        )}
                        {originalFontName && <div>Source font: {originalFontName}</div>}
                      </div>
                    </div>
                  </div>
                )}
              </div>

              {/* Study with Pip Popover Trigger */}
              <div className="relative">
                <button
                  type="button"
                  onClick={() => {
                    setPipPopoverOpen((o) => !o);
                    setPropsPopoverOpen(false);
                  }}
                  aria-expanded={pipPopoverOpen}
                  className="inline-flex items-center gap-1 rounded-md px-2 h-7 text-[11.5px] font-medium transition-colors cursor-pointer"
                  style={
                    pipPopoverOpen
                      ? { backgroundColor: 'var(--accent-soft)', color: 'var(--accent)', border: '1px solid var(--accent-border)' }
                      : { backgroundColor: 'var(--bg-surface-subtle)', color: 'var(--text-primary)', border: '1px solid var(--border-subtle)' }
                  }
                  title="Study with Pip actions for this note"
                >
                  {aiAction ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" style={{ color: 'var(--accent)' }} />
                  ) : (
                    <Sparkles className="w-3.5 h-3.5" style={{ color: 'var(--accent)' }} />
                  )}
                  <span className="hidden sm:inline">Pip</span>
                </button>

                {pipPopoverOpen && (
                  <div
                    role="dialog"
                    aria-label="Study with Pip"
                    className="absolute right-0 top-9 z-40 w-64 rounded-xl p-2.5 space-y-1"
                    style={{
                      backgroundColor: 'var(--bg-elevated)',
                      border: '1px solid var(--border-subtle)',
                      boxShadow: 'var(--shadow-floating)',
                    }}
                  >
                    <button
                      type="button"
                      disabled={!activeNote.content.trim() || aiBusy || Boolean(aiAction)}
                      onClick={() => {
                        setPipPopoverOpen(false);
                        void handleAiTransform('polish');
                      }}
                      className="w-full flex items-center gap-2 px-2.5 py-2 rounded-lg text-[12px] text-[var(--text-primary)] hover:bg-[var(--bg-surface-hover)] disabled:opacity-40 cursor-pointer"
                    >
                      <Wand2 className="w-3.5 h-3.5 text-[var(--accent)]" />
                      <span>AI Polish Formatting</span>
                    </button>
                    <button
                      type="button"
                      disabled={(!activeNote.content.trim() && !activeNote.pdf?.pages?.length) || aiBusy || Boolean(aiAction)}
                      onClick={() => {
                        setPipPopoverOpen(false);
                        void handleAiTransform('summary');
                      }}
                      className="w-full flex items-center gap-2 px-2.5 py-2 rounded-lg text-[12px] text-[var(--text-primary)] hover:bg-[var(--bg-surface-hover)] disabled:opacity-40 cursor-pointer"
                    >
                      <BookOpen className="w-3.5 h-3.5 text-[var(--accent)]" />
                      <span>Insert Exam Cheat Sheet</span>
                    </button>
                    <button
                      type="button"
                      disabled={!activeNote.content.trim() && !activeNote.pdf?.pages?.length}
                      onClick={() => {
                        setPipPopoverOpen(false);
                        askPip(
                          `Create 6 high-yield flashcards with concise active-recall hints from my note "${activeNote.title}" and propose a new deck for this note.`,
                          { openFloating: true, sourceNoteId: activeNote.id },
                        );
                      }}
                      className="w-full flex items-center gap-2 px-2.5 py-2 rounded-lg text-[12px] text-[var(--text-primary)] hover:bg-[var(--bg-surface-hover)] disabled:opacity-40 cursor-pointer"
                    >
                      <Layers className="w-3.5 h-3.5 text-[var(--accent)]" />
                      <span>Generate Flashcards</span>
                    </button>
                    <button
                      type="button"
                      disabled={!activeNote.content.trim() && !activeNote.pdf?.pages?.length}
                      onClick={() => {
                        setPipPopoverOpen(false);
                        askPip(
                          `Create a 6-question exam-style mixed practice test (MCQs and short-answer) from my note "${activeNote.title}" with clear explanations, and save it to Practice Tests.`,
                          { openFloating: true, sourceNoteId: activeNote.id },
                        );
                      }}
                      className="w-full flex items-center gap-2 px-2.5 py-2 rounded-lg text-[12px] text-[var(--text-primary)] hover:bg-[var(--bg-surface-hover)] disabled:opacity-40 cursor-pointer"
                    >
                      <ClipboardCheck className="w-3.5 h-3.5 text-[var(--accent)]" />
                      <span>Generate Practice Quiz</span>
                    </button>
                    <button
                      type="button"
                      disabled={!activeNote.content.trim() && !activeNote.pdf?.pages?.length}
                      onClick={() => {
                        setPipPopoverOpen(false);
                        askPip(
                          `Read my note "${activeNote.title}", extract concrete follow-up study tasks, practice problems, or weak areas to review, add them as tasks in StudyFlow under the matching subject, and suggest where they fit in my open schedule.`,
                          { openFloating: true },
                        );
                      }}
                      className="w-full flex items-center gap-2 px-2.5 py-2 rounded-lg text-[12px] text-[var(--text-primary)] hover:bg-[var(--bg-surface-hover)] disabled:opacity-40 cursor-pointer"
                    >
                      <ListTodo className="w-3.5 h-3.5 text-[var(--accent)]" />
                      <span>Extract Study Tasks</span>
                    </button>
                  </div>
                )}
              </div>

              {/* Temporary Files & PDF Drawer Toggle */}
              <button
                type="button"
                onClick={() => setRightPanelOpen((o) => !o)}
                aria-expanded={rightPanelOpen}
                aria-controls="note-right-panel"
                className="inline-flex items-center gap-1 rounded-md px-2 h-7 text-[11.5px] font-medium transition-colors cursor-pointer"
                style={
                  rightPanelOpen
                    ? { backgroundColor: 'var(--accent-soft)', color: 'var(--accent)', border: '1px solid var(--accent-border)' }
                    : { backgroundColor: 'var(--bg-surface-subtle)', color: 'var(--text-secondary)', border: '1px solid var(--border-subtle)' }
                }
                title="Open temporary Files & PDF panel"
              >
                <Paperclip className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">Files</span>
                {totalResourceCount > 0 && <span className="font-mono-num text-[10.5px]">({totalResourceCount})</span>}
              </button>

              <button
                type="button"
                onClick={() => updateNote(activeNote.id, { pinned: !activeNote.pinned })}
                aria-label={activeNote.pinned ? 'Unpin note' : 'Pin note'}
                title={activeNote.pinned ? 'Unpin note' : 'Pin note'}
                className="w-7 h-7 rounded-md flex items-center justify-center hover:bg-[var(--bg-surface-hover)] cursor-pointer"
                style={{ color: activeNote.pinned ? 'var(--accent)' : 'var(--text-muted)' }}
              >
                <Pin className="w-3.5 h-3.5" />
              </button>

              <button
                type="button"
                onClick={() => setDeleteConfirmOpen(true)}
                aria-label="Delete note"
                title="Delete note"
                className="w-7 h-7 rounded-md flex items-center justify-center text-[var(--text-muted)] hover:text-rose-500 hover:bg-[var(--bg-surface-hover)] cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

          {/* Office / Paint-style Collapsible Editing Ribbon */}
          <NoteRibbon
            activeTab={ribbonTab}
            onChangeTab={setRibbonTab}
            collapsed={ribbonCollapsed}
            onToggleCollapsed={() => {
              const next = !ribbonCollapsed;
              setRibbonCollapsed(next);
              handleChangeEditorPrefs({ ribbonCollapsed: next });
            }}
            viewMode={viewMode}
            onChangeViewMode={setViewMode}
            canUndo={textHistory.past.length > 0}
            canRedo={textHistory.future.length > 0}
            onUndo={handleUndoText}
            onRedo={handleRedoText}
            activeFormats={activeFormats}
            onFormatAction={handleFormatAction}
            fontMode={effectiveFontMode}
            originalFontName={originalFontName}
            onChangeFontMode={(mode) => updateNote(activeNote.id, { fontMode: mode })}
            editorPrefs={editorPrefs}
            onChangeEditorPrefs={handleChangeEditorPrefs}
            distractionFree={distractionFree}
            onToggleDistractionFree={() => setDistractionFree((d) => !d)}
            drawActive={drawActive}
            onToggleDrawActive={setDrawActive}
            inkVisible={inkVisible}
            onToggleInkVisible={() => setInkVisible((v) => !v)}
            drawTool={drawTool}
            onChangeDrawTool={setDrawTool}
            drawColor={drawColor}
            onChangeDrawColor={setDrawColor}
            drawSize={drawSize}
            onChangeDrawSize={setDrawSize}
            canUndoStroke={strokePast.length > 0}
            canRedoStroke={strokeFuture.length > 0}
            onUndoStroke={handleUndoStroke}
            onRedoStroke={handleRedoStroke}
            hasStrokes={activeStrokes.length > 0}
            onClearStrokes={handleClearStrokes}
            onInsertImageFile={handleInsertImageFile}
          />

          {selectedExcerpt && (
            <div className="shrink-0 flex flex-wrap items-center gap-2 px-4 py-1.5 border-b border-[var(--border-subtle)] text-xs bg-[var(--bg-surface-subtle)]">
              <span className="flex-1 min-w-0 truncate" title={selectedExcerpt.text}>
                {selectedExcerpt.text.length > MAX_NOTE_EXCERPT
                  ? `Select up to ${MAX_NOTE_EXCERPT.toLocaleString()} characters`
                  : `${selectedExcerpt.source}: ${selectedExcerpt.text}`}
              </span>
              <select
                aria-label="Ask Pip about selected text"
                value=""
                onChange={(e) => {
                  if (e.target.value) handleAskSelection(e.target.value as SelectionAction);
                }}
                className="rounded-lg px-2 h-7 text-xs bg-[var(--accent-soft)] text-[var(--accent)] border border-[var(--accent)]"
                disabled={selectedExcerpt.text.length > MAX_NOTE_EXCERPT}
              >
                <option value="">Ask Pip about selection</option>
                {selectionActions.map((action) => (
                  <option key={action} value={action}>
                    {action}
                  </option>
                ))}
              </select>
              <button
                type="button"
                onClick={() => setSelectedExcerpt(undefined)}
                aria-label="Clear selected excerpt"
                title="Clear selection"
                className="px-2 text-[var(--text-muted)] cursor-pointer"
              >
                ×
              </button>
            </div>
          )}

          {/* Document Body: Preview, Edit, or Split + Interactive Drawing Layer */}
          <div
            className="flex-1 min-h-0 flex relative overflow-hidden"
            style={{ '--note-font-family': noteFontFamily } as React.CSSProperties}
          >
            {(viewMode === 'edit' || viewMode === 'split') && (
              <div
                className={`flex-1 min-w-0 flex flex-col overflow-y-auto ${
                  viewMode === 'split' ? 'border-r border-[var(--border-subtle)]' : ''
                }`}
              >
                <div className={`w-full flex-1 flex flex-col px-6 py-5 ${pageWidthClass}`}>
                  <textarea
                    ref={textareaRef}
                    dir="auto"
                    value={activeNote.content}
                    onChange={(e) => handleContentChange(e.target.value)}
                    onKeyDown={handleEditorKeyDown}
                    onSelect={handleSyncSelection}
                    onKeyUp={handleSyncSelection}
                    onMouseUp={handleSyncSelection}
                    placeholder="Start writing in Markdown, use the ribbon above for formatting, math, tables, or drawings, or open Files to attach a PDF…"
                    aria-label="Note markdown editor"
                    className="flex-1 w-full min-h-[360px] resize-none bg-transparent leading-[1.75] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none"
                    style={{
                      fontFamily: noteFontFamily,
                      fontSize: `${Math.round((editorPrefs.fontSize * editorPrefs.zoomPercent) / 100)}px`,
                    }}
                  />
                </div>
              </div>
            )}

            {aiPreview && aiPreview.noteId === activeNote.id && (
              <section aria-label="AI rewrite preview" className="flex-1 min-w-0 overflow-y-auto px-6 py-5 border-l border-[var(--border-subtle)]">
                <div className="flex flex-wrap items-center gap-3 mb-4">
                  <h2 className="font-semibold">{aiPreview.label} preview</h2>
                  <button type="button" onClick={applyAiPreview} className="rounded-md px-3 py-1 bg-[var(--accent)] text-[var(--accent-fg)] cursor-pointer">
                    Apply rewrite
                  </button>
                  <button type="button" onClick={() => setAiPreview(null)} className="rounded-md border border-[var(--border-subtle)] px-3 py-1 cursor-pointer">
                    Discard
                  </button>
                </div>
                <AssistantMarkdown noteDiagrams text={aiPreview.content} figures={allPdfFigures} allowDataImages dirAuto />
              </section>
            )}

            {(viewMode === 'preview' || viewMode === 'split') && (
              <div className="flex-1 min-w-0 overflow-y-auto px-6 py-5">
                {normalizedPreviewMarkdown ? (
                  <article
                    className={`note-markdown ${pageWidthClass}`}
                    aria-label="Note preview"
                    onClick={openNoteLink}
                    tabIndex={0}
                    onMouseUp={capturePreviewSelection}
                    onKeyUp={capturePreviewSelection}
                    style={{
                      fontSize: `${Math.round((editorPrefs.fontSize * editorPrefs.zoomPercent) / 100)}px`,
                    }}
                  >
                    <AssistantMarkdown
                      noteDiagrams
                      text={normalizedPreviewMarkdown}
                      figures={allPdfFigures}
                      allowDataImages
                      dirAuto
                    />
                  </article>
                ) : (
                  <div className="max-w-md py-10 space-y-3 mx-auto">
                    <div className="text-[14px] font-semibold text-[var(--text-primary)]">
                      This note is empty
                    </div>
                    <p className="text-[12.5px] leading-relaxed text-[var(--text-muted)]">
                      Switch to Edit to write with the formatting ribbon, or open Files to attach and convert a PDF or Word document.
                    </p>
                    <div className="flex flex-wrap items-center gap-2 pt-1">
                      <button
                        type="button"
                        onClick={() => setViewMode('edit')}
                        className="inline-flex items-center gap-1.5 rounded-lg px-3.5 py-2 text-[12px] font-medium cursor-pointer"
                        style={{ backgroundColor: 'var(--accent)', color: 'var(--accent-fg)' }}
                      >
                        <Pencil className="w-3.5 h-3.5" /> Start Writing
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setRightPanelOpen(true);
                          rightFileInputRef.current?.click();
                        }}
                        className="inline-flex items-center gap-1.5 rounded-lg px-3.5 py-2 text-[12px] font-medium text-[var(--text-primary)] hover:bg-[var(--bg-surface-hover)] cursor-pointer"
                        style={{
                          backgroundColor: 'var(--bg-surface-subtle)',
                          border: '1px solid var(--border-subtle)',
                        }}
                      >
                        <Upload className="w-3.5 h-3.5" /> Upload File to Markdown
                      </button>
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* Interactive SVG Drawing Layer */}
            <NoteDrawingCanvas
              strokes={activeStrokes}
              interactive={drawActive}
              visible={inkVisible}
              tool={drawTool}
              color={drawColor}
              size={drawSize}
              onChangeStrokes={handleChangeStrokes}
            />
          </div>
        </div>
      ) : (
        <div className="flex-1 flex flex-col items-center justify-center p-8 text-center space-y-3">
          <div className="text-[15px] font-semibold text-[var(--text-primary)]">{notes.length ? 'No matching notes' : 'No notes yet'}</div>
          <p className="text-[12.5px] text-[var(--text-muted)] max-w-sm">
            Create your first note to start writing in Markdown or importing PDF and Word documents.
          </p>
          <button
            type="button"
            onClick={() => {
              createScopedNote();
            }}
            className="inline-flex items-center gap-1.5 rounded-lg px-4 py-2 text-[12.5px] font-medium"
            style={{ backgroundColor: 'var(--accent)', color: 'var(--accent-fg)' }}
          >
            <Plus className="w-4 h-4" /> Create First Note
          </button>
        </div>
      )}

      {/* Temporary Slide-Over Files & PDF Drawer (replaces permanent right sidebar) */}
      {rightPanelOpen && activeNote && (
        <aside
          id="note-right-panel"
          className="absolute inset-y-0 right-0 z-30 w-full max-w-[390px] min-w-0 flex flex-col overflow-hidden"
          style={{
            backgroundColor: 'var(--bg-elevated)',
            borderLeft: '1px solid var(--border-subtle)',
            boxShadow: 'var(--shadow-floating)',
          }}
          onDragOver={(e) => {
            e.preventDefault();
            setRightDragActive(true);
          }}
          onDragLeave={() => setRightDragActive(false)}
          onDrop={(e) => {
            e.preventDefault();
            setRightDragActive(false);
            if (e.dataTransfer.files?.length) {
              void handleUploadFiles(e.dataTransfer.files);
            }
          }}
        >
          <input
            ref={rightFileInputRef}
            type="file"
            multiple
            accept=".pdf,.docx,.doc,.md,.markdown,.txt,.csv,.tsv,application/pdf,image/*"
            onChange={(e) => {
              if (e.target.files?.length) {
                void handleUploadFiles(e.target.files);
                e.target.value = '';
              }
            }}
            className="hidden"
            aria-label="Add files to note"
          />

          <div
            className="px-3 py-2 shrink-0 flex items-center justify-between gap-2"
            style={{ borderBottom: '1px solid var(--border-subtle)' }}
          >
            <div
              className="flex items-center gap-0.5 p-0.5 rounded-lg text-[11.5px]"
              style={{
                backgroundColor: 'var(--bg-surface)',
                border: '1px solid var(--border-subtle)',
              }}
            >
              <button
                type="button"
                onClick={() => setRightTab('pdf')}
                className="px-2.5 py-1 rounded-md font-medium transition-colors whitespace-nowrap cursor-pointer"
                style={{
                  backgroundColor: rightTab === 'pdf' ? 'var(--accent-soft)' : 'transparent',
                  color: rightTab === 'pdf' ? 'var(--accent)' : 'var(--text-muted)',
                }}
              >
                PDF &amp; MD
              </button>
              <button
                type="button"
                onClick={() => setRightTab('resources')}
                className="px-2.5 py-1 rounded-md font-medium transition-colors whitespace-nowrap tabular-nums cursor-pointer"
                style={{
                  backgroundColor: rightTab === 'resources' ? 'var(--accent-soft)' : 'transparent',
                  color: rightTab === 'resources' ? 'var(--accent)' : 'var(--text-muted)',
                }}
              >
                Files ({totalResourceCount})
              </button>
            </div>

            <div className="flex items-center gap-1.5">
              <button
                type="button"
                disabled={Boolean(uploadingStatus)}
                onClick={() => rightFileInputRef.current?.click()}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-[11.5px] font-medium transition-opacity hover:opacity-95 disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
                style={{ backgroundColor: 'var(--accent)', color: 'var(--accent-fg)' }}
                title="Upload PDF, DOCX, MD, TXT, or CSV (auto-converts to Markdown)"
              >
                {uploadingStatus ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Upload className="w-3.5 h-3.5" />
                )}
                Add File
              </button>
              <button
                type="button"
                onClick={() => setRightPanelOpen(false)}
                aria-label="Close files drawer"
                className="w-7 h-7 rounded-md flex items-center justify-center text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-surface-hover)] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>

          {rightTab === 'pdf' ? (
            <div className="flex-1 min-h-0 flex flex-col">
              <PdfPanel
                key={activeNote.id}
                source={activeNote.pdf}
                save={(pdf) => updateNote(activeNote.id, { pdf, updatedAt: 'Just now' })}
                onUploadFiles={handleUploadFiles}
                onInsertMarkdown={openMarkdownImportPrompt}
                uploadingStatus={uploadingStatus}
                noteFontFamily={noteFontFamily}
                onSelectExcerpt={setSelectedExcerpt}
              />
            </div>
          ) : (
            <div className="flex-1 min-h-0 overflow-y-auto p-3.5 space-y-4">
              {/* Apparent Top Action Controls */}
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  disabled={Boolean(uploadingStatus)}
                  onClick={() => rightFileInputRef.current?.click()}
                  className="inline-flex items-center justify-center gap-1.5 rounded-lg px-3 py-2 text-[12px] font-medium transition-opacity hover:opacity-95 disabled:opacity-50 whitespace-nowrap"
                  style={{ backgroundColor: 'var(--accent)', color: 'var(--accent-fg)' }}
                >
                  <FilePlus2 className="w-3.5 h-3.5" />
                  Upload File
                </button>
                <button
                  type="button"
                  onClick={() => setAddingLink((prev) => !prev)}
                  className="inline-flex items-center justify-center gap-1.5 rounded-lg px-3 py-2 text-[12px] font-medium transition-colors hover:bg-[var(--bg-surface-hover)] whitespace-nowrap"
                  style={{
                    backgroundColor: 'var(--bg-surface)',
                    border: '1px solid var(--border-subtle)',
                    color: 'var(--text-primary)',
                  }}
                >
                  <Link2 className="w-3.5 h-3.5" />
                  Add Link
                </button>
              </div>

              {/* Inline Add Link Form */}
              {addingLink && (
                <form
                  onSubmit={handleAddLinkSubmit}
                  className="rounded-xl p-3 space-y-2"
                  style={{
                    backgroundColor: 'var(--bg-surface)',
                    border: '1px solid var(--border-subtle)',
                  }}
                >
                  <label className="block text-[11.5px] font-medium text-[var(--text-primary)]">
                    Resource URL
                  </label>
                  <input
                    autoFocus
                    required
                    type="text"
                    value={linkUrlInput}
                    onChange={(e) => setLinkUrlInput(e.target.value)}
                    placeholder="https://example.edu/lecture-notes"
                    className="w-full h-8 rounded-lg px-2.5 text-[12px]"
                    style={{
                      backgroundColor: 'var(--bg-surface-subtle)',
                      border: '1px solid var(--border-subtle)',
                      color: 'var(--text-primary)',
                    }}
                  />
                  <div className="flex items-center justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        setAddingLink(false);
                        setLinkUrlInput('');
                      }}
                      className="px-2.5 py-1 text-[11.5px] text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                    >
                      Cancel
                    </button>
                    <button
                      type="submit"
                      className="rounded-lg px-3 py-1 text-[11.5px] font-medium"
                      style={{ backgroundColor: 'var(--accent)', color: 'var(--accent-fg)' }}
                    >
                      Save Link
                    </button>
                  </div>
                </form>
              )}

              {/* Upload progress */}
              {uploadingStatus && (
                <div
                  role="status"
                  className="flex items-center gap-2 rounded-lg px-3 py-2 text-[12px]"
                  style={{
                    backgroundColor: 'var(--accent-soft)',
                    border: '1px solid var(--accent-border)',
                    color: 'var(--accent)',
                  }}
                >
                  <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                  <span className="truncate font-medium">{uploadingStatus}</span>
                </div>
              )}

              <NoteFiles key={activeNote.id+JSON.stringify((activeNote as {phoneAssets?:{id:string}[]}).phoneAssets?.map(a=>a.id))} note={activeNote} update={updateNote} notify={pushToast}/>
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-[12px] font-semibold text-[var(--text-primary)] flex items-center gap-1.5">
                    <Paperclip className="w-3.5 h-3.5 text-[var(--text-muted)]" />
                    Attached Files
                  </span>
                  <span className="tabular-nums text-[11px] text-[var(--text-muted)]">
                    {activeNote.attachments.length}
                  </span>
                </div>

                {activeNote.attachments.length === 0 ? (
                  <div
                    className="rounded-xl p-4 text-center space-y-1.5 transition-colors"
                    style={{
                      backgroundColor: rightDragActive ? 'var(--accent-soft)' : 'var(--bg-surface)',
                      border: rightDragActive
                        ? '1.5px dashed var(--accent)'
                        : '1.5px dashed var(--border-strong)',
                    }}
                  >
                    <div className="text-[12px] font-medium text-[var(--text-secondary)]">
                      Drop files here or click Upload File
                    </div>
                    <div className="text-[11px] text-[var(--text-muted)]">
                      PDF, DOCX, DOC, MD, TXT, CSV, or images
                    </div>
                  </div>
                ) : (
                  <div className="space-y-2">
                    {activeNote.attachments.map((att) => {
                      const Icon = attachmentIcon(att.type);
                      const isActivePdf = activeNote.pdf && activeNote.pdf.name === att.name;
                      return (
                        <div
                          key={att.id}
                          className="group rounded-xl p-2.5 space-y-2"
                          style={{
                            backgroundColor: 'var(--bg-surface)',
                            border: '1px solid var(--border-subtle)',
                          }}
                        >
                          <div className="flex items-start justify-between gap-2">
                            <div className="flex items-start gap-2 min-w-0">
                              <Icon className="w-4 h-4 text-[var(--accent)] shrink-0 mt-0.5" />
                              <div className="min-w-0">
                                <div
                                  className="truncate text-[12px] font-medium text-[var(--text-primary)]"
                                  title={att.name}
                                >
                                  {att.name}
                                </div>
                                <div className="flex flex-wrap items-center gap-1.5 text-[10.5px] text-[var(--text-muted)] mt-0.5">
                                  <span className="font-mono-num">{att.size}</span>
                                  {att.markdown && (
                                    <>
                                      <span aria-hidden="true">·</span>
                                      <span>Markdown ready</span>
                                    </>
                                  )}
                                  {att.originalFont && (
                                    <>
                                      <span aria-hidden="true">·</span>
                                      <span>{att.originalFont}</span>
                                    </>
                                  )}
                                </div>
                              </div>
                            </div>
                            <button
                              type="button"
                              onClick={() => handleRemoveAttachment(att.id)}
                              aria-label={`Remove ${att.name}`}
                              title="Remove file"
                              className="p-1 rounded-md text-[var(--text-muted)] opacity-50 group-hover:opacity-90 hover:!opacity-100 hover:text-rose-500 transition-all shrink-0"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>

                          {(att.markdown || isActivePdf) && (
                            <div className="flex items-center gap-1.5 pt-1 border-t border-[var(--border-subtle)]">
                              {att.markdown && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    openMarkdownImportPrompt(att.markdown!, att.name, att.originalFont)
                                  }
                                  className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-medium transition-colors hover:bg-[var(--bg-surface-hover)]"
                                  style={{
                                    backgroundColor: 'var(--bg-surface-subtle)',
                                    color: 'var(--text-primary)',
                                  }}
                                >
                                  <FilePlus2 className="w-3 h-3" /> Add / AI Order
                                </button>
                              )}
                              {isActivePdf && (
                                <button
                                  type="button"
                                  onClick={() => setRightTab('pdf')}
                                  className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-medium transition-colors hover:bg-[var(--bg-surface-hover)]"
                                  style={{
                                    backgroundColor: 'var(--bg-surface-subtle)',
                                    color: 'var(--accent)',
                                  }}
                                >
                                  <BookOpen className="w-3 h-3" /> Open PDF
                                </button>
                              )}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* Linked Study Resources Section */}
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-[12px] font-semibold text-[var(--text-primary)] flex items-center gap-1.5">
                    <Link2 className="w-3.5 h-3.5 text-[var(--text-muted)]" />
                    Linked Resources
                  </span>
                  <span className="tabular-nums text-[11px] text-[var(--text-muted)]">
                    {activeNote.linkedResources.length}
                  </span>
                </div>

                {activeNote.linkedResources.length === 0 ? (
                  <p className="text-[11.5px] text-[var(--text-muted)]">
                    Save reference articles, lecture videos, or documentation URLs for this note.
                  </p>
                ) : (
                  <div className="space-y-1.5">
                    {activeNote.linkedResources.map((res) => (
                      <div
                        key={res}
                        className="group p-2.5 rounded-lg flex items-center justify-between gap-2 text-[12px]"
                        style={{
                          backgroundColor: 'var(--bg-surface)',
                          border: '1px solid var(--border-subtle)',
                        }}
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          <ExternalLink className="w-3.5 h-3.5 text-[var(--text-muted)] shrink-0" />
                          {/^https?:\/\//i.test(res) ? (
                            <a
                              href={res}
                              onClick={openNoteLink}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="truncate text-[var(--accent)] hover:underline"
                            >
                              {res}
                            </a>
                          ) : (
                            <span className="truncate text-[var(--text-secondary)]">{res}</span>
                          )}
                        </div>
                        <button
                          type="button"
                          onClick={() => handleRemoveLink(res)}
                          aria-label="Remove link"
                          className="p-1 rounded-md text-[var(--text-muted)] opacity-50 group-hover:opacity-90 hover:!opacity-100 hover:text-rose-500 transition-all shrink-0"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}
        </aside>
      )}

      {/* Review, On-Demand AI Restructure & Destination Prompt Modal */}
      {pendingImport && (
        <MarkdownImportModal
          pending={pendingImport}
          notes={notes}
          activeNoteId={activeNote?.id}
          subjects={subjects}
          folders={folders}
          defaultSubjectId={scopeSubject?.id ?? activeSubject?.id ?? subjects[0]?.id ?? ''}
          defaultFolderId={activeFolderId}
          onConfirm={handleConfirmMarkdownImport}
          onClose={() => setPendingImport(null)}
        />
      )}

      {/* In-App Delete Note Confirmation Modal (no window.confirm) */}
      {deleteConfirmOpen && activeNote && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50 backdrop-blur-[2px]"
          onClick={() => setDeleteConfirmOpen(false)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Delete note confirmation"
            className="w-full max-w-sm rounded-xl p-5 space-y-4"
            style={{
              backgroundColor: 'var(--bg-elevated)',
              border: '1px solid var(--border-subtle)',
              boxShadow: 'var(--shadow-floating)',
            }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="space-y-1.5">
              <h2 className="font-display text-[15px] font-semibold text-[var(--text-primary)]">
                Delete note?
              </h2>
              <p className="text-[12.5px] leading-relaxed text-[var(--text-secondary)]">
                Permanently delete <strong className="text-[var(--text-primary)]">{activeNote.title || 'Untitled Note'}</strong> along with its attached files and annotations?
              </p>
            </div>
            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setDeleteConfirmOpen(false)}
                className="px-3.5 py-2 rounded-lg text-[12px] font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)] transition-colors"
                style={{ border: '1px solid var(--border-subtle)' }}
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => {
                  const id = activeNote.id;
                  setDeleteConfirmOpen(false);
                  deleteNote(id);
                  pushToast('Note deleted');
                }}
                className="px-3.5 py-2 rounded-lg text-[12px] font-medium text-white bg-rose-600 hover:bg-rose-700 transition-colors"
              >
                Delete Note
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
