/** An owner's collection of sources; agents link to it by `kbId`. */
export interface KnowledgeBaseRecord {
  kbId: string;
  ownerId: string;
  name: string;
  createdAt: number;
  updatedAt: number;
}

export type KnowledgeSourceKind = 'text' | 'faq' | 'file' | 'url';
export type KnowledgeSourceStatus = 'processing' | 'ready' | 'failed';

export interface KnowledgeSourceRecord {
  sourceId: string;
  kbId: string;
  ownerId: string;
  kind: KnowledgeSourceKind;
  title: string;
  status: KnowledgeSourceStatus;
  /** Why it failed, readable by the owner. */
  error?: string;
  /** The URL for `url`, the file name for `file`. */
  origin?: string;
  /**
   * The source's full text when it's small enough to put in the prompt whole
   * (see INLINE_MAX_CHARS), and always for typed text and FAQs so a restart
   * can re-ingest them. Unset for large files.
   */
  text?: string;
  charCount: number;
  chunkCount: number;
  createdAt: number;
  updatedAt: number;
}

export interface KnowledgeChunkRecord {
  chunkId: string;
  sourceId: string;
  kbId: string;
  ownerId: string;
  /** Order within the source. */
  position: number;
  text: string;
  embedding: number[];
}

/** One retrieved passage, as the turn's prompt and the console see it. */
export interface KnowledgeHit {
  sourceId: string;
  title: string;
  text: string;
  /** 0..1, higher is closer (Atlas vectorSearchScore for cosine: (1 + cos) / 2). */
  score: number;
}
