import {
  BadRequestException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  OnApplicationBootstrap,
  Optional,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { randomUUID } from 'node:crypto';
import { AccountService } from '../account/account.service';
import {
  assertUrlAllowed,
  parseAllowedHosts,
  ssrfDispatcher,
} from '../orchestration/tools/custom/custom-tool.util';
import { chunkFaqs, chunkText, faqText, type FaqPair } from './chunker';
import { embedTexts } from './embeddings';
import { parseAndChunk, type ParsedDocument } from './ingest-runner';
import {
  chooseCallKnowledge,
  INLINE_MAX_CHARS,
  DEFAULT_RETRIEVAL_BUDGET_MS,
  RETRIEVAL_TOP_K,
  usableHits,
  type CallKnowledge,
} from './knowledge-context';
import {
  KNOWLEDGE_REPOSITORY,
  type KnowledgeRepository,
} from './interfaces/knowledge-repository.interface';
import type {
  KnowledgeBaseRecord,
  KnowledgeHit,
  KnowledgeSourceKind,
  KnowledgeSourceRecord,
  KnowledgeSourceSummary,
} from './knowledge.types';
import { parseKindFor, type ParseKind } from './parse';

export const MAX_UPLOAD_BYTES = 20 * 1024 * 1024;
const MAX_PAGE_BYTES = 5 * 1024 * 1024;
const MAX_REDIRECTS = 3;
/** Documents parsed + embedded at once; the rest wait their turn. */
const MAX_CONCURRENT_INGESTS = 2;

/**
 * Knowledge bases: an owner's sources (typed text, FAQs, files, web pages),
 * chunked and embedded for retrieval during calls.
 *
 * Ingestion runs in the background after the API call returns: the source
 * shows 'processing', then 'ready' or 'failed' with a reason. Parsing runs on
 * a worker thread (ingest-runner.ts); embedding is network I/O.
 * ponytail: in-process queue. A restart mid-ingest is recovered by the boot
 * sweep below; a durable job queue arrives with the multi-process work (S1).
 */
@Injectable()
export class KnowledgeService implements OnApplicationBootstrap {
  private readonly logger = new Logger(KnowledgeService.name);
  private running = 0;
  private readonly waiting: (() => void)[] = [];

  constructor(
    @Inject(KNOWLEDGE_REPOSITORY) private readonly repo: KnowledgeRepository,
    private readonly configService: ConfigService,
    // Absent in memory mode (no accounts, so no BYOK keys).
    @Optional() private readonly accountService?: AccountService,
  ) {}

  // ── Bases ─────────────────────────────────────────────────────────────────

  /** The owner's bases with their source counts (the list view). */
  async listBases(
    ownerId: string,
  ): Promise<(KnowledgeBaseRecord & KnowledgeSourceSummary)[]> {
    const [bases, summaries] = await Promise.all([
      this.repo.listBases(ownerId),
      this.repo.summarizeSources(ownerId),
    ]);
    return bases.map((b) => ({
      ...b,
      sourceCount: 0,
      chunkCount: 0,
      processingCount: 0,
      ...summaries.get(b.kbId),
    }));
  }

  getBase(ownerId: string, kbId: string): Promise<KnowledgeBaseRecord> {
    return this.requireBase(ownerId, kbId);
  }

  async createBase(
    ownerId: string,
    name: string,
  ): Promise<KnowledgeBaseRecord> {
    const now = Date.now();
    return this.repo.createBase({
      kbId: randomUUID(),
      ownerId,
      name: name.trim(),
      createdAt: now,
      updatedAt: now,
    });
  }

  async renameBase(
    ownerId: string,
    kbId: string,
    name: string,
  ): Promise<KnowledgeBaseRecord> {
    const base = await this.repo.renameBase(kbId, ownerId, name.trim());
    if (!base) throw new NotFoundException('Knowledge base not found');
    return base;
  }

  async deleteBase(ownerId: string, kbId: string): Promise<void> {
    if (!(await this.repo.deleteBase(kbId, ownerId))) {
      throw new NotFoundException('Knowledge base not found');
    }
  }

  // ── Sources ───────────────────────────────────────────────────────────────

  async listSources(
    ownerId: string,
    kbId: string,
  ): Promise<KnowledgeSourceRecord[]> {
    await this.requireBase(ownerId, kbId);
    return this.repo.listSources(kbId, ownerId);
  }

  async addText(
    ownerId: string,
    kbId: string,
    title: string | undefined,
    text: string,
  ) {
    const body = text.trim();
    if (!body) throw new BadRequestException('Text is empty');
    const source = await this.newSource(
      ownerId,
      kbId,
      'text',
      title || firstWords(body),
      {
        text: body,
        charCount: body.length,
      },
    );
    this.ingest(source, () =>
      Promise.resolve({ text: body, chunks: chunkText(body) }),
    );
    return source;
  }

  async addFaqs(
    ownerId: string,
    kbId: string,
    title: string | undefined,
    faqs: FaqPair[],
  ) {
    const chunks = chunkFaqs(faqs);
    if (chunks.length === 0)
      throw new BadRequestException('Add at least one question with an answer');
    const text = faqText(faqs);
    const source = await this.newSource(ownerId, kbId, 'faq', title || 'FAQ', {
      text,
      charCount: text.length,
    });
    this.ingest(source, () => Promise.resolve({ text, chunks }));
    return source;
  }

  async addUrl(
    ownerId: string,
    kbId: string,
    title: string | undefined,
    url: string,
  ) {
    const parsed = this.checkUrl(url);
    const source = await this.newSource(
      ownerId,
      kbId,
      'url',
      title || `${parsed.hostname}${parsed.pathname}`,
      {
        origin: parsed.toString(),
      },
    );
    this.ingest(source, () => this.fetchAndParse(parsed));
    return source;
  }

  async addFile(
    ownerId: string,
    kbId: string,
    file: { originalname: string; size: number; buffer: Buffer },
  ) {
    const kind = parseKindFor(file.originalname);
    if (!kind)
      throw new BadRequestException(
        'Supported files: .pdf, .docx, .txt, .md, .csv, .html',
      );
    if (file.size > MAX_UPLOAD_BYTES)
      throw new BadRequestException('Files can be at most 20 MB');
    const source = await this.newSource(
      ownerId,
      kbId,
      'file',
      file.originalname,
      {
        origin: file.originalname,
        byteSize: file.size,
      },
    );
    const data = new Uint8Array(file.buffer);
    this.ingest(source, () => parseAndChunk({ kind, data }));
    return source;
  }

  /**
   * Fetch a web page source again (Re-fetch, or Retry after a failure). Its
   * passages are replaced once the new fetch is processed.
   */
  async refetch(
    ownerId: string,
    kbId: string,
    sourceId: string,
  ): Promise<KnowledgeSourceRecord> {
    const source = await this.repo.findSource(sourceId, ownerId);
    if (!source || source.kbId !== kbId) {
      throw new NotFoundException('Source not found');
    }
    if (source.kind !== 'url' || !source.origin) {
      throw new BadRequestException('Only web pages can be fetched again');
    }
    if (source.status === 'processing') return source;
    const url = this.checkUrl(source.origin);
    await this.repo.updateSource(sourceId, ownerId, {
      status: 'processing',
      error: undefined,
    });
    // Without the old text: ingest keeps full text only for small pages, and a
    // set `text` would make it keep a page that has since grown.
    const processing = {
      ...source,
      status: 'processing' as const,
      error: undefined,
      text: undefined,
    };
    this.ingest(processing, () => this.fetchAndParse(url));
    return processing;
  }

  async deleteSource(
    ownerId: string,
    kbId: string,
    sourceId: string,
  ): Promise<void> {
    const source = await this.repo.findSource(sourceId, ownerId);
    if (!source || source.kbId !== kbId)
      throw new NotFoundException('Source not found');
    await this.repo.deleteSource(sourceId, ownerId);
  }

  // ── Calls ─────────────────────────────────────────────────────────────────

  /** Decided once per call: nothing, the whole base inline, or per-turn retrieval. */
  async prepareForCall(
    ownerId: string,
    kbIds: string[] | undefined,
    accountOpenAiKey?: string,
  ): Promise<CallKnowledge> {
    if (!kbIds?.length) return { mode: 'none' };
    const knowledge = chooseCallKnowledge(
      ownerId,
      kbIds,
      await this.repo.listReadySources(kbIds, ownerId),
    );
    if (knowledge.mode === 'retrieve') this.warmUp(accountOpenAiKey);
    return knowledge;
  }

  /**
   * One throwaway embedding while the call connects, so the first turn
   * reuses a warm connection (keep-alive, main.ts) instead of paying TCP +
   * TLS — measured 2 s cold vs ~0.5 s warm, which alone blew the budget.
   */
  private warmUp(accountOpenAiKey: string | undefined): void {
    const key =
      accountOpenAiKey ?? this.configService.get<string>('openai.apiKey');
    if (key) void embedTexts(['warm-up'], key).catch(() => undefined);
  }

  private retrievalBudgetMs(): number {
    const ms = this.configService.get<number>('knowledge.retrievalBudgetMs');
    return ms && ms > 0 ? ms : DEFAULT_RETRIEVAL_BUDGET_MS;
  }

  /**
   * The passages for one turn, or [] when nothing is close enough or the
   * budget runs out — a turn never waits past the retrieval budget for this.
   */
  async retrieve(
    knowledge: Extract<CallKnowledge, { mode: 'retrieve' }>,
    utterance: string,
    accountOpenAiKey: string | undefined,
    signal?: AbortSignal,
  ): Promise<KnowledgeHit[]> {
    const key =
      accountOpenAiKey ?? this.configService.get<string>('openai.apiKey');
    if (!key) return [];
    const budgetMs = this.retrievalBudgetMs();
    const budget = AbortSignal.timeout(budgetMs);
    const abort = signal ? AbortSignal.any([budget, signal]) : budget;
    try {
      const [vector] = await embedTexts([utterance], key, abort);
      if (abort.aborted) return [];
      const hits = await Promise.race([
        this.repo.search(
          knowledge.ownerId,
          knowledge.kbIds,
          vector,
          RETRIEVAL_TOP_K,
        ),
        new Promise<KnowledgeHit[]>((resolve) =>
          abort.addEventListener('abort', () => resolve([]), { once: true }),
        ),
      ]);
      return usableHits(hits);
    } catch (err) {
      // Never into the call path: the turn answers without knowledge.
      if (!abort.aborted)
        this.logger.warn(
          `Knowledge retrieval failed: ${(err as Error).message}`,
        );
      else if (budget.aborted)
        this.logger.warn(
          `Knowledge retrieval over ${budgetMs} ms; answering without it`,
        );
      return [];
    }
  }

  // ── Restart recovery ──────────────────────────────────────────────────────

  /**
   * Sources a restart left 'processing'. Typed text and FAQs are stored, and
   * pages can be fetched again, so those are re-ingested; an uploaded file's
   * bytes are gone (no object storage yet), so it fails with what to do.
   */
  async onApplicationBootstrap(): Promise<void> {
    const stuck = await this.repo.listProcessing().catch(() => []);
    for (const source of stuck) {
      if ((source.kind === 'text' || source.kind === 'faq') && source.text) {
        const text = source.text;
        this.ingest(source, () =>
          Promise.resolve({
            text,
            chunks:
              source.kind === 'faq'
                ? text.split(/\n\n(?=Q: )/)
                : chunkText(text),
          }),
        );
      } else if (source.kind === 'url' && source.origin) {
        const url = new URL(source.origin);
        this.ingest(source, () => this.fetchAndParse(url));
      } else {
        await this.repo.updateSource(source.sourceId, source.ownerId, {
          status: 'failed',
          error: 'Interrupted by a server restart. Upload the file again.',
        });
      }
    }
    if (stuck.length)
      this.logger.log(
        `Recovered ${stuck.length} knowledge source(s) left processing`,
      );
  }

  // ── Internals ─────────────────────────────────────────────────────────────

  private async requireBase(
    ownerId: string,
    kbId: string,
  ): Promise<KnowledgeBaseRecord> {
    const base = await this.repo.findBase(kbId, ownerId);
    if (!base) throw new NotFoundException('Knowledge base not found');
    return base;
  }

  private async newSource(
    ownerId: string,
    kbId: string,
    kind: KnowledgeSourceKind,
    title: string,
    extra: Partial<KnowledgeSourceRecord>,
  ): Promise<KnowledgeSourceRecord> {
    await this.requireBase(ownerId, kbId);
    const now = Date.now();
    return this.repo.createSource({
      sourceId: randomUUID(),
      kbId,
      ownerId,
      kind,
      title: title.slice(0, 120),
      status: 'processing',
      charCount: 0,
      chunkCount: 0,
      createdAt: now,
      updatedAt: now,
      ...extra,
    });
  }

  /** Background: parse/chunk, embed, store; the source records how it went. */
  private ingest(
    source: KnowledgeSourceRecord,
    parse: () => Promise<ParsedDocument>,
  ): void {
    void this.withSlot(async () => {
      const { sourceId, ownerId, kbId } = source;
      try {
        const { text, chunks } = await parse();
        if (chunks.length === 0) throw new Error('No text found.');
        const key = await this.embeddingKey(ownerId);
        const vectors = await embedTexts(chunks, key);
        await this.repo.replaceChunks(
          sourceId,
          ownerId,
          chunks.map((chunkText, position) => ({
            chunkId: randomUUID(),
            sourceId,
            kbId,
            ownerId,
            position,
            text: chunkText,
            embedding: vectors[position],
          })),
        );
        await this.repo.updateSource(sourceId, ownerId, {
          status: 'ready',
          error: undefined,
          charCount: text.length,
          chunkCount: chunks.length,
          // Small enough to go in the prompt whole (inline mode); typed text
          // and FAQs keep theirs regardless for re-ingest.
          ...(text.length <= INLINE_MAX_CHARS || source.text ? { text } : {}),
        });
        this.logger.log(
          `Knowledge source ${sourceId} ready: ${chunks.length} chunks`,
        );
      } catch (err) {
        const message = (err as Error).message;
        this.logger.warn(`Knowledge source ${sourceId} failed: ${message}`);
        await this.repo
          .updateSource(sourceId, ownerId, {
            status: 'failed',
            error: message.slice(0, 300),
          })
          .catch(() => undefined);
      }
    });
  }

  private async withSlot(work: () => Promise<void>): Promise<void> {
    if (this.running >= MAX_CONCURRENT_INGESTS) {
      await new Promise<void>((resolve) => this.waiting.push(resolve));
    }
    this.running += 1;
    try {
      await work();
    } finally {
      this.running -= 1;
      this.waiting.shift()?.();
    }
  }

  /** The account's own OpenAI key, else the platform's. */
  private async embeddingKey(ownerId: string): Promise<string> {
    const own = this.accountService
      ? (await this.accountService.getDecryptedKeys(ownerId)).openai
      : undefined;
    const key = own ?? this.configService.get<string>('openai.apiKey');
    if (!key)
      throw new Error(
        'Indexing needs an OpenAI API key. Add one in Settings → API keys.',
      );
    return key;
  }

  private allowedHosts(): string[] {
    return parseAllowedHosts(
      this.configService.get<string>('customTools.allowedHosts'),
    );
  }

  private checkUrl(raw: string): URL {
    try {
      assertUrlAllowed(raw, this.allowedHosts());
    } catch (err) {
      throw new BadRequestException((err as Error).message);
    }
    return new URL(raw);
  }

  /**
   * Fetches a page under the same SSRF rules as custom tools: every redirect
   * hop re-checked, and the connected address checked at connect time.
   */
  private async fetchAndParse(start: URL): Promise<ParsedDocument> {
    let url = start;
    for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
      assertUrlAllowed(url.toString(), this.allowedHosts());
      const res = await fetch(url, {
        redirect: 'manual',
        signal: AbortSignal.timeout(15_000),
        headers: {
          'User-Agent': 'Yumi-Knowledge/1',
          Accept: 'text/html,text/plain,application/pdf',
        },
        dispatcher: ssrfDispatcher(this.allowedHosts()),
      } as RequestInit);
      const location = res.headers.get('location');
      if (res.status >= 300 && res.status < 400 && location) {
        url = new URL(location, url);
        continue;
      }
      if (!res.ok) throw new Error(`The page returned HTTP ${res.status}.`);
      if (Number(res.headers.get('content-length') ?? 0) > MAX_PAGE_BYTES) {
        throw new Error('The page is larger than 5 MB.');
      }
      const data = new Uint8Array(await res.arrayBuffer());
      if (data.byteLength > MAX_PAGE_BYTES)
        throw new Error('The page is larger than 5 MB.');
      return parseAndChunk({
        kind: kindForContentType(res.headers.get('content-type')),
        data,
      });
    }
    throw new Error('Too many redirects.');
  }
}

function kindForContentType(contentType: string | null): ParseKind {
  const type = (contentType ?? '').toLowerCase();
  if (type.includes('application/pdf')) return 'pdf';
  if (type.includes('text/plain') || type.includes('text/markdown'))
    return 'text';
  return 'html';
}

function firstWords(text: string): string {
  const line = text.split('\n')[0].trim();
  return line.length > 60 ? `${line.slice(0, 57)}…` : line;
}
