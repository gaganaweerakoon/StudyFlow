// Decode JSON values into detached, frozen records. No wire value grants authority.
type Decoder<T> = (input: unknown) => T;
function requireValid(ok: unknown): asserts ok {
  if (!ok) throw new TypeError('Invalid Pip contract');
}

function record<S extends Record<string, Decoder<unknown>>>(fields: S) {
  type Value = { readonly [K in keyof S]: ReturnType<S[K]> };
  return (input: unknown): Value => {
    requireValid(input && typeof input === 'object' && Object.getPrototypeOf(input) === Object.prototype);
    const keys = Object.keys(fields);
    requireValid(Reflect.ownKeys(input).length === keys.length);
    return Object.freeze(Object.fromEntries(keys.map(key => {
      const field = Object.getOwnPropertyDescriptor(input, key);
      requireValid(field && 'value' in field && field.enumerable);
      return [key, fields[key](field.value)];
    }))) as Value;
  };
}

function list<T>(decode: Decoder<T>) {
  return (input: unknown): readonly T[] => {
    requireValid(Array.isArray(input) && Reflect.ownKeys(input).length === input.length + 1);
    return Object.freeze(Array.from(input, item => decode(item)));
  };
}

function choice<const T extends string[]>(...options: T) {
  return (value: unknown) => {
    requireValid(typeof value === 'string' && options.includes(value));
    return value as T[number];
  };
}

function text(value: unknown) {
  requireValid(typeof value === 'string' && value.trim());
  return value;
}

function integer(value: unknown) {
  requireValid(typeof value === 'number' && Number.isSafeInteger(value) && value >= 0);
  return value;
}

const reference = { profile: text, id: text, revision: text };
const scope = record({
  profile: text, workspaceRevision: text, epoch: integer, turn: text, expiresAt: integer,
  transport: choice('local', 'reviewed-remote'), retention: choice('temporary', 'normal'),
});
const document = record({
  ...reference, pageIndex: integer, printedLabel: (v: unknown) => v === null ? null : text(v),
  extraction: text, start: integer, end: integer, origin: choice('pin', 'suggestion'),
});
const selection = record({
  documents: list(document),
  preferences: list(record({ ...reference, field: choice('general','feedback','materials','lessons','homework') })),
  live: list(record({ ...reference, subject: text })),
});
const request = record({
  scope, selection, prompt: text, language: choice('en', 'si', 'singlish'),
  mode: choice('source', 'derivation', 'broader'),
});
const claim = record({ statement: text, documentIndices: list(integer) });
const proposal = record({
  operation: text, subject: text, target: record(reference), diff: text, expiresAt: integer,
});
export const parseError = record({ code: choice('invalid','cancelled','expired','stale','denied','missing'), detail: text });
export type Request = ReturnType<typeof request>;
export type Scope = Request['scope'];
export type Selection = Request['selection'];
export type Claim = ReturnType<typeof claim>;
export type Proposal = ReturnType<typeof proposal>;
export type ContractError = ReturnType<typeof parseError>;
export type Decision =
  | { readonly kind: 'answer'; readonly claims: readonly Claim[] }
  | { readonly kind: 'hold'; readonly error: ContractError }
  | { readonly kind: 'review'; readonly proposal: Proposal };

export interface Host {
  current(): Request;
  now(): number;
  signal: AbortSignal;
  page(ref: Selection['documents'][number]): string | undefined;
}

// current() must be reconstructed from trusted state, never echoed from input.
export function bindTurn(input: unknown, host: Host) {
  const turn = request(input);
  const { scope, selection } = turn;
  function check() {
    const now = integer(host.now());
    requireValid(!host.signal.aborted && now < scope.expiresAt);
    requireValid(JSON.stringify(turn) === JSON.stringify(request(host.current())));
    return now;
  }
  check();
  for (const item of [...selection.documents, ...selection.preferences, ...selection.live]) {
    requireValid(item.profile === scope.profile);
  }
  for (const ref of selection.documents) {
    const original = host.page(ref);
    requireValid(typeof original === 'string' && ref.start < ref.end);
    const bytes = new TextEncoder().encode(original);
    requireValid(ref.end <= bytes.length);
    // Fatal decoding rejects slices that bisect a multi-byte character.
    new TextDecoder('utf-8', { fatal: true }).decode(bytes.subarray(ref.start, ref.end));
  }

  function parseDecision(input: unknown): Decision {
    const now = check();
    const kind = input && typeof input === 'object' && Object.getOwnPropertyDescriptor(input, 'kind')?.value;
    if (kind === 'hold') return record({ kind: choice('hold'), error: parseError })(input);
    if (kind === 'answer') {
      const answer = record({ kind: choice('answer'), claims: list(claim) })(input);
      requireValid(answer.claims.length);
      for (const item of answer.claims) {
        requireValid(item.documentIndices.length && item.documentIndices.every(i => i < selection.documents.length));
      }
      return answer;
    }
    const review = record({ kind: choice('review'), proposal })(input);
    const p = review.proposal;
    requireValid(scope.retention === 'normal' && now < p.expiresAt && p.expiresAt <= scope.expiresAt);
    requireValid(selection.live.some(row => row.subject === p.subject && row.id === p.target.id &&
      row.profile === p.target.profile && row.revision === p.target.revision));
    return review;
  }

  // Host review UI retains the returned object privately. Copies lose identity.
  const approvals = new WeakMap<object, Proposal>();
  function approve(value: Proposal, expiresAt: number) {
    const decision = parseDecision({ kind: 'review', proposal: value });
    requireValid(decision.kind === 'review' && check() < integer(expiresAt) && expiresAt <= value.expiresAt);
    const receipt = Object.freeze({ expiresAt });
    approvals.set(receipt, decision.proposal);
    return receipt;
  }

  function consume(receipt: ReturnType<typeof approve>): Proposal {
    const approved = approvals.get(receipt);
    requireValid(approved && check() < receipt.expiresAt);
    approvals.delete(receipt);
    return approved;
  }

  return Object.freeze({ turn, check, parseDecision, approve, consume });
}
