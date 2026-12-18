import type { ChatDocument, ChatDocumentKind, ChatImage } from './protocol';

export interface AttachmentFingerprint {
  index: number;
  name: string;
  sizeBytes: number;
  kind: 'image' | ChatDocumentKind;
  sha256: string;
}

export interface PipAttachment {
  id: string;
  name: string;
  sizeBytes: number;
  sizeLabel: string;
  kind: 'image' | ChatDocumentKind;
  mime: string;
  pageCount?: number;
  slideCount?: number;
  charCount?: number;
  nativePdf?: boolean;
  fingerprint?: AttachmentFingerprint;
  image?: ChatImage;
  document?: ChatDocument;
}

export interface ChatMessageAttachmentBadge {
  name: string;
  kind: PipAttachment['kind'];
  meta?: string;
  fingerprint?: AttachmentFingerprint;
}
