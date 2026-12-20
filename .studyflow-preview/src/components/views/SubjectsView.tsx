import { AlertDialog, DropdownMenu, Tabs } from 'radix-ui';
import { Button } from '../ui/button';
import { Progress } from '../ui/progress';
import { Modes, tone, WorkDialog } from '../work/Controls';
import { CourseInsights } from '../subjects/CourseInsights';
import { Card } from '../ui/card';
import { studyTime, SyllabusSummary, SubjectNotes, SubjectCards, SubjectPerformance } from '../subjects/SubjectPanels';
import { TasksView } from './TasksView';
import { ChapterDialog, ChapterEntry, chapterStatus } from '../subjects/ChapterEntry';
import { Finder, SubjectTag } from '../work/Controls';
import { focusCredits } from '../../utils/focusCredits';
import { SyllabusCard, SyllabusActions } from '../subjects/SyllabusCard';
import '../learning.css';
import { SyllabusImport } from '../../notes/SyllabusImport';
import { localDay } from '../../domain/dateTime';
import { studyChart } from '../../utils/workspaceMetrics';
import React, { useEffect, useMemo, useState } from 'react';
import {
  PanelRight, ArrowUpDown, Funnel, ListChecks,
  LayoutGrid,
  List,
  Plus,
  Code2,
  ArrowLeft, ChevronDown,
  Check,
  Calendar,
  BookOpen,
  Archive,
  ArchiveRestore,
  ChevronRight,
  Layers,
  X,
  Pencil,
  MoreHorizontal,
  ArrowUp,
  ArrowDown,
  FileText,
  FilePlus,
} from 'lucide-react';
import { useApp } from '../../context/AppContext';
import type { ChapterItem, Subject } from '../../types/studyflow';
import { calculateSubjectProgress } from '../../utils/studyLogic';
import { formatChapterTitle, formatUnitTitle, groupedChapters, isChapterArchived, stripSyllabusNumberPrefix, syllabusUnits } from '../../utils/syllabusHierarchy';
import {
  getChapterStats,
  SUBJECT_ICONS,
  SUBJECT_SWATCHES,
  type ArchiveFilter,
  type DetailTab,
  type RootSectionTab,
} from '../subjects/subjectHelpers';

function parseTab(value:string): DetailTab {
  switch(value) {
    case 'tasks': case 'notes': case 'flashcards': case 'performance': return value;
    default: return 'chapters';
  }
}
function detailTab(id:string|null):DetailTab {
  const [root,subject,tab] = location.hash.split('/');
  return root==='#subjects' && id && subject===encodeURIComponent(id) ? parseTab(tab) : 'chapters';
}

export const SubjectsView: React.FC = () => {
  const {
    subjects,
    sessions,
    focusHistory,
    exams,
    quizzes,
    selectedSubjectId,
    chapterToOpen,
    setChapterToOpen,
    setSelectedSubjectId,
    updateSubject,
    deleteSubject,
    toggleArchiveSubject,
    addUnit, updateUnit, reorderUnit,
    addChapter,
    updateChapter,
    deleteChapter,
    tasks,
    notes, createNote, setNotesSyllabusScope,
    decks,
    flashcards,
    setActiveModal, setExamDraftSubject,
  } = useApp();

  const [chapterSubject, setChapterSubject] = useState('');
  const [statsOpen,setStatsOpen] = useState(false);
  const [compact,setCompact] = useState(()=>window.matchMedia('(max-width: 1100px)').matches);
  useEffect(()=>{
    const media=window.matchMedia('(max-width: 1100px)');
    const sync=()=>setCompact(media.matches);
    media.addEventListener('change',sync);
    return ()=>media.removeEventListener('change',sync);
  },[]);
  const [status,setStatus] = useState('');
  const [sort,setSort] = useState('order');
  const [descending,setDescending] = useState(false);
  const [chapterSearch, setChapterSearch] = useState('');
  const [libraryOverrides, setLibraryOverrides] = useState<Set<string>>(new Set());
  const [rootTab, setRootTab] = useState<RootSectionTab>('subjects');
  const layoutKey = 'studyflow.layout.' + (selectedSubjectId ? 'syllabus.' + selectedSubjectId : rootTab);
  const [layouts, setLayouts] = useState<Record<string,'grid'|'list'>>({});
  function readLayout() {
    try {
      const saved = localStorage.getItem(layoutKey);
      if (saved === 'grid' || saved === 'list') return saved;
    } catch { /* Storage may be unavailable in private browsing. */ }
    return selectedSubjectId ? 'list' : 'grid';
  }
  const viewMode = layouts[layoutKey] ?? readLayout();
  function setViewMode(mode:'grid'|'list') {
    setLayouts(current=>({...current,[layoutKey]:mode}));
    try { localStorage.setItem(layoutKey,mode); } catch { /* Keep the in-memory preference. */ }
  }
  const [archiveFilter, setArchiveFilter] = useState<ArchiveFilter>('active');
  const [chapterArchiveFilter, setChapterArchiveFilter] = useState<ArchiveFilter>('active');
  const [activeTab, setActiveTab] = useState<DetailTab>(()=>detailTab(selectedSubjectId));
  const [chapterDialog, showChapter] = useState<{subjectId:string; id:string; rating?:number} | null>(null);

  // Sidebar and command-palette navigation can also open this view without changing the hash.
  React.useLayoutEffect(()=>{
    const hash = selectedSubjectId ? '#subjects/'+encodeURIComponent(selectedSubjectId)+'/'+activeTab : '#subjects';
    if (location.hash !== hash) history.pushState(null,'',hash);
  },[selectedSubjectId,activeTab]);

  function navigateSubject(id:string|null, tab:DetailTab='chapters') {
    setSelectedSubjectId(id);
    setActiveTab(tab);
    showChapter(null);
    document.querySelector('main')?.scrollTo({top:0});
  }
  useEffect(()=>{
    const sync = () => {
      const [root,,tab] = location.hash.split('/');
      if (root !== '#subjects') return;
      showChapter(null);
      setActiveTab(parseTab(tab));
      document.querySelector('main')?.scrollTo({top:0});
    };
    window.addEventListener('hashchange',sync);
    return ()=>window.removeEventListener('hashchange',sync);
  },[]);

  // Add Chapter popup state
  const [chapterModalOpen, setChapterModalOpen] = useState(false);
  const [newChapterSubjectId, setNewChapterSubjectId] = useState<string>('');
  const [newChapterUnitId, setNewChapterUnitId] = useState('');
  const [editChapterUnitId, setEditChapterUnitId] = useState('');
  const [unitDraft, setUnitDraft] = useState<{ subjectId: string; unitId?: string; title: string } | null>(null);
  const [unitOverrides, setUnitOverrides] = useState<Set<string>>(() => new Set());
  const [openUnitMenuId, setOpenUnitMenuId] = useState<string | null>(null);
  const [newChapterTitle, setNewChapterTitle] = useState('');
  const [newChapterTopics, setNewChapterTopics] = useState('');

  // Edit Subject popup state
  const [editingSubject, setEditingSubject] = useState<Subject | null>(null);
  const [editSubCode, setEditSubCode] = useState('');
  const [editSubName, setEditSubName] = useState('');
  const [editSubInstructor, setEditSubInstructor] = useState('');
  const [editSubCurrentGrade, setEditSubCurrentGrade] = useState('');
  const [editSubTargetGrade, setEditSubTargetGrade] = useState('');
  const [editSubColor, setEditSubColor] = useState(SUBJECT_SWATCHES[0]);

  // Edit Chapter popup state
  const [editingChapter, setEditingChapter] = useState<{ subjectId: string; chapter: ChapterItem } | null>(null);
  const [editChapterTitle, setEditChapterTitle] = useState('');

  // Delete confirmation popup state
  const [deleteTarget, updateDeleteTarget] = useState<
    | { kind: 'subject'; subject: Subject }
    | { kind: 'chapter'; subjectId: string; chapter: ChapterItem }
    | null
  >(null);

  const deleteTrigger = React.useRef<HTMLElement | null>(null);
  function setDeleteTarget(target: typeof deleteTarget) {
    if (target && document.activeElement instanceof HTMLElement) deleteTrigger.current = document.activeElement;
    updateDeleteTarget(target);
  }

  const activeSubject = selectedSubjectId
    ? subjects.find((s) => s.id === selectedSubjectId) ?? null
    : null;

  const chapterOwner = subjects.find(s=>s.id===chapterDialog?.subjectId);
  const dialogChapter = chapterOwner?.chapters.find(c=>c.id===chapterDialog?.id);

  useEffect(() => {
    if (!chapterToOpen) return;
    if (activeSubject?.chapters.some(chapter => chapter.id === chapterToOpen)) {
      setActiveTab('chapters');
      showChapter({subjectId:activeSubject.id,id:chapterToOpen});
    }
    setChapterToOpen(null);
  }, [activeSubject, chapterToOpen, setChapterToOpen]);

  // Reset chapter archive filter when switching subjects
  useEffect(() => {
    setChapterArchiveFilter('active');
    setStatus('');
    setChapterSearch('');
    setUnitOverrides(new Set());
  }, [selectedSubjectId]);
  const surfaceStyle: React.CSSProperties = {
    backgroundColor: 'var(--bg-surface)',
    border: '1px solid var(--border-subtle)',
  };

  const inputStyle: React.CSSProperties = {
    backgroundColor: 'var(--bg-surface-subtle)',
    border: '1px solid var(--border-subtle)',
    color: 'var(--text-primary)',
  };

  function upcomingExam(subjectId: string) {
    const today = localDay();
    return exams.filter(exam => exam.subjectId === subjectId && exam.date >= today)
      .sort((a, b) => a.date.localeCompare(b.date))[0];
  }

  function examDaysRemaining(date?: string) {
    return date ? Math.max(0, Math.ceil((Date.parse(`${date}T00:00:00Z`) - Date.parse(`${localDay()}T00:00:00Z`)) / 86400000)) : NaN;
  }

  function weeklyProgress(id: string) {
    const blocks = sessions.filter((s) => s.subjectId === id && s.countsTowardStudy !== false);
    const history = focusHistory.filter((h) => h.subjectId === id);
    const weekly = studyChart('weekly', blocks, history, { creditCompletedBlocks: false });
    const total = weekly.reduce((sum, day) => sum + day.planned, 0);
    const completed = weekly.reduce((sum, day) => sum + day.actual, 0);
    return {
      total: +total.toFixed(2),
      completed: +completed.toFixed(2),
      percent: total ? Math.min(100, Math.round((100 * completed) / total)) : 0,
    };
  }

  const openAddChapterModal = (preferredSubjectId?: string, preferredUnitId?: string) => {
    const fallbackId =
      preferredSubjectId ??
      activeSubject?.id ??
      subjects.find((s) => !s.archived)?.id ??
      subjects[0]?.id ??
      '';
    setNewChapterSubjectId(fallbackId);
    setNewChapterUnitId(preferredUnitId ?? subjects.filter(subject => subject.id === fallbackId).flatMap(syllabusUnits).find(unit => !unit.archived)?.id ?? '');
    setNewChapterTitle('');
    setNewChapterTopics('');
    setChapterModalOpen(true);
  };

  const handleCreateChapterSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newChapterSubjectId || !newChapterTitle.trim() || !newChapterUnitId) return;
    const topics = newChapterTopics
      .split('\n')
      .map((line) => line.trim())
      .filter(Boolean);
    addChapter(newChapterSubjectId, newChapterTitle.trim(), topics, newChapterUnitId || undefined);
    if (activeSubject) {
      setStatus(''); setChapterSearch(''); setUnitOverrides(new Set([newChapterSubjectId+':'+newChapterUnitId]));
    }
    if (!activeSubject && rootTab === 'chapters') {
      if (chapterSubject) setChapterSubject(newChapterSubjectId);
      setStatus('');
      setChapterSearch('');
      setArchiveFilter('active');
      setLibraryOverrides(new Set([JSON.stringify([newChapterSubjectId,newChapterUnitId])]));
    }
    setChapterModalOpen(false);
    setNewChapterTitle('');
    setNewChapterTopics('');
  };

  const openEditSubjectModal = (sub: Subject) => {
    setEditingSubject(sub);
    setEditSubCode(sub.code);
    setEditSubName(sub.name);
    setEditSubInstructor(sub.instructor);
    setEditSubCurrentGrade(sub.currentGrade);
    setEditSubTargetGrade(sub.targetGrade);
    setEditSubColor(sub.color);
  };

  const handleEditSubjectSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingSubject || !editSubCode.trim() || !editSubName.trim()) return;
    updateSubject(editingSubject.id, {
      code: editSubCode.trim().toUpperCase(),
      name: editSubName.trim(),
      instructor: editSubInstructor.trim() || 'Faculty Instructor',
      currentGrade: editSubCurrentGrade.trim() || '—',
      targetGrade: editSubTargetGrade.trim() || 'A',
      color: editSubColor,
    });
    setEditingSubject(null);
  };

  const openEditChapterModal = (subjectId: string, chapter: ChapterItem) => {
    setEditingChapter({ subjectId, chapter });
    setEditChapterTitle(stripSyllabusNumberPrefix(chapter.title));
    setEditChapterUnitId(chapter.unitId ?? '');
  };

  const handleEditChapterSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingChapter || !editChapterTitle.trim()) return;
    updateChapter(editingChapter.subjectId, editingChapter.chapter.id, editChapterTitle.trim(), editChapterUnitId || undefined);
    setEditingChapter(null);
  };

  const handleConfirmDelete = () => {
    if (!deleteTarget) return;
    if (deleteTarget.kind === 'subject') {
      deleteSubject(deleteTarget.subject.id);
      if (selectedSubjectId === deleteTarget.subject.id) {
        navigateSubject(null);
      }
    } else {
      deleteChapter(deleteTarget.subjectId, deleteTarget.chapter.id);
      if (chapterDialog?.id === deleteTarget.chapter.id) {
        showChapter(null);
      }
    }
    setDeleteTarget(null);
  };

  const fadedIconBtnClass =
    'p-1 rounded-md text-[var(--text-muted)] opacity-75 group-hover:opacity-100 hover:!opacity-100 hover:text-[var(--text-primary)] hover:bg-[var(--bg-surface-hover)] focus-visible:opacity-100 transition-opacity transition-colors';
  const fadedTrashBtnClass =
    'p-1 rounded-md text-[var(--text-muted)] opacity-75 group-hover:opacity-100 hover:!opacity-100 hover:text-rose-600 dark:hover:text-rose-400 hover:bg-rose-500/10 focus-visible:opacity-100 transition-opacity transition-colors';

  // Flattened chapters across all subjects for the root "Chapters" view
  const allChaptersList = useMemo(() => {
    return subjects.flatMap((sub) =>
      sub.chapters.map((chapter, index) => ({
        subject: sub,
        chapter,
        index,
      })),
    );
  }, [subjects]);

  const layoutControl = (
    <Modes label="Layout" value={viewMode} onChange={v => setViewMode(v as 'grid' | 'list')}
      choices={[['grid', 'Grid', LayoutGrid], ['list', 'List', List]]} />
  );

  // Shared Add Chapter Popup Modal
  const addChapterModal = chapterModalOpen ? (
    <WorkDialog label="Add chapter" onDismiss={() => setChapterModalOpen(false)}>
      <div>
        <div
          className="flex items-center justify-between px-5 py-3.5"
          style={{ borderBottom: '1px solid var(--border-subtle)' }}
        >
          <h2
            id="add-chapter-modal-title"
            className="font-display font-semibold text-[15px] text-[var(--text-primary)]"
          >
            Add Chapter
          </h2>
          <button
            type="button"
            onClick={() => setChapterModalOpen(false)}
            aria-label="Close add chapter modal"
            className="p-1 rounded-md text-[var(--text-muted)] hover:text-[var(--text-primary)]"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleCreateChapterSubmit} className="p-5 space-y-3.5">
          <div>
            <label htmlFor="learning-newChapterSubjectId" className="block text-[12px] font-medium text-[var(--text-secondary)] mb-1">
              Subject
            </label>
            <select id="learning-newChapterSubjectId"
              value={newChapterSubjectId}
              onChange={(e) => { const id = e.target.value; setNewChapterSubjectId(id); setNewChapterUnitId(subjects.filter(subject => subject.id === id).flatMap(syllabusUnits).find(unit => !unit.archived)?.id ?? ''); }}
              className="w-full px-2.5 py-2 rounded-lg text-[13px]"
              style={inputStyle}
              required
            >
              {subjects.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.code} · {s.name}
                  {s.archived ? ' (Archived)' : ''}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-[12px] font-medium text-[var(--text-secondary)] mb-1">Unit</label>
            <select aria-label="Chapter unit" value={newChapterUnitId} onChange={e => setNewChapterUnitId(e.target.value)} className="w-full px-2.5 py-2 rounded-lg text-[13px]" style={inputStyle} required>
              <option value="" disabled>Select an active unit</option>
              {subjects.filter(subject => subject.id === newChapterSubjectId).flatMap(subject => groupedChapters(subject)).filter(({unit}) => !unit.archived).map(({unit, number}) => <option key={unit.id} value={unit.id}>{formatUnitTitle(number, unit.title)}</option>)}
            </select>
          </div>
          <div>
            <label htmlFor="learning-newChapterTitle" className="block text-[12px] font-medium text-[var(--text-secondary)] mb-1">
              Chapter Title
            </label>
            <input id="learning-newChapterTitle"
              type="text"
              value={newChapterTitle}
              onChange={(e) => setNewChapterTitle(e.target.value)}
              placeholder="e.g., Randomized & Approximation Algorithms"
              className="w-full px-3 py-2 rounded-lg text-[13px]"
              style={inputStyle}
              autoFocus
              required
            />
          </div>
          <div>
            <label htmlFor="learning-newChapterTopics" className="block text-[12px] font-medium text-[var(--text-secondary)] mb-1">
              Initial Topics (optional, one per line)
            </label>
            <textarea id="learning-newChapterTopics"
              rows={3}
              value={newChapterTopics}
              onChange={(e) => setNewChapterTopics(e.target.value)}
              placeholder={'Las Vegas vs Monte Carlo algorithms\nRandomized QuickSort expected runtime'}
              className="w-full px-3 py-2 rounded-lg text-[12.5px] resize-none"
              style={inputStyle}
            />
          </div>
          <div className="flex justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={() => setChapterModalOpen(false)}
              className="px-3.5 py-1.5 rounded-lg text-[13px] text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)]"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={!newChapterTitle.trim() || !newChapterSubjectId || !newChapterUnitId}
              className="px-4 py-1.5 rounded-lg text-[13px] font-medium disabled:opacity-40"
              style={{ backgroundColor: 'var(--accent)', color: 'var(--accent-fg)' }}
            >
              Add Chapter
            </button>
          </div>
        </form>
      </div>
    </WorkDialog>
  ) : null;
  const editSubjectModal = editingSubject ? (
    <WorkDialog label="Edit subject" onDismiss={() => setEditingSubject(null)}>
      <div>
        <div
          className="flex items-center justify-between px-5 py-3.5"
          style={{ borderBottom: '1px solid var(--border-subtle)' }}
        >
          <h2
            id="edit-subject-modal-title"
            className="font-display font-semibold text-[15px] text-[var(--text-primary)]"
          >
            Edit Subject
          </h2>
          <button
            type="button"
            onClick={() => setEditingSubject(null)}
            aria-label="Close edit subject modal"
            className="p-1 rounded-md text-[var(--text-muted)] hover:text-[var(--text-primary)]"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleEditSubjectSubmit} className="p-5 space-y-3.5">
          <div className="grid grid-cols-3 gap-3">
            <div>
              <label htmlFor="learning-editSubCode" className="block text-[12px] font-medium text-[var(--text-secondary)] mb-1">
                Code
              </label>
              <input id="learning-editSubCode"
                type="text"
                value={editSubCode}
                onChange={(e) => setEditSubCode(e.target.value)}
                className="w-full px-3 py-2 rounded-lg text-[13px]"
                style={inputStyle}
                autoFocus
                required
              />
            </div>
            <div className="col-span-2">
              <label htmlFor="learning-editSubName" className="block text-[12px] font-medium text-[var(--text-secondary)] mb-1">
                Subject Title
              </label>
              <input id="learning-editSubName"
                type="text"
                value={editSubName}
                onChange={(e) => setEditSubName(e.target.value)}
                className="w-full px-3 py-2 rounded-lg text-[13px]"
                style={inputStyle}
                required
              />
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label htmlFor="learning-editSubInstructor" className="block text-[12px] font-medium text-[var(--text-secondary)] mb-1">
                Instructor
              </label>
              <input id="learning-editSubInstructor"
                type="text"
                value={editSubInstructor}
                onChange={(e) => setEditSubInstructor(e.target.value)}
                className="w-full px-3 py-2 rounded-lg text-[13px]"
                style={inputStyle}
              />
            </div>
            <p className="self-center text-[12px] text-[var(--text-muted)]">Weekly study targets follow your calendar plan.</p>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label htmlFor="learning-editSubCurrentGrade" className="block text-[12px] font-medium text-[var(--text-secondary)] mb-1">
                Current Grade
              </label>
              <input id="learning-editSubCurrentGrade"
                type="text"
                value={editSubCurrentGrade}
                onChange={(e) => setEditSubCurrentGrade(e.target.value)}
                className="w-full px-3 py-2 rounded-lg text-[13px] font-mono-num"
                style={inputStyle}
              />
            </div>
            <div>
              <label htmlFor="learning-editSubTargetGrade" className="block text-[12px] font-medium text-[var(--text-secondary)] mb-1">
                Target Grade
              </label>
              <input id="learning-editSubTargetGrade"
                type="text"
                value={editSubTargetGrade}
                onChange={(e) => setEditSubTargetGrade(e.target.value)}
                className="w-full px-3 py-2 rounded-lg text-[13px] font-mono-num"
                style={inputStyle}
              />
            </div>
          </div>
          <div>
            <label className="block text-[12px] font-medium text-[var(--text-secondary)] mb-1.5">
              Subject Color
            </label>
            <div className="flex items-center gap-2">
              {SUBJECT_SWATCHES.map((c) => (
                <button
                  key={c}
                  type="button"
                  onClick={() => setEditSubColor(c)}
                  aria-label={`Color ${c}`} aria-pressed={editSubColor === c}
                  className="w-6 h-6 rounded-full transition-transform hover:scale-110"
                  style={{
                    backgroundColor: c,
                    outline: editSubColor === c ? '2px solid var(--text-primary)' : 'none',
                    outlineOffset: 2,
                  }}
                />
              ))}
            </div>
          </div>
          <div className="flex justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={() => setEditingSubject(null)}
              className="px-3.5 py-1.5 rounded-lg text-[13px] text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)]"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={!editSubCode.trim() || !editSubName.trim()}
              className="px-4 py-1.5 rounded-lg text-[13px] font-medium disabled:opacity-40"
              style={{ backgroundColor: 'var(--accent)', color: 'var(--accent-fg)' }}
            >
              Save Changes
            </button>
          </div>
        </form>
      </div>
    </WorkDialog>
  ) : null;
  const editChapterModal = editingChapter ? (
    <WorkDialog label="Edit chapter" onDismiss={() => setEditingChapter(null)}>
      <div>
        <div
          className="flex items-center justify-between px-5 py-3.5"
          style={{ borderBottom: '1px solid var(--border-subtle)' }}
        >
          <h2
            id="edit-chapter-modal-title"
            className="font-display font-semibold text-[15px] text-[var(--text-primary)]"
          >
            Edit Chapter
          </h2>
          <button
            type="button"
            onClick={() => setEditingChapter(null)}
            aria-label="Close edit chapter modal"
            className="p-1 rounded-md text-[var(--text-muted)] hover:text-[var(--text-primary)]"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleEditChapterSubmit} className="p-5 space-y-3.5">
          <label className="block text-[12px] font-medium text-[var(--text-secondary)]">Unit
            <select aria-label="Move chapter to unit" value={editChapterUnitId} onChange={e => setEditChapterUnitId(e.target.value)} className="w-full px-2.5 py-2 rounded-lg text-[13px]" style={inputStyle}>
              {subjects.filter(subject => subject.id === editingChapter.subjectId).flatMap(subject => groupedChapters(subject)).filter(({unit}) => !unit.archived || unit.id === editingChapter.chapter.unitId).map(({unit, number}) => <option key={unit.id} value={unit.id}>{formatUnitTitle(number, unit.title)}</option>)}
            </select>
          </label>
          <div>
            <label htmlFor="learning-editChapterTitle" className="block text-[12px] font-medium text-[var(--text-secondary)] mb-1">
              Chapter Title
            </label>
            <input id="learning-editChapterTitle"
              type="text"
              value={editChapterTitle}
              onChange={(e) => setEditChapterTitle(e.target.value)}
              className="w-full px-3 py-2 rounded-lg text-[13px]"
              style={inputStyle}
              autoFocus
              required
            />
          </div>
          <div className="flex justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={() => setEditingChapter(null)}
              className="px-3.5 py-1.5 rounded-lg text-[13px] text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)]"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={!editChapterTitle.trim()}
              className="px-4 py-1.5 rounded-lg text-[13px] font-medium disabled:opacity-40"
              style={{ backgroundColor: 'var(--accent)', color: 'var(--accent-fg)' }}
            >
              Save Changes
            </button>
          </div>
        </form>
      </div>
    </WorkDialog>
  ) : null;

  const deleteConfirmModal = deleteTarget ? (
    <AlertDialog.Root open onOpenChange={open => { if (!open) setDeleteTarget(null); }}>
      <AlertDialog.Portal>
        <AlertDialog.Overlay className="fixed inset-0 z-[100] bg-black/50" />
        <AlertDialog.Content className="work syllabus-alert" onCloseAutoFocus={event => {
          event.preventDefault();
          deleteTrigger.current?.focus({ preventScroll: true });
        }}>
          <AlertDialog.Title className="text-base font-semibold">
            {deleteTarget.kind === 'subject' ? `Delete ${deleteTarget.subject.name}?` : 'Delete chapter?'}
          </AlertDialog.Title>
          <AlertDialog.Description className="my-4 text-sm leading-relaxed text-[var(--text-secondary)]">
            {deleteTarget.kind === 'subject'
              ? `This permanently removes the subject and its ${deleteTarget.subject.chapters.length} chapter${deleteTarget.subject.chapters.length === 1 ? '' : 's'}. Linked tasks, sessions, notes, goals, tests and other records will be kept as unassigned. Archive the subject to keep its syllabus and progress.`
              : `"${deleteTarget.chapter.title}" and its ${deleteTarget.chapter.topics.length} topic${deleteTarget.chapter.topics.length === 1 ? '' : 's'} will be permanently removed. Linked notes will be kept and the chapter link will be cleared.`}
          </AlertDialog.Description>
          <div className="flex justify-end gap-2">
            <AlertDialog.Cancel asChild><Button variant="outline">Cancel</Button></AlertDialog.Cancel>
            <AlertDialog.Action asChild><Button variant="destructive" onClick={handleConfirmDelete}>Delete</Button></AlertDialog.Action>
          </div>
        </AlertDialog.Content>
      </AlertDialog.Portal>
    </AlertDialog.Root>
  ) : null;

  const allModals = (
    <>
      {chapterOwner && dialogChapter && <ChapterDialog sub={chapterOwner} ch={dialogChapter}
        initialRating={chapterDialog?.rating} dismiss={()=>showChapter(null)}
        canMove={!!activeSubject && sort==='order' && !chapterSearch.trim() && !status}/>}
      {addChapterModal}
      {editSubjectModal}
      {editChapterModal}
      {deleteConfirmModal}
    </>
  );

  // =========================================================================
  const query = chapterSearch.trim().toLocaleLowerCase();
  // A search opens matching units. The set records exceptions to the current default.
  const defaultOpen = Boolean(query || status);
  const toggleAll = (keys:string[],open:boolean) => new Set(open===defaultOpen ? [] : keys);
  const matching = (subject:Subject, title:string, available:ChapterItem[]) => {
      const matches = available.filter(ch => (!status || chapterStatus(ch) === status) && (!query ||
        [subject.name, subject.code, title, formatChapterTitle(subject, ch), ...ch.topics.map(t => t.title)]
          .some(text => text.toLocaleLowerCase().includes(query))));
      if (sort !== 'order') {
        const value = (ch:ChapterItem) => sort==='topics' ? ch.topics.length :
          sort==='progress' ? getChapterStats(ch).percent : getChapterStats(ch).avgConfidence;
        matches.sort((a,b)=>(descending ? -1 : 1) * (sort==='name'
          ? stripSyllabusNumberPrefix(a.title).localeCompare(stripSyllabusNumberPrefix(b.title),undefined,{numeric:true,sensitivity:'base'}) : value(a)-value(b)));
      }
      return matches;
  };

  function column(key:string,label:string,reveal?:()=>void) {
    const active = sort===key;
    const Icon = !active ? ArrowUpDown : descending ? ArrowDown : ArrowUp;
    const hint = active && descending ? 'Restore syllabus order' :
      'Sort by '+label.toLowerCase()+' within units, '+(active?'descending':'ascending');
    return <button className="chapter-sort" aria-label={hint} title={hint} data-active={active}
      onClick={()=>{
        setSort(active && descending ? 'order' : key);
        setDescending(active && !descending);
        reveal?.();
      }}>{label}<Icon/></button>;
  }

  const unitHeader = (count:number,collapsed:boolean,toggle:()=>void) => (
    <>
    <div className={viewMode==='list' ? 'unit-tools lesson-head' : 'unit-tools'}>
      <div className="unit-heading">
        {column('name','Chapter',collapsed ? toggle : undefined)}
        <span>{count} {count===1?'unit':'units'}</span>
        <DropdownMenu.Root modal={false}>
          <DropdownMenu.Trigger className="status-filter" aria-label="Filter by chapter status" title="Filter by chapter status" data-active={!!status}><Funnel/>{status || "All statuses"}<ChevronDown/></DropdownMenu.Trigger>
          <DropdownMenu.Portal>
            <DropdownMenu.Content className="chapter-options" sideOffset={6} collisionPadding={10}>
              <DropdownMenu.Label>Chapter status</DropdownMenu.Label>
              <DropdownMenu.RadioGroup value={status} onValueChange={filterStatus}>
                {['','Not started','In progress','Completed','Needs revision'].map(value=>
                  <DropdownMenu.RadioItem key={value} value={value}>
                    {value || 'All statuses'}<DropdownMenu.ItemIndicator><Check/></DropdownMenu.ItemIndicator>
                  </DropdownMenu.RadioItem>)}
              </DropdownMenu.RadioGroup>
            </DropdownMenu.Content>
          </DropdownMenu.Portal>
        </DropdownMenu.Root>
        {status && <button className="status-reset" onClick={()=>filterStatus('')} aria-label="Clear status filter"><X/></button>}
        {count>0 && <Button variant="ghost" size="sm" onClick={toggle}>{collapsed?'Expand all':'Collapse all'}</Button>}
      </div>
      {column('topics','Topics',collapsed ? toggle : undefined)}
      <div className="progress-heading">
        {column('progress','Progress',collapsed ? toggle : undefined)}
      </div>
      {column('rating','Confidence',collapsed ? toggle : undefined)}
      {viewMode==='list' && <span>Actions</span>}
    </div>
    {sort!=='order' && <div className="sort-summary">
      <ArrowUpDown/>Within each unit · {({name:'Chapter title',topics:'Topic count',progress:'Progress',rating:'Confidence'} as Record<string,string>)[sort]} · {descending?'Descending':'Ascending'}
      <button onClick={()=>{setSort('order');setDescending(false)}}>Reset sort</button>
    </div>}
    </>
  );
  function filterStatus(value:string) {
    setStatus(value);
    setLibraryOverrides(new Set());
    setUnitOverrides(new Set());
  }
  // LEVEL 2: SUBJECT DETAIL VIEW (SYLLABUS AND RESOURCES)
  // =========================================================================
  if (activeSubject) {
    const Icon = SUBJECT_ICONS[activeSubject.icon] ?? Code2;
    const activeChapters = activeSubject.chapters.filter((ch) => !isChapterArchived(activeSubject, ch));
    const archivedChapters = activeSubject.chapters.filter((ch) => isChapterArchived(activeSubject, ch));
    const prog = calculateSubjectProgress(activeChapters);
    const subTasks = tasks.filter((t) => t.subjectId === activeSubject.id);
    const subNotes = notes.filter((n) => n.subjectId === activeSubject.id);
    const subDecks = decks.filter((d) => d.subjectId === activeSubject.id);
    const subCards = flashcards.filter((c) => subDecks.some((d) => d.id === c.deckId));
    const nextExam = upcomingExam(activeSubject.id);
    const daysToExam = examDaysRemaining(nextExam?.date);
    const summary = statsOpen && <aside className="study-rail" id="study-stats" aria-label="Study stats" style={tone(activeSubject.color)}>
      <header><h2>Study stats</h2><Button variant="ghost" size="icon-sm" aria-label="Close study stats" onClick={()=>setStatsOpen(false)}><X/></Button></header>
      <SyllabusSummary sub={activeSubject} progress={prog} weekly={weeklyProgress(activeSubject.id)}/>
    </aside>;
    const changeTab = (tab:DetailTab) => navigateSubject(activeSubject.id,tab);

    return (
      <div className="work learning subject-workspace pb-6" style={tone(activeSubject.color)}>
        <header className="subject-heading">
          <nav aria-label="Subject navigation">
            <button aria-label="Back to all subjects" onClick={()=>navigateSubject(null)}><ArrowLeft/>All subjects</button>
            <ChevronRight/>
            <DropdownMenu.Root modal={false}>
              <DropdownMenu.Trigger aria-label="Switch subject">{activeSubject.code || activeSubject.name}<ChevronDown/></DropdownMenu.Trigger>
              <DropdownMenu.Content className="subject-switch" align="start" sideOffset={6}>
                {subjects.map(sub=><DropdownMenu.Item key={sub.id} onSelect={()=>navigateSubject(sub.id,activeTab)}>
                  {sub.name}{sub.archived && ' · Archived'}{sub.id===activeSubject.id && <Check/>}
                </DropdownMenu.Item>)}
              </DropdownMenu.Content>
            </DropdownMenu.Root>
            {activeTab==='chapters' && <Button className="stats-toggle" size="sm" variant="outline" aria-expanded={statsOpen} aria-controls={statsOpen?'study-stats':undefined}
              onClick={()=>setStatsOpen(!statsOpen)}><PanelRight/>Study stats</Button>}
          </nav>
          <div className="subject-identity">
            <span className="syllabus-icon"><Icon className="size-5" /></span>
            <div>
              <h1>{activeSubject.name}</h1>
              <p>{[activeSubject.archived && 'Archived',activeSubject.instructor,
                activeSubject.currentGrade && 'Grade '+activeSubject.currentGrade,activeSubject.targetGrade && 'Target '+activeSubject.targetGrade,
                nextExam && (daysToExam===0 ? 'Exam today' : 'Next exam in '+daysToExam+(daysToExam===1?' day':' days')),
                prog.completed+' of '+prog.total+' topics complete'].filter(Boolean).join(' · ')}</p>
            </div>
          </div>
          <div className="work-actions">
            <SyllabusActions title={activeSubject.name} archived={activeSubject.archived}
              onEdit={()=>openEditSubjectModal(activeSubject)} onArchive={()=>toggleArchiveSubject(activeSubject.id)}
              onDelete={()=>setDeleteTarget({kind:'subject',subject:activeSubject})}/>
          </div>
        </header>
        <Tabs.Root className="subject-tabs work-scope" value={activeTab} onValueChange={v=>changeTab(parseTab(v))}>
          <Tabs.List aria-label="Subject detail tabs">
            {([
              ['chapters','Syllabus',activeChapters.length],
              ['tasks','Tasks',subTasks.length], ['notes','Notes',subNotes.length],
              ['flashcards','Flashcards',subCards.length], ['performance','Performance'],
            ] as const).map(([id,label,count])=>
              <Tabs.Trigger key={id} value={id} aria-label={count===undefined ? label : `${label} (${count})`}>
                {label}{count!==undefined && <span>{count}</span>}
              </Tabs.Trigger>
            )}
          </Tabs.List>
        </Tabs.Root>
        {/* CHAPTERS TAB (Cards styled identically to Subject Cards) */}
        {activeTab === 'chapters' && (
          <div className="syllabus-layout">
          <div className="chapter-library">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <Modes label="Chapter archive filter" value={chapterArchiveFilter}
                onChange={v => setChapterArchiveFilter(v as ArchiveFilter)}
                choices={[['active', `Active (${activeChapters.length})`], ['archived', `Archived (${archivedChapters.length})`, Archive]]} />
              <Finder label="Search chapters" placeholder="Search syllabus…" value={chapterSearch}
                onChange={v=>{setChapterSearch(v);setUnitOverrides(new Set())}} />
              <div className="work-actions">
                <SyllabusImport key={activeSubject.id} subject={activeSubject.id} />
                {layoutControl}
                <Button variant="outline" onClick={()=>setUnitDraft({subjectId:activeSubject.id,title:''})}><Plus/>Add Unit</Button>
                <Button variant="outline" onClick={()=>openAddChapterModal(activeSubject.id)}><Plus/>Add Chapter</Button>
              </div>
            </div>

            {(() => {
              const visibleUnitGroups = groupedChapters(activeSubject).filter(({ unit, chapters }) =>
                chapterArchiveFilter === 'active'
                  ? !unit.archived
                  : Boolean(unit.archived) || chapters.some((ch) => ch.archived),
              );
              const results = visibleUnitGroups.map(({unit,number,chapters}) => matching(activeSubject,
                formatUnitTitle(number,unit.title), chapters.filter(ch=>isChapterArchived(activeSubject,ch) === (chapterArchiveFilter==='archived'))));
              const visibleKeys = visibleUnitGroups.filter((_,i)=>!(query || status) || results[i].length).map(({ unit }) => `${activeSubject.id}:${unit.id}`);
              const allCollapsed =
                visibleKeys.length > 0 && visibleKeys.every((k) => defaultOpen === unitOverrides.has(k));

              return (
                <>
                  {unitDraft?.subjectId === activeSubject.id && (
                    <form
                      className="flex flex-wrap sm:flex-nowrap gap-2 items-center p-3 rounded-xl"
                      style={{
                        backgroundColor: 'var(--bg-surface)',
                        border: '1px solid var(--accent-border)',
                        boxShadow: 'var(--shadow-subtle)',
                      }}
                      onSubmit={(e) => {
                        e.preventDefault();
                        if (!unitDraft.title.trim()) return;
                        if (unitDraft.unitId)
                          updateUnit(activeSubject.id, unitDraft.unitId, { title: unitDraft.title });
                        else addUnit(activeSubject.id, unitDraft.title);
                        setUnitDraft(null);
                      }}
                    >
                      <input
                        aria-label="Unit title"
                        onKeyDown={e => { if (e.key === 'Escape') setUnitDraft(null); }}
                        autoFocus
                        required
                        value={unitDraft.title}
                        onChange={(e) => setUnitDraft({ ...unitDraft, title: e.target.value })}
                        placeholder="e.g., Core Foundations"
                        className="flex-1 min-w-[200px] h-9 px-3 rounded-lg text-[13px] outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
                        style={inputStyle}
                      />
                      <button
                        type="submit"
                        className="h-9 px-3.5 rounded-lg text-[12.5px] font-medium whitespace-nowrap"
                        style={{ backgroundColor: 'var(--accent)', color: 'var(--accent-fg)' }}
                      >
                        {unitDraft.unitId ? 'Save Unit' : 'Create Unit'}
                      </button>
                      <button
                        type="button"
                        onClick={() => setUnitDraft(null)}
                        className="h-9 px-3 rounded-lg text-[12.5px] font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-surface-hover)] whitespace-nowrap"
                      >
                        Cancel
                      </button>
                    </form>
                  )}
                  <div className="chapter-course" style={tone(activeSubject.color)}>
                  {unitHeader(visibleKeys.length,allCollapsed,()=>setUnitOverrides(toggleAll(visibleKeys,allCollapsed)))}
                  {!visibleKeys.length && <p className="p-4">No matching units or chapters</p>}
                  {visibleUnitGroups.map(({ unit, number, chapters }, unitIdx) => {
                    const shown = results[unitIdx];
                    if (!shown.length && (query || status)) return null;
                    const key = `${activeSubject.id}:${unit.id}`;
                    const expanded = defaultOpen !== unitOverrides.has(key);
                    const menuOpen = openUnitMenuId === key;

                    const unitTopicsTotal = shown.reduce(
                      (sum, ch) => sum + ch.topics.length,
                      0,
                    );
                    const unitTopicsDone = shown.reduce(
                      (sum, ch) => sum + ch.topics.filter((t) => t.completed).length,
                      0,
                    );
                    const unitPercent =
                      unitTopicsTotal === 0
                        ? 0
                        : Math.round((unitTopicsDone / unitTopicsTotal) * 100);
                    const unitNoteCount = notes.filter(
                      (n) =>
                        n.subjectId === activeSubject.id &&
                        (n.syllabusLinks?.unitIds?.includes(unit.id) ||
                          shown.some((ch) =>
                            n.syllabusLinks?.chapterIds?.includes(ch.id) || ch.topics.some(t => n.syllabusLinks?.topicIds?.includes(t.id)),
                          )),
                    ).length;

                    const canMoveUnitUp = unitIdx > 0;
                    const canMoveUnitDown = unitIdx < visibleUnitGroups.length - 1;

                    return (
                      <section className="chapter-unit" key={unit.id}>
                        <div className="unit-bar">
                          <button type="button" aria-expanded={expanded} onClick={() => {
                            const copy = new Set(unitOverrides);
                            if (copy.has(key)) copy.delete(key); else copy.add(key);
                            setUnitOverrides(copy);
                          }}>
                            <ChevronRight /><b>Unit {String(number).padStart(2,'0')}</b>
                            <strong>{stripSyllabusNumberPrefix(unit.title)}</strong>
                            <span>{shown.length} {shown.length === 1 ? 'chapter' : 'chapters'}</span>
                            <span className="unit-meter" title={`${unitTopicsDone}/${unitTopicsTotal} topics`}>
                              <Progress value={unitPercent} aria-label="Unit completion"/>{unitPercent}%
                            </span>
                          </button>
                          {!unit.archived && chapterArchiveFilter === 'active' &&
                            <Button variant="ghost" size="icon-sm" aria-label={`Add chapter to ${unit.title}`}
                              onClick={()=>openAddChapterModal(activeSubject.id,unit.id)}><Plus /></Button>}
                              <div className="gl-menu">
                                <DropdownMenu.Root modal={false} open={menuOpen}
                                  onOpenChange={open => setOpenUnitMenuId(open ? key : null)}>
                                  <DropdownMenu.Trigger asChild>
                                    <Button variant="ghost" size="icon-sm" aria-label={`Unit actions for ${stripSyllabusNumberPrefix(unit.title)}`}>
                                      <MoreHorizontal />
                                    </Button>
                                  </DropdownMenu.Trigger>
                                  <DropdownMenu.Content align="end" sideOffset={4} collisionPadding={10}
                                    onCloseAutoFocus={event => { if (unitDraft) event.preventDefault(); }}>
                                    <DropdownMenu.Item
                                      onSelect={() => {
                                        setNotesSyllabusScope({
                                          subjectId: activeSubject.id,
                                          unitId: unit.id,
                                        });
                                        location.hash='notes';
                                      }}
                                    >
                                      <span className="inline-flex items-center gap-2">
                                        <FileText className="w-3.5 h-3.5 text-[var(--text-muted)]" />
                                        View unit notes
                                      </span>
                                      {unitNoteCount > 0 && (
                                        <span className="font-mono-num tabular-nums text-[11.5px] text-[var(--text-muted)]">
                                          {unitNoteCount}
                                        </span>
                                      )}
                                    </DropdownMenu.Item>
                                    <DropdownMenu.Item
                                      onSelect={() => {
                                        createNote(activeSubject.id, 'fld-all', {
                                          title: stripSyllabusNumberPrefix(unit.title),
                                          syllabusLinks: { unitIds: [unit.id] },
                                        });
                                        setNotesSyllabusScope({
                                          subjectId: activeSubject.id,
                                          unitId: unit.id,
                                        });
                                        location.hash='notes';
                                      }}
                                    >
                                      <FilePlus className="w-3.5 h-3.5 text-[var(--text-muted)]" />
                                      New note in unit
                                    </DropdownMenu.Item>

                                    <DropdownMenu.Separator />

                                    <DropdownMenu.Item
                                      onSelect={() => {
                                        setUnitDraft({
                                          subjectId: activeSubject.id,
                                          unitId: unit.id,
                                          title: stripSyllabusNumberPrefix(unit.title),
                                        });
                                      }}
                                    >
                                      <Pencil className="w-3.5 h-3.5 text-[var(--text-muted)]" />
                                      Rename unit
                                    </DropdownMenu.Item>

                                    {visibleUnitGroups.length > 1 && (
                                      <>
                                        <DropdownMenu.Item
                                          disabled={!canMoveUnitUp}
                                          onSelect={() => {
                                            reorderUnit(activeSubject.id, unit.id, -1);
                                          }}
                                        >
                                          <ArrowUp className="w-3.5 h-3.5 text-[var(--text-muted)]" />
                                          Move unit up
                                        </DropdownMenu.Item>
                                        <DropdownMenu.Item
                                          disabled={!canMoveUnitDown}
                                          onSelect={() => {
                                            reorderUnit(activeSubject.id, unit.id, 1);
                                          }}
                                        >
                                          <ArrowDown className="w-3.5 h-3.5 text-[var(--text-muted)]" />
                                          Move unit down
                                        </DropdownMenu.Item>
                                      </>
                                    )}

                                    <DropdownMenu.Separator />

                                    <DropdownMenu.Item
                                      onSelect={() => {
                                        updateUnit(activeSubject.id, unit.id, {
                                          archived: !unit.archived,
                                        });
                                      }}
                                    >
                                      {unit.archived ? (
                                        <>
                                          <ArchiveRestore className="w-3.5 h-3.5 text-[var(--text-muted)]" />
                                          Restore unit
                                        </>
                                      ) : (
                                        <>
                                          <Archive className="w-3.5 h-3.5 text-[var(--text-muted)]" />
                                          Archive unit
                                        </>
                                      )}
                                    </DropdownMenu.Item>
                                  </DropdownMenu.Content>
                                </DropdownMenu.Root>
                              </div>
                        </div>
                        {expanded && <div className={viewMode === 'grid' ? 'lesson-grid' : 'lesson-list'}>
                          {!shown.length && <p className="p-3">No chapters yet</p>}
                          {shown.map((ch) => <ChapterEntry key={ch.id} sub={activeSubject} ch={ch}
                            grid={viewMode === 'grid'} open={rating=>showChapter({subjectId:activeSubject.id,id:ch.id,rating})}
                            edit={() => openEditChapterModal(activeSubject.id,ch)}
                            remove={() => setDeleteTarget({kind:'chapter',subjectId:activeSubject.id,chapter:ch})} />)}
                        </div>}
                      </section>
                    );
                  })}
                  </div>
                </>
              );
            })()}
          </div>
          {summary && (compact ? <WorkDialog sheet label="Study stats" onDismiss={()=>setStatsOpen(false)}>{summary}</WorkDialog> : summary)}
          </div>
        )}

        {activeTab==='tasks' && <TasksView subjectScope={activeSubject.id} key={activeSubject.id}/>}
        {activeTab==='notes' && <SubjectNotes key={activeSubject.id} sub={activeSubject} notes={subNotes}/>}
        {activeTab==='flashcards' && <SubjectCards key={activeSubject.id} decks={subDecks} cards={subCards}/>}
        {activeTab==='performance' && <SubjectPerformance sub={activeSubject} quizzes={quizzes.filter(q=>q.subjectId===activeSubject.id)}/>}
        {allModals}
      </div>
    );
  }

  // =========================================================================
  // LEVEL 1: SUBJECTS & COURSES ROOT (SUBJECTS + CHAPTERS SECTIONS + ARCHIVE)
  // =========================================================================
  const activeSubjectsList = subjects.filter((s) => !s.archived);
  const archivedSubjectsList = subjects.filter((s) => s.archived);
  const visibleSubjects =
    archiveFilter === 'active' ? activeSubjectsList : archivedSubjectsList;

  const activeChaptersAll = allChaptersList.filter(
    ({ subject, chapter }) => !subject.archived && !isChapterArchived(subject, chapter),
  );
  const archivedChaptersAll = allChaptersList.filter(
    ({ subject, chapter }) => isChapterArchived(subject, chapter) || Boolean(subject.archived),
  );
  const selectedCourse = subjects.find(s => s.id === chapterSubject);
  const scope = ({ subject }: { subject: Subject }) => !selectedCourse || selectedCourse.id === subject.id;
  const pool = archiveFilter === 'active' ? activeChaptersAll : archivedChaptersAll;

  const groups = rootTab !== 'chapters' ? [] : subjects.flatMap(subject => {
    if (!scope({subject})) return [];
    const included = new Set(pool.filter(row => row.subject.id === subject.id).map(row => row.chapter.id));
    const units = groupedChapters(subject).flatMap(({ unit, number, chapters }) => {
      const title = formatUnitTitle(number, unit.title);
      const available = chapters.filter(ch => included.has(ch.id));
      const matches = matching(subject,title,available);
      return matches.length ? [{ unit, title, available, number, chapters: matches, key: JSON.stringify([subject.id, unit.id]) }] : [];
    });
    return units.length ? [{ subject, units }] : [];
  });
  const keys = groups.flatMap(g => g.units.map(u => u.key));
  const allFolded = keys.length > 0 && keys.every(key => defaultOpen === libraryOverrides.has(key));

  const today = localDay();
  const lastStudy = new Map<string, string>();
  if (viewMode === 'list' && rootTab === 'subjects') {
    for (const entry of focusHistory) {
      if (!entry.subjectId) continue;
      for (const { day, seconds } of focusCredits(entry)) {
        if (seconds > 0 && day <= today && day > (lastStudy.get(entry.subjectId) ?? '')) {
          lastStudy.set(entry.subjectId, day);
        }
      }
    }
  }

  const showInsights = rootTab === 'subjects' && archiveFilter === 'active' && activeSubjectsList.length > 0;
  return (
    <div className="work learning course-home pb-6">
      <header className="work-header">
        <div>
          <h1>Subjects &amp; Courses</h1>
          <p><b>{activeSubjectsList.length}</b> active subjects · <b>{activeChaptersAll.length}</b> active chapters
            {archivedSubjectsList.length > 0 && <> · <b>{archivedSubjectsList.length}</b> archived subjects</>}
          </p>
        </div>
        <div className="work-actions">
          {layoutControl}
          {rootTab === 'chapters' ? (
            <Button onClick={() => openAddChapterModal(selectedCourse?.id)} disabled={!subjects.length}><Plus />Add Chapter</Button>
          ) : (
            <Button onClick={() => setActiveModal('create_subject')}><Plus />Add Subject</Button>
          )}
        </div>
      </header>
      <div className="work-header">
        <Modes label="Subjects or chapters view" value={rootTab} onChange={v => setRootTab(v as RootSectionTab)}
          choices={[['subjects', `Subjects (${activeSubjectsList.length})`, Layers], ['chapters', `Chapters (${activeChaptersAll.length})`, BookOpen]]} />
        <Modes label="Active or archived filter" value={archiveFilter} onChange={v => setArchiveFilter(v as ArchiveFilter)}
          choices={[
            ['active', `Active (${rootTab === 'subjects' ? activeSubjectsList.length : activeChaptersAll.filter(scope).length})`],
            ['archived', `Archived (${rootTab === 'subjects' ? archivedSubjectsList.length : archivedChaptersAll.filter(scope).length})`, Archive],
          ]} />
      </div>

      {/* SUBJECTS SECTION */}
      {rootTab === 'subjects' && (
        visibleSubjects.length === 0 ? (
          <div className="rounded-xl p-10 text-center space-y-2.5" style={surfaceStyle}>
            <p className="text-[13.5px] font-medium text-[var(--text-primary)]">
              {archiveFilter === 'archived' ? 'No archived subjects' : 'No active subjects yet'}
            </p>
            <p className="text-[12px] text-[var(--text-muted)]">
              {archiveFilter === 'archived'
                ? 'Subjects you archive are kept safely here and can be restored anytime.'
                : 'Add a subject to organize chapters, syllabus topics, notes, and study goals.'}
            </p>
            {archiveFilter === 'active' && (
              <button
                type="button"
                onClick={() => setActiveModal('create_subject')}
                className="mt-1 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[12.5px] font-medium"
                style={{ backgroundColor: 'var(--accent)', color: 'var(--accent-fg)' }}
              >
                <Plus className="w-3.5 h-3.5" /> Add Subject
              </button>
            )}
          </div>
        ) : viewMode === 'grid' ? (
          <div className="syllabus-grid">
            {visibleSubjects.map((sub) => {
              const Icon = SUBJECT_ICONS[sub.icon] ?? Code2;
              const prog = weeklyProgress(sub.id);
              const openTasks = tasks.filter(
                (t) => t.subjectId === sub.id && t.status !== 'done',
              ).length;
              const activeChCount = sub.chapters.filter((c) => !isChapterArchived(sub, c)).length;
              const daysToExam = examDaysRemaining(upcomingExam(sub.id)?.date);

              return (
                <SyllabusCard key={sub.id} icon={Icon} color={sub.color}
                  course title={sub.name} meta={[sub.instructor, sub.archived && 'Archived'].filter(Boolean).join(' · ')}
                  value={sub.currentGrade} archived={sub.archived}
                  onOpen={() => {
                    navigateSubject(sub.id);
                  }}
                  onEdit={() => openEditSubjectModal(sub)}
                  onArchive={() => toggleArchiveSubject(sub.id)}
                  onDelete={() => setDeleteTarget({ kind: 'subject', subject: sub })}
                  label="This week" quantity={[studyTime(prog.completed) || (prog.total ? '0m' : ''), studyTime(prog.total)].filter(Boolean).join(' / ') || 'No plan'}
                  percent={prog.percent}
                  footer={<>
                    <span><BookOpen />{activeChCount} {activeChCount === 1 ? 'chapter' : 'chapters'}</span>
                    <span><ListChecks />{openTasks} {openTasks === 1 ? 'task' : 'tasks'}</span>
                    {Number.isFinite(daysToExam)
                      ? <span><Calendar />{daysToExam ? `Exam in ${daysToExam}d` : 'Exam today'}</span>
                      : <Button variant="ghost" size="sm" aria-label={`Add exam for ${sub.name}`}
                          onClick={() => { setExamDraftSubject(sub.id); setActiveModal('create_exam'); }}>
                          <Plus />Add exam
                        </Button>}
                  </>}
                />
              );
            })}
          </div>
        ) : (
          <Card className="subject-list">
            {visibleSubjects.map(sub => {
              const Icon = SUBJECT_ICONS[sub.icon] ?? Code2;
              const count = sub.chapters.filter(ch => !isChapterArchived(sub, ch)).length;
              const { percent } = weeklyProgress(sub.id);
              const last = lastStudy.get(sub.id);
              const date = last === today ? 'Today' : last
                ? new Date(last + 'T12:00:00').toLocaleDateString(undefined, { dateStyle: 'medium' })
                : sub.lastStudied?.trim();
              return (
                <div className="subject-line" key={sub.id} style={tone(sub.color)}>
                  <span className="syllabus-icon"><Icon className="size-5" /></span>
                  <div className="subject-info">
                    <div><button type="button" onClick={() => {
                      navigateSubject(sub.id);
                    }}>{sub.name}</button>
                    {sub.code && <SubjectTag subject={sub} />}</div>
                    <span>{[sub.instructor?.trim(), `${count} chapter${count === 1 ? '' : 's'}`,
                      studyTime(sub.totalHours)].filter(Boolean).join(' · ')}</span>
                  </div>
                  <div className="subject-date">
                    <span>Last studied</span>
                    <b>{date && !/^(never|—|-)$/i.test(date) ? date : 'No sessions yet'}</b>
                  </div>
                  <div className="subject-week">
                    <span>This week <b>{percent}%</b></span>
                    <Progress value={percent} aria-label={`${sub.name} weekly progress`} />
                  </div>
                  <SyllabusActions title={sub.name} archived={sub.archived}
                    onEdit={() => openEditSubjectModal(sub)}
                    onArchive={() => toggleArchiveSubject(sub.id)}
                    onDelete={() => setDeleteTarget({kind: 'subject', subject: sub})} />
                </div>
              );
            })}
          </Card>
        )
      )}

      {showInsights && (
        <CourseInsights subjects={activeSubjectsList} sessions={sessions} history={focusHistory}
          open={(subjectId, chapterId) => {
            if (chapterId) showChapter({subjectId,id:chapterId});
            else navigateSubject(subjectId);
          }} />
      )}

      {rootTab === 'chapters' && (
        <section className="chapter-library" aria-label="Chapter library">
          <div className="chapter-tools">
            <div role="group" aria-label="Filter chapters by subject">
              <Button variant="ghost" size="sm" aria-pressed={!selectedCourse}
                onClick={() => setChapterSubject('')}><Layers />All subjects <span>{pool.length}</span></Button>
              {subjects.map(sub => {
                const Icon = SUBJECT_ICONS[sub.icon] ?? Code2;
                const count = pool.filter(row => row.subject.id === sub.id).length;
                if (!count && sub.archived && selectedCourse !== sub) return null;
                return <Button key={sub.id} variant="ghost" size="sm" style={tone(sub.color)}
                  aria-pressed={selectedCourse === sub} onClick={() => setChapterSubject(sub.id)}>
                  <Icon />{sub.name} <span>{count}</span>
                </Button>;
              })}
            </div>
            <Finder label="Search chapters" placeholder="Search units, chapters or topics"
              value={chapterSearch} onChange={value => { setChapterSearch(value); setLibraryOverrides(new Set()); }} />
          </div>
          <div className="chapter-course">
            {unitHeader(keys.length,allFolded,()=>setLibraryOverrides(toggleAll(keys,allFolded)))}
          </div>
          {!groups.length && <Card className="chapter-empty">
            <h2>{query || status ? 'No matching chapters' : archiveFilter === 'archived' ? 'No archived chapters' : 'No active chapters yet'}</h2>
            {query || status ? <Button variant="outline" onClick={() => {setChapterSearch('');setStatus('');setLibraryOverrides(new Set())}}>{status ? 'Clear filters' : 'Clear search'}</Button>
              : archiveFilter === 'active' && subjects.length > 0 &&
                <Button onClick={() => openAddChapterModal(selectedCourse?.id)}><Plus />Add Chapter</Button>}
          </Card>}
          {groups.map(({subject, units}) => {
            const Icon = SUBJECT_ICONS[subject.icon] ?? Code2;
            const count = units.reduce((n, u) => n + u.chapters.length, 0);
            return <section className="chapter-course" key={subject.id} style={tone(subject.color)}>
              <header>
                <span className="syllabus-icon"><Icon className="size-5" /></span>
                <h2>{subject.name}</h2>
                <span>{units.length} {units.length === 1 ? 'unit' : 'units'} · {count} {count === 1 ? 'chapter' : 'chapters'}</span>
              </header>
              {units.map(({unit, key, title, number, available, chapters}) => {
                const stats = calculateSubjectProgress(chapters);
                const expanded = defaultOpen !== libraryOverrides.has(key);
                return <section key={key} className="chapter-unit">
                  <div className="unit-bar">
                    <button type="button" aria-expanded={expanded} onClick={() => {
                      const copy = new Set(libraryOverrides);
                      if (copy.has(key)) copy.delete(key); else copy.add(key);
                      setLibraryOverrides(copy);
                    }}>
                      <ChevronRight /><b>Unit {String(number).padStart(2,'0')}</b><strong>{stripSyllabusNumberPrefix(unit.title)}</strong>
                      <span>{chapters.length} {chapters.length === 1 ? 'chapter' : 'chapters'}</span>
                      <span className="unit-meter" title={`${stats.completed}/${stats.total} topics`}><Progress value={stats.percent} aria-label={title}/>{stats.percent}%</span>
                    </button>
                    {archiveFilter === 'active' && <Button size="icon-sm" variant="ghost"
                      aria-label={`Add chapter to ${title}`} title="Add chapter to this unit"
                      onClick={() => openAddChapterModal(subject.id, unit.id)}><Plus /></Button>}
                  </div>
                  {expanded && <div className={viewMode === 'grid' ? 'lesson-grid' : 'lesson-list'}>
                    {chapters.map(ch => <ChapterEntry key={ch.id} sub={subject} ch={ch} open={rating=>showChapter({subjectId:subject.id,id:ch.id,rating})} grid={viewMode === 'grid'}
                      edit={() => openEditChapterModal(subject.id, ch)}
                      remove={() => setDeleteTarget({ kind: 'chapter', subjectId: subject.id, chapter: ch })} />)}
                  </div>}
                </section>;
              })}
            </section>;
          })}
        </section>
      )}

      {allModals}
    </div>
  );
};
