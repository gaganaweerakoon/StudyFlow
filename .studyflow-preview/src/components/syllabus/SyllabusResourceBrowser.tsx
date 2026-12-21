import { usePhone } from '../shell/usePhone';
import { Popover, PopoverContent, PopoverTrigger } from '../ui/popover';
import { Button } from '../ui/button';
import { SUBJECT_ICONS } from '../subjects/subjectHelpers';
import { Finder, ChoiceSelect, Modes, tone } from '../work/Controls';
import '../views/flashcards.css';
import { revealScroll } from '../ui/quietScroll';
import '../learning.css';
import React, { useMemo, useState } from 'react';
import {
  ChevronRight,
  FolderTree, SlidersHorizontal, ChevronDown,
  Layers,
  LayoutGrid,
  Plus,
  RotateCcw,
} from 'lucide-react';
import type { Subject } from '../../types/studyflow';
import {
  formatChapterTitle,
  formatUnitTitle,
  groupedChapters,
  matchesSyllabusScope,
} from '../../utils/syllabusHierarchy';
import {
  resourceGroups,
  resourceTitle,
  type SyllabusResource,
} from '../../utils/syllabusResources';

interface SyllabusResourceBrowserProps<T extends SyllabusResource> {
  subjects: Subject[];
  resources: T[];
  onScope?:(ids:string[]|null)=>void;
  matchesContent?: (item:T,query:string)=>boolean;
  render: (item: T, title: string, query:string) => React.ReactNode;
  label: string;
  createLabel?: string;
  onCreate?: (subject: Subject, chapterId: string) => void;
}

export function SyllabusResourceBrowser<T extends SyllabusResource>({
  subjects,
  resources,
  render, matchesContent,onScope,
  label,
  createLabel,
  onCreate,
}: SyllabusResourceBrowserProps<T>) {
  const [subjectId, setSubjectId] = useState('');
  const [unitId, setUnitId] = useState('');
  const [chapterId, setChapterId] = useState('');
  const [query, setQuery] = useState('');
  const [viewMode, setViewMode] = useState<'grid' | 'syllabus'>('grid');
  const [showEmptyChapters, setShowEmptyChapters] = useState(false);
  const [collapsedKeys, setCollapsedKeys] = useState<Set<string>>(() => new Set());

  const subjectById = useMemo(
    () => new Map(subjects.map((s) => [s.id, s])),
    [subjects],
  );

  const unassigned=subjectId==='__unassigned';
  const subject = subjectId ? subjectById.get(subjectId) : undefined;

  const subjectGroups = useMemo(
    () =>
      subjects.map((sub) => ({
        subject: sub,
        groups: groupedChapters(sub),
      })),
    [subjects],
  );

  const activeGroups = useMemo(
    () => (subject ? groupedChapters(subject) : []),
    [subject],
  );

  const currentUnit = activeGroups.find((g) => g.unit.id === unitId);

  const availableChaptersForSubject = useMemo(() => {
    if (!subject) return [];
    if (currentUnit) return currentUnit.chapters;
    return activeGroups.flatMap((g) => g.chapters);
  }, [subject, activeGroups, currentUnit]);

  const currentChapter = availableChaptersForSubject.find((ch) => ch.id === chapterId);

  const trimmedQuery = query.trim().toLowerCase();

  const filtered = useMemo(
    () =>
      resources.filter((r) => {
        const resSub = subjectById.get(r.subjectId);
        if(unassigned && resSub)return false;
        const matchesScope = matchesSyllabusScope(r, resSub, {
          subjectId: subject?.id ?? '',
          unitId: currentUnit?.unit.id,
          chapterId: currentChapter?.id,
        });
        if (!matchesScope) return false;
        if (!trimmedQuery) return true;
        const displayTitle = resourceTitle(r, resSub, resources).toLowerCase();
        return displayTitle.includes(trimmedQuery) || r.title.toLowerCase().includes(trimmedQuery) || matchesContent?.(r,trimmedQuery);
      }),
    [resources, unassigned, subjectById, subject, currentUnit, currentChapter, trimmedQuery,matchesContent],
  );

  const hasActiveFilters = Boolean(subjectId || unitId || chapterId || trimmedQuery);

  const showEmpty=viewMode==='syllabus' && showEmptyChapters && !unassigned;
  const scopeKey=hasActiveFilters?JSON.stringify(filtered.map(item=>item.id)):'';
  React.useLayoutEffect(()=>{onScope?.(scopeKey?JSON.parse(scopeKey):null)},[scopeKey,onScope]);

  const clearFilters = () => {
    setShowEmptyChapters(false);
    setSubjectId('');
    setUnitId('');
    setChapterId('');
    setQuery('');
  };

  const handleSelectSubject = (nextSubjectId: string) => {
    if(nextSubjectId==='__unassigned')setShowEmptyChapters(false);
    setSubjectId(nextSubjectId);
    setUnitId('');
    setChapterId('');
  };

  const handleSelectUnit = (value: string) => {
    if (!value) {
      setUnitId('');
      setChapterId('');
      return;
    }
    // Supports composite "subjectId::unitId" when picking directly from "All"
    if (value.includes('::')) {
      const [sId, uId] = value.split('::');
      setSubjectId(sId);
      setUnitId(uId);
      setChapterId('');
      return;
    }
    setUnitId(value);
    setChapterId('');
  };

  const handleSelectChapter = (value: string) => {
    if (!value) {
      setChapterId('');
      return;
    }
    if (value.includes('::')) {
      const [sId, uId, cId] = value.split('::');
      setSubjectId(sId);
      setUnitId(uId);
      setChapterId(cId);
      return;
    }
    setChapterId(value);
    if (subject && !unitId) {
      const owningGroup = activeGroups.find((g) => g.chapters.some((ch) => ch.id === value));
      if (owningGroup) setUnitId(owningGroup.unit.id);
    }
  };

  const toggleCollapsed = (key: string) => {
    setCollapsedKeys((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const formatCount = (count: number) => {
    const noun = count === 1 && label.endsWith('s') ? label.slice(0, -1) : label;
    return noun;
  };

  const renderCards = (items: T[]) => (
    <div className="learning-resources grid grid-cols-1 md:grid-cols-2 gap-4">
      {[...items].reverse().map((r) => {
        const resSub = subjectById.get(r.subjectId);
        return <React.Fragment key={r.id}>{render(r, resourceTitle(r, resSub, resources),trimmedQuery)}</React.Fragment>;
      })}
    </div>
  );


  const createActionText = createLabel ?? `New for chapter`;

  const activeScopeBreadcrumb = useMemo(() => {
    const parts: string[] = unassigned?['Unassigned']:[];
    if (subject) parts.push(`${subject.code} ${subject.name}`);
    if (currentUnit) parts.push(formatUnitTitle(currentUnit.number, currentUnit.unit.title));
    if (subject && currentChapter) parts.push(formatChapterTitle(subject, currentChapter));
    return parts.join(' / ');
  }, [subject, currentUnit, currentChapter,unassigned]);

  const visibleSubjects = useMemo(
    () => unassigned?[]:subjects.filter((s) => !subject || s.id === subject.id),
    [subjects, subject,unassigned],
  );

  const unassignedSubjectResources = useMemo(
    () => filtered.filter((r) => !subjectById.has(r.subjectId)),
    [filtered, subjectById],
  );

  return (
    <div className="space-y-4">
      <div className="resource-toolbar">
        <ResourceSubjects subjects={subjects} resources={resources} subjectId={subjectId} handleSelectSubject={handleSelectSubject}
          label={label} query={query} setQuery={setQuery} compact={label==='decks'}>
          <Popover>
            <PopoverTrigger asChild data-slot="button"><Button variant="outline"><SlidersHorizontal/>Filters{(unitId||chapterId)?' ('+(Number(!!unitId)+Number(!!chapterId))+')':''}</Button></PopoverTrigger>
            <PopoverContent align="start" className="work learning-filter-panel">
              <h2>Syllabus filters</h2>
          <ChoiceSelect label="Unit filter" onChange={handleSelectUnit}
            value={subject ? (currentUnit?.unit.id ?? '') : ''}>
              <option value="">All units</option>
              {subject
                ? activeGroups.map((g) => (
                    <option key={g.unit.id} value={g.unit.id}>
                      {formatUnitTitle(g.number, g.unit.title)}
                    </option>
                  ))
                : subjectGroups.map(({ subject: s, groups }) => (
                    <optgroup key={s.id} label={`${s.code} — ${s.name}`}>
                      {groups.map((g) => (
                        <option key={`${s.id}::${g.unit.id}`} value={`${s.id}::${g.unit.id}`}>
                          {formatUnitTitle(g.number, g.unit.title)}
                        </option>
                      ))}
                    </optgroup>
                  ))}
          </ChoiceSelect>
          <ChoiceSelect label="Chapter filter" onChange={handleSelectChapter}
            value={subject ? (currentChapter?.id ?? '') : ''}>
              <option value="">All chapters</option>
              {subject
                ? availableChaptersForSubject.map((ch) => (
                    <option key={ch.id} value={ch.id}>
                      {formatChapterTitle(subject, ch)}
                    </option>
                  ))
                : subjectGroups.map(({ subject: s, groups }) => (
                    <optgroup key={s.id} label={`${s.code} — ${s.name}`}>
                      {groups.flatMap((g) =>
                        g.chapters.map((ch) => (
                          <option
                            key={`${s.id}::${g.unit.id}::${ch.id}`}
                            value={`${s.id}::${g.unit.id}::${ch.id}`}
                          >
                            {formatChapterTitle(s, ch)}
                          </option>
                        )),
                      )}
                    </optgroup>
                  ))}
          </ChoiceSelect>
              <Button variant="outline" onClick={clearFilters}>Clear filters</Button>
            </PopoverContent>
          </Popover>
          <Modes label="Browse layout" value={viewMode} onChange={v => setViewMode(v as typeof viewMode)}
            choices={[['grid', 'All', LayoutGrid], ['syllabus', 'By syllabus', FolderTree]]} />
        </ResourceSubjects>
        {(hasActiveFilters || viewMode==='syllabus')&&
        <div className="flex flex-wrap items-center justify-between gap-2 text-[12px] text-[var(--text-muted)]">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1 min-w-0">
            <span className="text-[var(--text-secondary)] font-medium">
              <span className="font-mono-num tabular-nums">{filtered.length}</span>
              {hasActiveFilters ? (
                <>
                  {' '}
                  of <span className="font-mono-num tabular-nums">{resources.length}</span>
                </>
              ) : null}{' '}
              {formatCount(hasActiveFilters ? resources.length : filtered.length)}
            </span>
            {activeScopeBreadcrumb && (
              <>
                <span aria-hidden="true">·</span>
                <span className="truncate">{activeScopeBreadcrumb}</span>
              </>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {viewMode === 'syllabus' && !unassigned && onCreate && (
              <label className="inline-flex items-center gap-1.5 cursor-pointer text-[12px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] select-none">
                <input
                  type="checkbox"
                  checked={showEmptyChapters}
                  onChange={(e) => setShowEmptyChapters(e.target.checked)}
                  className="w-3.5 h-3.5 rounded accent-[var(--accent)]"
                />
                <span>Show empty chapters</span>
              </label>
            )}

            {(filtered.length>0||showEmpty) && subject && currentChapter && onCreate && (
              <button
                type="button"
                onClick={() => onCreate(subject, currentChapter.id)}
                className="inline-flex items-center gap-1 h-7 px-2.5 rounded-md text-[12px] font-medium whitespace-nowrap transition-opacity hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
                style={{ backgroundColor: 'var(--accent)', color: 'var(--accent-fg)' }}
              >
                <Plus className="w-3.5 h-3.5" />
                {createActionText}
              </button>
            )}

            {hasActiveFilters && (filtered.length>0||showEmpty) && (
              <button
                type="button"
                onClick={clearFilters}
                className="inline-flex items-center gap-1 h-7 px-2 rounded-md text-[12px] font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-surface-hover)] whitespace-nowrap transition-colors"
              >
                <RotateCcw className="w-3 h-3" />
                Clear filters
              </button>
            )}
          </div>
        </div>}
      </div>

      {/* Content Area */}
      {filtered.length === 0 && !showEmpty ? (
        <div
          className="rounded-xl px-6 py-10 text-center space-y-3"
          style={{
            backgroundColor: 'var(--bg-surface)',
            border: '1px solid var(--border-subtle)',
          }}
        >
          <p className="text-[14px] font-medium text-[var(--text-primary)]">
            {subject && currentChapter
              ? `No ${label} linked to ${formatChapterTitle(subject, currentChapter)} yet`
              : hasActiveFilters?`No matching ${label}`:`No ${label} yet`}
          </p>
          <p className="text-[12.5px] text-[var(--text-muted)] max-w-md mx-auto">
            {subject && currentChapter && onCreate
              ? `Create one directly for this chapter, or clear filters to view all ${label}.`
              : !hasActiveFilters ? (label==='decks'?'Add a card or import a deck to get started.':'Generate a test from your notes to get started.')
              : `Try clearing your filters or switching to another subject, unit, or chapter.`}
          </p>
          <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
            {subject && currentChapter && onCreate && (
              <button
                type="button"
                onClick={() => onCreate(subject, currentChapter.id)}
                className="inline-flex items-center gap-1.5 h-9 px-4 rounded-lg text-[12.5px] font-medium whitespace-nowrap"
                style={{ backgroundColor: 'var(--accent)', color: 'var(--accent-fg)' }}
              >
                <Plus className="w-3.5 h-3.5" />
                {createActionText}
              </button>
            )}
            {hasActiveFilters && (
              <button
                type="button"
                onClick={clearFilters}
                className="inline-flex items-center gap-1.5 h-9 px-3.5 rounded-lg text-[12.5px] font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-surface-hover)] whitespace-nowrap"
                style={{ border: '1px solid var(--border-subtle)' }}
              >
                <RotateCcw className="w-3.5 h-3.5" />
                Clear filters
              </button>
            )}
          </div>
        </div>
      ) : viewMode === 'grid' ? (
        renderCards(filtered)
      ) : (
        <div className="space-y-4">
          {visibleSubjects.map((s) => {
            const own = filtered.filter((r) => r.subjectId === s.id);
            const { units, unclassified } = resourceGroups(s, filtered);
            const visibleUnits = units
              .filter((g) => !currentUnit || g.unit.id === currentUnit.unit.id)
              .map((g) => {
                const visibleChildren = g.children.filter(
                  (c) =>
                    (!currentChapter || c.chapter.id === currentChapter.id) &&
                    (c.resources.length > 0 || (showEmptyChapters && Boolean(onCreate))),
                );
                const total = new Set(
                  [...g.direct, ...visibleChildren.flatMap((c) => c.resources)].map((r) => r.id),
                ).size;
                return { group: g, visibleChildren, total };
              })
              .filter(
                (entry) =>
                  entry.total > 0 ||
                  (showEmptyChapters && entry.visibleChildren.length > 0),
              );

            const showUnclassified = !currentUnit && !currentChapter && unclassified.length > 0;
            if (visibleUnits.length === 0 && !showUnclassified) return null;

            const subjectKey = `sub:${s.id}`;
            const subjectOpen = !collapsedKeys.has(subjectKey);

            return (
              <section
                key={s.id}
                className="rounded-xl overflow-hidden"
                style={{
                  backgroundColor: 'var(--bg-surface)',
                  border: '1px solid var(--border-subtle)',
                }}
              >
                <button
                  type="button"
                  aria-expanded={subjectOpen}
                  onClick={() => toggleCollapsed(subjectKey)}
                  className="w-full px-4 py-3 flex items-center justify-between gap-3 text-left hover:bg-[var(--bg-surface-hover)] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
                >
                  <span className="flex items-center gap-3 min-w-0">
                    <ChevronRight
                      className={`w-4 h-4 text-[var(--text-muted)] shrink-0 transition-transform duration-150 ${subjectOpen ? 'rotate-90' : ''}`}
                    />
                    <span
                      className="w-2.5 h-2.5 rounded-full shrink-0"
                      style={{ backgroundColor: s.color }}
                      aria-hidden="true"
                    />
                    <span className="min-w-0">
                      <span className="block font-display text-[14.5px] font-semibold text-[var(--text-primary)] truncate">
                        {s.code} · {s.name}
                      </span>
                      <span className="block text-[11.5px] text-[var(--text-muted)] mt-0.5">
                        <span className="font-mono-num tabular-nums">{visibleUnits.length}</span>{' '}
                        {visibleUnits.length === 1 ? 'unit' : 'units'}
                        {showUnclassified ? (
                          <>
                            {' '}
                            · <span className="font-mono-num tabular-nums">{unclassified.length}</span>{' '}
                            unlinked
                          </>
                        ) : null}
                      </span>
                    </span>
                  </span>
                  <span className="text-[12px] text-[var(--text-muted)] shrink-0">
                    <span className="font-mono-num tabular-nums font-medium text-[var(--text-secondary)]">
                      {own.length}
                    </span>{' '}
                    {formatCount(own.length)}
                  </span>
                </button>

                {!subjectOpen && visibleUnits.length > 0 && (
                  <button
                    type="button"
                    onClick={() => toggleCollapsed(subjectKey)}
                    className="w-full px-4 py-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-left text-[12px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
                    style={{
                      borderTop: '1px solid var(--border-subtle)',
                      backgroundColor: 'var(--bg-surface-subtle)',
                    }}
                  >
                    {visibleUnits.slice(0, 4).map(({ group: g, total }) => (
                      <span
                        key={g.unit.id}
                        className="inline-flex items-center gap-1.5 min-w-0 max-w-[260px]"
                      >
                        <span className="truncate">{formatUnitTitle(g.number, g.unit.title)}</span>
                        {total > 0 && (
                          <span className="font-mono-num tabular-nums text-[11px] text-[var(--text-muted)] shrink-0">
                            ({total})
                          </span>
                        )}
                      </span>
                    ))}
                    {visibleUnits.length > 4 && (
                      <span className="text-[11.5px] font-medium text-[var(--accent)]">
                        +<span className="font-mono-num tabular-nums">{visibleUnits.length - 4}</span>{' '}
                        more
                      </span>
                    )}
                  </button>
                )}

                {subjectOpen && (
                  <div
                    className="px-4 pb-4 pt-3.5 space-y-3"
                    style={{
                      borderTop: '1px solid var(--border-subtle)',
                      backgroundColor: 'var(--bg-surface-subtle)',
                    }}
                  >
                    {visibleUnits.map(({ group: g, visibleChildren, total }) => {
                      const unitKey = `unit:${s.id}:${g.unit.id}`;
                      const unitOpen = !collapsedKeys.has(unitKey);

                      return (
                        <div
                          key={g.unit.id}
                          className="rounded-xl overflow-hidden transition-colors"
                          style={{
                            backgroundColor: 'var(--bg-surface)',
                            border: '1px solid var(--border-subtle)',
                          }}
                        >
                          <button
                            type="button"
                            aria-expanded={unitOpen}
                            onClick={() => toggleCollapsed(unitKey)}
                            className="w-full px-3.5 py-2.5 flex items-center justify-between gap-3 text-left hover:bg-[var(--bg-surface-hover)] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
                          >
                            <span className="flex items-center gap-2.5 min-w-0">
                              <ChevronRight
                                className={`w-3.5 h-3.5 text-[var(--text-muted)] shrink-0 transition-transform duration-150 ${unitOpen ? 'rotate-90' : ''}`}
                              />
                              <span
                                className="w-8 h-8 rounded-lg flex items-center justify-center shrink-0"
                                style={{
                                  backgroundColor: `${s.color}16`,
                                  color: s.color,
                                }}
                              >
                                <Layers className="w-3.5 h-3.5" />
                              </span>
                              <span className="min-w-0">
                                <span className="block font-display text-[13.5px] font-semibold text-[var(--text-primary)] truncate">
                                  {formatUnitTitle(g.number, g.unit.title)}
                                </span>
                                <span className="block text-[11.5px] text-[var(--text-muted)] mt-0.5">
                                  <span className="font-mono-num tabular-nums">
                                    {visibleChildren.length}
                                  </span>{' '}
                                  {visibleChildren.length === 1 ? 'chapter' : 'chapters'}
                                  {g.direct.length > 0 ? (
                                    <>
                                      {' '}
                                      ·{' '}
                                      <span className="font-mono-num tabular-nums">
                                        {g.direct.length}
                                      </span>{' '}
                                      unit-level
                                    </>
                                  ) : null}
                                </span>
                              </span>
                            </span>
                            <span className="text-[12px] text-[var(--text-muted)] shrink-0">
                              <span className="font-mono-num tabular-nums font-medium text-[var(--text-secondary)]">
                                {total}
                              </span>{' '}
                              {formatCount(total)}
                            </span>
                          </button>

                          {!unitOpen && visibleChildren.length > 0 && (
                            <button
                              type="button"
                              onClick={() => toggleCollapsed(unitKey)}
                              className="w-full px-3.5 py-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-left text-[12px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
                              style={{
                                borderTop: '1px solid var(--border-subtle)',
                                backgroundColor: 'var(--bg-surface-subtle)',
                              }}
                            >
                              {visibleChildren.slice(0, 4).map((c) => (
                                <span
                                  key={c.chapter.id}
                                  className="inline-flex items-center gap-1.5 min-w-0 max-w-[260px]"
                                >
                                  <span
                                    className="w-1.5 h-1.5 rounded-full shrink-0"
                                    style={
                                      c.resources.length > 0
                                        ? { backgroundColor: s.color }
                                        : {
                                            backgroundColor: 'transparent',
                                            boxShadow: 'inset 0 0 0 1px var(--border-strong)',
                                          }
                                    }
                                    aria-hidden="true"
                                  />
                                  <span className="truncate">{formatChapterTitle(s, c.chapter)}</span>
                                  {c.resources.length > 0 && (
                                    <span className="font-mono-num tabular-nums text-[11px] text-[var(--text-muted)] shrink-0">
                                      ({c.resources.length})
                                    </span>
                                  )}
                                </span>
                              ))}
                              {visibleChildren.length > 4 && (
                                <span className="text-[11.5px] font-medium text-[var(--accent)]">
                                  +
                                  <span className="font-mono-num tabular-nums">
                                    {visibleChildren.length - 4}
                                  </span>{' '}
                                  more
                                </span>
                              )}
                            </button>
                          )}

                          {unitOpen && (
                            <div
                              className="px-3.5 pb-3.5 pt-3 space-y-4"
                              style={{ borderTop: '1px solid var(--border-subtle)' }}
                            >
                              {!currentChapter && g.direct.length > 0 && (
                                <div className="space-y-2">
                                  <div className="text-[12px] font-medium text-[var(--text-muted)]">
                                    Unit-level {label} ·{' '}
                                    <span className="font-mono-num tabular-nums">
                                      {g.direct.length}
                                    </span>
                                  </div>
                                  {renderCards(g.direct)}
                                </div>
                              )}

                              {visibleChildren.map((c) => (
                                <div key={c.chapter.id} className="space-y-2.5">
                                  <div className="flex flex-wrap items-center justify-between gap-2 pb-1.5 border-b border-[var(--border-subtle)]">
                                    <div className="flex items-center gap-2 min-w-0">
                                      <span className="text-[13px] font-medium text-[var(--text-primary)] truncate">
                                        {formatChapterTitle(s, c.chapter)}
                                      </span>
                                      {c.resources.length > 0 && (
                                        <span className="text-[11.5px] text-[var(--text-muted)] shrink-0">
                                          ·{' '}
                                          <span className="font-mono-num tabular-nums">
                                            {c.resources.length}
                                          </span>
                                        </span>
                                      )}
                                    </div>
                                    {onCreate && (
                                      <button
                                        type="button"
                                        onClick={() => onCreate(s, c.chapter.id)}
                                        className="inline-flex items-center gap-1 text-[12px] font-medium whitespace-nowrap hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] rounded px-1"
                                        style={{ color: 'var(--accent)' }}
                                      >
                                        <Plus className="w-3 h-3" />
                                        {createActionText}
                                      </button>
                                    )}
                                  </div>
                                  {c.resources.length > 0 ? (
                                    renderCards(c.resources)
                                  ) : (
                                    <p className="text-[12px] text-[var(--text-muted)]">
                                      No {label} linked to this chapter yet.
                                    </p>
                                  )}
                                </div>
                              ))}
                            </div>
                          )}
                        </div>
                      );
                    })}

                    {showUnclassified && (
                      <div
                        className="rounded-xl p-3.5 space-y-2.5"
                        style={{
                          backgroundColor: 'var(--bg-surface)',
                          border: '1px solid var(--border-subtle)',
                        }}
                      >
                        <div className="text-[12.5px] font-medium text-[var(--text-muted)] pb-1.5 border-b border-[var(--border-subtle)]">
                          Unlinked to a unit or chapter ·{' '}
                          <span className="font-mono-num tabular-nums">{unclassified.length}</span>
                        </div>
                        {renderCards(unclassified)}
                      </div>
                    )}
                  </div>
                )}
              </section>
            );
          })}

          {unassignedSubjectResources.length > 0 && (
            <section
              className="rounded-xl p-4 space-y-3"
              style={{
                backgroundColor: 'var(--bg-surface)',
                border: '1px solid var(--border-subtle)',
              }}
            >
              <div className="text-[13.5px] font-semibold text-[var(--text-primary)]">
                Unassigned subject ·{' '}
                <span className="font-mono-num tabular-nums font-normal text-[var(--text-muted)]">
                  {unassignedSubjectResources.length}
                </span>
              </div>
              {renderCards(unassignedSubjectResources)}
            </section>
          )}
        </div>
      )}
    </div>
  );
}

export function ResourceSubjects({subjects,resources,subjectId,handleSelectSubject,label,query,setQuery,compact,children}:{
  compact?:boolean;children?:React.ReactNode;
  subjects:Subject[]; resources:{subjectId:string;subjectIds?:string[]}[]; subjectId:string; handleSelectSubject:(id:string)=>void;
  label:string; query:string; setQuery:(value:string)=>void
}){
  const subjectCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const r of resources) {
      for(const id of r.subjectIds??[r.subjectId]) counts.set(id,(counts.get(id)??0)+1);
    }
    return counts;
  }, [resources]);

  const unassigned=resources.filter(r=>!subjects.some(s=>s.id===r.subjectId)).length;
  const [open,setOpen]=useState(false);
  const [small,setSmall]=React.useState(()=>window.matchMedia('(max-width: 760px)').matches);
  React.useEffect(()=>{
    const media=window.matchMedia('(max-width: 760px)');
    const resize=()=>{setSmall(media.matches);setOpen(false)};
    media.addEventListener('change',resize);
    return ()=>media.removeEventListener('change',resize)
  },[]);
  const phone=usePhone();
  const [refine,setRefine]=useState(false);
  const picker=compact||small;
  const selected=subjects.find(s=>s.id===subjectId);
  const Icon=selected?SUBJECT_ICONS[selected.icon]??Layers:Layers;
  const choices=<div role="group" aria-label="Filter by subject" className="quiet-scroll" onScroll={revealScroll} onClick={()=>setOpen(false)}>
              <Button variant="ghost" size="sm" aria-pressed={!subjectId} onClick={()=>handleSelectSubject('')}>
                <Layers/>All subjects <span>{resources.length}</span>
              </Button>
              {subjects.map(sub=>{
                const Icon=SUBJECT_ICONS[sub.icon]??Layers;
                return <Button key={sub.id} variant="ghost" size="sm" style={tone(sub.color)}
                  aria-pressed={subjectId===sub.id} onClick={()=>handleSelectSubject(sub.id)}>
                  <Icon/>{sub.name} <span>{subjectCounts.get(sub.id)??0}</span>
                </Button>;
              })}
              {(unassigned>0 || subjectId==='__unassigned')&&<Button variant="ghost" size="sm" aria-pressed={subjectId==='__unassigned'}
                onClick={()=>handleSelectSubject('__unassigned')}>Unassigned <span>{unassigned}</span></Button>}
            </div>;
  return (<>
    {!picker&&<div className="work-scope resource-subjects">{choices}</div>}
    <div className="work-controls resource-controls">
      <Finder label={'Search '+label} placeholder={label==='decks'?'Search decks and cards':label==='exams'?'Search exams and rooms':'Search tests and topics'} value={query} onChange={setQuery}/>
      {phone && <Button variant="outline" className="phone-refine" aria-expanded={refine}
        onClick={()=>setRefine(!refine)}><SlidersHorizontal/>{refine?'Hide':'Filter'}{subjectId?' •':''}</Button>}
      {(!phone || refine) && <>
      {picker&&<Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild data-slot="button"><Button variant="outline" className="resource-picker"><span style={{color:selected?.color}}><Icon/></span>
          <span className="truncate">{selected?.name||(subjectId?'Unassigned':'All subjects')}</span><ChevronDown/></Button></PopoverTrigger>
        <PopoverContent align="start" className="work fc-menu subject-picker">{choices}</PopoverContent>
      </Popover>}
      {children}
      </>}
    </div>
  </>
  );
}
