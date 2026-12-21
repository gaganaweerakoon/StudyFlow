import type { NoteItem } from '../../../types/studyflow';
import { hasBrokenPdfText } from '../../../notes/syllabusMarkdown';
import type { Selection } from '../contracts';

type Ref = Selection['documents'][number];
// Normalized [left, top, right, bottom] in the unrotated page, top-left origin.
type Crop = readonly [number, number, number, number];
export interface PageKey {
  readonly profile: string;
  readonly id: string;
  readonly revision: string;
  readonly kind: 'note' | 'pdf';
  readonly pageIndex: number;
  readonly origin: Ref['origin'];
  readonly crop?: Crop;
}

// Trusted host resolves only current, permitted selections, including crop and origin.
// A crop needs its own extraction. Never substitute the entire page for a region.
export interface SelectedSource {
  profile: string;
  revision: string;
  extractionVersion: string;
  note: Pick<NoteItem, 'id' | 'content' | 'pdf'>;
  printedLabel?: string | null;
  rotation?: 0 | 90 | 180 | 270;
  region?: { text: string; unreliableText?: boolean };
}

function validCrop([left, top, right, bottom]: Crop) {
  return [left, top, right, bottom].every(Number.isFinite)
    && 0 <= left && left < right && right <= 1 && 0 <= top && top < bottom && bottom <= 1;
}

export function createLibrary(resolve: (key: PageKey) => SelectedSource | undefined) {
  function read(input: PageKey) {
    const { profile, id, revision, kind, pageIndex, origin, crop } = input;
    if (!profile.trim() || !id.trim() || !revision.trim() || !Number.isSafeInteger(pageIndex)
      || pageIndex < 0 || !['pin', 'suggestion'].includes(origin)
      || (kind !== 'pdf' && (kind !== 'note' || pageIndex !== 0 || crop !== undefined))
      || (crop !== undefined && (!Array.isArray(crop) || crop.length !== 4 || !validCrop(crop)))) {
      throw new TypeError('Invalid page selection');
    }
    const bounds: Crop | undefined = crop && Object.freeze([crop[0], crop[1], crop[2], crop[3]] as const);
    const key = Object.freeze({ profile, id, revision, kind, pageIndex, origin, crop: bounds });
    const source = resolve(key);
    if (!source || source.profile !== profile || source.note.id !== id || source.revision !== revision) {
      return undefined;
    }
    const { note, extractionVersion } = source;
    const printedLabel = kind === 'pdf' ? source.printedLabel ?? null : null;
    const rotation = kind === 'pdf' ? source.rotation ?? null : null;
    if (!extractionVersion.trim() || (printedLabel !== null && !printedLabel.trim())
      || (rotation !== null && ![0, 90, 180, 270].includes(rotation))) {
      throw new TypeError('Invalid extraction metadata');
    }
    const page = kind === 'pdf' ? note.pdf?.pages?.[pageIndex] : undefined;
    if (kind === 'pdf' && !page) return undefined;
    const data = bounds ? source.region : page;
    const text = kind === 'note' ? note.content : data?.text;
    const extraction = JSON.stringify([kind, extractionVersion, rotation, bounds ?? null]);
    const location = {
      key, printedLabel, rotation, extractionVersion,
      pdfPage: kind === 'pdf' ? pageIndex + 1 : null,
    };
    if (!text?.trim()) return Object.freeze({ ...location, status: 'missing' as const });
    if (data?.unreliableText || /\p{Cs}/u.test(text) || hasBrokenPdfText(text, bounds ? undefined : page?.fontFamily)) {
      return Object.freeze({ ...location, status: 'broken' as const });
    }
    const ref: Ref = Object.freeze({
      profile, id, revision, pageIndex, printedLabel, extraction, origin,
      start: 0, end: new TextEncoder().encode(text).length,
    });
    return Object.freeze({ ...location, status: 'ready' as const, ref, text });
  }

  // Supply Host.page for a turn from its trusted selections. Recheck on every lookup.
  function bind(keys: readonly PageKey[]) {
    const selected = keys.map(read);
    return (ref: Ref) => {
      const hit = selected.find(item => item?.status === 'ready'
        && item.ref.id === ref.id && item.ref.profile === ref.profile && item.ref.revision === ref.revision
        && item.ref.pageIndex === ref.pageIndex && item.ref.printedLabel === ref.printedLabel
        && item.ref.extraction === ref.extraction && item.ref.origin === ref.origin);
      if (hit?.status !== 'ready') return undefined;
      const current = read(hit.key);
      if (current?.status !== 'ready' || current.ref.extraction !== ref.extraction
        || current.printedLabel !== ref.printedLabel || current.text !== hit.text) return undefined;
      // bindTurn validates byte boundaries against this exact original string.
      return current.text;
    };
  }
  return { read, bind };
}
