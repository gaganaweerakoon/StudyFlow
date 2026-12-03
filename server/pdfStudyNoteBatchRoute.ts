// Isolated server candidate. No production route, authorization service, feature
// setting, credential lookup, or SDK client is installed by importing this file.
import { createHash } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { GenerateContentParameters, GenerateContentResponse } from '@google/genai';
import { isModelId } from '../src/assistant/protocol.ts';
import {
  PDF_STUDY_NOTE_BATCH_MAX_JSON_BYTES, PDF_STUDY_NOTE_BATCH_MAX_RESPONSE_BYTES,
  createPdfStudyNoteBatchProvider, parsePdfStudyNoteBatchRequest, type PdfStudyNoteBatchTransport,
} from './pdfStudyNoteBatchContract.ts';

export const PDF_STUDY_NOTE_BATCH_ENDPOINT = '/api/notes/pdf-study-batch';

export interface PdfStudyNoteRunGrant {
  /** Abort on sign-out, run/selection/destination invalidation, or revoked consent. */
  readonly signal: AbortSignal;
  readonly isCurrent: () => boolean;
  /** SHA-256 digests of exact approved DTOs from the current run's checked, readable pages only.
   * This map must not come from the body or from a self-asserted client intent header.
   */
  readonly getAuthorizedBatchDigest: (batchId: string) => string | undefined;
  /** Must atomically reserve the authenticated account/run's call and byte budget. */
  readonly reserveProviderAttempt: (input: { readonly batchId: string; readonly requestBytes: number },
    signal: AbortSignal) => Promise<boolean>;
}

export interface PdfStudyNoteBatchAuthContext {
  readonly origin: string;
  readonly remoteAddress?: string;
  readonly cookie?: string;
  readonly authorization?: string;
}

export interface PdfStudyNoteBatchRouteConfig {
  /** Configured trusted origin, never one obtained from forwarded headers. */
  readonly origin: string;
  /** A real mount must verify the account/session, explicit PDF Notes send action,
   * and current run grant here. The grant supplies the bounded rate reservation.
   * No default or general Pip authorization is provided.
   */
  readonly authorizeApprovedRun: (context: PdfStudyNoteBatchAuthContext, signal: AbortSignal) => Promise<PdfStudyNoteRunGrant | undefined>;
  readonly transport: PdfStudyNoteBatchTransport;
  readonly timeoutMs?: number;
}

const sha256 = (data: string) => createHash('sha256').update(data).digest('hex');

export function pdfStudyNoteBatchDigest(input: unknown): string {
  return sha256(JSON.stringify(parsePdfStudyNoteBatchRequest(input)));
}

class RequestFailure extends Error {
  constructor(readonly status: number, readonly code: string) { super(code); }
}

const aborted = new Error('aborted');

function waitWithAbort<T>(signal: AbortSignal, work: () => Promise<T>): Promise<T> {
  if (signal.aborted) return Promise.reject(aborted);
  return new Promise((resolve, reject) => {
    const cancel = () => reject(aborted);
    signal.addEventListener('abort', cancel, { once: true });
    Promise.resolve().then(() => {
      if (signal.aborted) throw aborted;
      return work();
    }).then(resolve, reject).finally(() => signal.removeEventListener('abort', cancel));
  });
}

async function readBatchJson(req: IncomingMessage, signal: AbortSignal): Promise<unknown> {
  const length = req.headers['content-length'];
  if (length !== undefined && (!/^\d+$/u.test(length) || Number(length) > PDF_STUDY_NOTE_BATCH_MAX_JSON_BYTES)) {
    throw new RequestFailure(413, 'batch_too_large');
  }
  const buffers: Buffer[] = [];
  let bytes = 0;
  const iterator = req.iterator({ destroyOnReturn: false });
  try {
    for (;;) {
      const data = await waitWithAbort(signal, () => iterator.next());
      if (data.done) break;
      const buffer = Buffer.from(data.value);
      bytes += buffer.length;
      if (bytes > PDF_STUDY_NOTE_BATCH_MAX_JSON_BYTES) throw new RequestFailure(413, 'batch_too_large');
      buffers.push(buffer);
    }
    return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(buffers, bytes)));
  } catch (error) {
    if (error instanceof RequestFailure || signal.aborted) throw error;
    throw new RequestFailure(400, 'invalid_batch');
  } finally {
    // Stop retaining streamed request data even if the peer keeps its body open.
    buffers.length = 0;
    void iterator.return?.().catch(() => {});
  }
}

function reply(res: ServerResponse, status: number, body: object, close = false): void {
  if (res.destroyed || res.writableEnded) return;
  const json = JSON.stringify(body);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(json),
    'Cache-Control': 'private, no-store',
    ...(close ? { Connection: 'close' } : {}),
  });
  res.end(json);
}

export function createPdfStudyNoteBatchRoute(config: PdfStudyNoteBatchRouteConfig) {
  const configuredOrigin = new URL(config.origin);
  if (!['http:', 'https:'].includes(configuredOrigin.protocol) || configuredOrigin.origin !== config.origin) {
    throw new Error('Expected a configured HTTP origin for PDF study note batches.');
  }
  const timeoutMs = config.timeoutMs ?? 20_000;
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 120_000) {
    throw new Error('Invalid PDF study note route deadline.');
  }
  const provider = createPdfStudyNoteBatchProvider(config.transport);

  /** Returns false without touching unrelated paths. Mount only after dedicated
   * authorization, rate limiting, and reviewed consent/grant issuance exist.
   */
  return async (req: IncomingMessage, res: ServerResponse): Promise<boolean> => {
    if (req.url?.split('?', 1)[0] !== PDF_STUDY_NOTE_BATCH_ENDPOINT) return false;
    if (req.url !== PDF_STUDY_NOTE_BATCH_ENDPOINT) {
      reply(res, 400, { code: 'invalid_batch' }, !req.complete); return true;
    }
    if (req.method !== 'POST') {
      res.setHeader('Allow', 'POST');
      reply(res, 405, { code: 'post_required' }, !req.complete); return true;
    }
    if (req.headers.origin !== configuredOrigin.origin || req.headers['sec-fetch-site'] === 'cross-site') {
      reply(res, 403, { code: 'route_not_authorized' }, !req.complete); return true;
    }
    if (!/^application\/json(?:\s*;\s*charset\s*=\s*utf-8)?$/iu.test(req.headers['content-type'] ?? '') ||
      (req.headers['content-encoding'] !== undefined && req.headers['content-encoding'] !== 'identity')) {
      reply(res, 415, { code: 'json_required' }, !req.complete); return true;
    }

    const disconnected = new AbortController();
    const close = () => { if (!res.writableFinished) disconnected.abort(); };
    res.once('close', close);
    req.once('aborted', close);
    const expired = new AbortController();
    const timer = setTimeout(() => expired.abort(), timeoutMs);
    const deadline = performance.now() + timeoutMs;
    const requestSignal = AbortSignal.any([disconnected.signal, expired.signal]);
    let grant: PdfStudyNoteRunGrant | undefined;
    function checkCurrent() {
      if (performance.now() >= deadline) expired.abort();
      if (requestSignal.aborted) throw aborted;
      if (grant && (grant.signal.aborted || !grant.isCurrent())) throw new RequestFailure(409, 'run_stale');
    }

    try {
      // Give the authorizer only frozen metadata, never the unbounded request stream.
      const authContext = Object.freeze({
        origin: configuredOrigin.origin,
        remoteAddress: req.socket.remoteAddress,
        cookie: req.headers.cookie,
        authorization: req.headers.authorization,
      });
      grant = await waitWithAbort(requestSignal, () => config.authorizeApprovedRun(authContext, requestSignal));
      checkCurrent();
      if (!grant) throw new RequestFailure(403, 'route_not_authorized');
      const signal = AbortSignal.any([requestSignal, grant.signal]);
      const raw = await readBatchJson(req, signal);
      let input;
      try { input = parsePdfStudyNoteBatchRequest(raw); }
      catch { throw new RequestFailure(400, 'invalid_batch'); }
      checkCurrent();
      const serialized = JSON.stringify(input);
      const approved = grant.getAuthorizedBatchDigest(input.batchId);
      if (!approved || approved !== sha256(serialized)) throw new RequestFailure(403, 'batch_not_approved');
      const currentGrant = grant;
      const reserved = await waitWithAbort(signal, () => {
        checkCurrent();
        return currentGrant.reserveProviderAttempt({ batchId: input.batchId, requestBytes: Buffer.byteLength(serialized) }, signal);
      });
      checkCurrent();
      if (!reserved) throw new RequestFailure(429, 'batch_budget_exhausted');
      const result = await waitWithAbort(signal, () => {
        checkCurrent();
        return provider(input, signal);
      });
      checkCurrent();
      if (result.finishReason !== 'STOP' && result.finishReason !== 'MAX_TOKENS') {
        throw new RequestFailure(502, 'batch_not_complete');
      }
      // Leave MAX_TOKENS visible to the controller as retryable and never expose partial upstream text.
      reply(res, 200, result);
    } catch (error) {
      if (disconnected.signal.aborted || res.destroyed) return true;
      if (expired.signal.aborted) reply(res, 504, { code: 'batch_timeout' }, !req.complete);
      else if (grant?.signal.aborted) reply(res, 409, { code: 'run_stale' }, !req.complete);
      else if (error instanceof RequestFailure) reply(res, error.status, { code: error.code }, !req.complete);
      else reply(res, 502, { code: 'provider_unavailable' }, !req.complete);
    } finally {
      clearTimeout(timer);
      res.removeListener('close', close);
      req.removeListener('aborted', close);
    }
    return true;
  };
}

/** Maps the fixed contract to the SDK input shape, but does not instantiate an SDK
 * client or choose credentials. A caller cannot supply model choice in the batch.
 */
export function createPdfStudyNoteGeminiTransport(
  model: string,
  generateOnce: (params: GenerateContentParameters) => Promise<Pick<GenerateContentResponse, 'candidates' | 'promptFeedback'>>,
): PdfStudyNoteBatchTransport {
  if (!isModelId(model)) throw new Error('The configured model is not allowed for PDF study notes.');
  const supportedSchema = (value: unknown): unknown => {
    if (Array.isArray(value)) return value.map(supportedSchema);
    if (!value || typeof value !== 'object') return value;
    // The installed SDK documents no minLength/maxLength support for this Gemini
    // JSON Schema subset. The local provider contract still enforces both.
    return Object.fromEntries(Object.entries(value)
      .filter(([key]) => key !== 'minLength' && key !== 'maxLength')
      .map(([key, child]) => [key, supportedSchema(child)]));
  };
  const responseBytes = new TextEncoder();

  return async (request, signal) => {
    signal.throwIfAborted();
    const response = await generateOnce({
      model,
      contents: [{ role: 'user', parts: [{ text: request.userData }] }],
      config: {
        systemInstruction: request.systemInstruction,
        responseMimeType: request.responseMimeType,
        responseJsonSchema: supportedSchema(request.responseSchema),
        maxOutputTokens: request.maxOutputTokens,
        candidateCount: 1,
        abortSignal: signal,
        automaticFunctionCalling: { disable: true },
        httpOptions: { retryOptions: { attempts: 1 } },
      },
    });
    signal.throwIfAborted();

    if (response?.promptFeedback?.blockReason) return { blocked: true };
    if (!Array.isArray(response?.candidates) || response.candidates.length !== 1) return {};
    const candidate = response.candidates[0];
    if (!candidate || (candidate.index !== undefined && candidate.index !== 0)) return {};
    const metadata = { index: candidate.index, finishReason: candidate.finishReason };
    if (candidate.finishReason !== 'STOP') return { candidates: [metadata] };
    if (candidate.content?.role !== undefined && candidate.content.role !== 'model') return {};

    let bytes = 0;
    const text: string[] = [];
    for (const part of candidate.content?.parts ?? []) {
      // Only surface text; unexpected tool/code/media parts invalidate the whole batch.
      if (!part || Object.keys(part).some(key => !['text', 'thought', 'thoughtSignature'].includes(key))) return {};
      if (part.thought === true) continue;
      if (typeof part.text !== 'string' || part.text.length > PDF_STUDY_NOTE_BATCH_MAX_RESPONSE_BYTES) return {};
      bytes += responseBytes.encode(part.text).length;
      if (bytes > PDF_STUDY_NOTE_BATCH_MAX_RESPONSE_BYTES) return {};
      text.push(part.text);
    }
    return { candidates: [{ ...metadata, text: text.join('') }] };
  };
}
