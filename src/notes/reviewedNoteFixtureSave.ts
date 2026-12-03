import type { NoteItem } from '../types/studyflow';
import type { PdfStudyNoteDestinationScope } from './pdfStudyNoteDestination';

/** Renderer seam for the isolated fixture only. Nothing wires it to Tauri yet. */
export type ReviewedNoteFixtureBinding = { readonly workspaceId: string; readonly generation: number };
export type ReviewedNoteFixtureDraft = {
  readonly title: string;
  readonly content: string;
  readonly destination: { readonly subjectId: string; readonly unitId: string; readonly chapterId: string };
};
export type ReviewedNoteFixtureIntent = {
  readonly binding: ReviewedNoteFixtureBinding;
  readonly revision: number;
  readonly operationId: string;
  readonly draft: ReviewedNoteFixtureDraft;
};
export type ReviewedNoteFixtureProof = {
  readonly binding: ReviewedNoteFixtureBinding;
  readonly revision: number;
  readonly operationId: string;
  readonly note: NoteItem;
};
export interface ReviewedNoteFixtureTransport {
  readHead(): Promise<{
    readonly binding: ReviewedNoteFixtureBinding;
    readonly revision: number;
    /** Shared JS fixture digest. The future native bridge needs an explicit codec contract. */
    readonly snapshotHash: string;
    readonly pendingOperationId?: string;
  }>;
  submit(intent: ReviewedNoteFixtureIntent): Promise<void>;
  inspect(intent: Omit<ReviewedNoteFixtureIntent, 'draft'>): Promise<ReviewedNoteFixtureProof>;
  acknowledge(proof: ReviewedNoteFixtureProof): Promise<void>;
}
export type ReviewedNoteFixtureRequest = {
  readonly resume: boolean;
  readonly draft: ReviewedNoteFixtureDraft;
  readonly scope: PdfStudyNoteDestinationScope;
  readonly isCurrent: () => boolean;
};
export type ReviewedNoteFixtureOutcome =
  | { readonly status: 'saved'; readonly noteId: string }
  | { readonly status: 'blocked' | 'pending' };

export function sameReviewedNoteBinding(a: ReviewedNoteFixtureBinding, b: ReviewedNoteFixtureBinding) {
  return a.workspaceId === b.workspaceId && a.generation === b.generation;
}

export function fixtureReviewedNote(intent: ReviewedNoteFixtureIntent): NoteItem {
  const { operationId, draft } = intent;
  return {
    id: 'notebook-import-' + operationId,
    folderId: 'notes',
    subjectId: draft.destination.subjectId,
    syllabusLinks: {chapterIds: [draft.destination.chapterId], unitIds: []},
    title: draft.title,
    updatedAt: 'Just now',
    pinned: false,
    tags: [],
    content: draft.content,
    linkedResources: [],
    attachments: [],
    pdfHighlights: [],
  };
}
