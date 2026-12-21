// Evaluation only. The host owns every fact and passage. A provider can choose
// a presentation template but cannot add free text, actions or new evidence.
export async function draft({ turn, eligible, provider, version, fact, timeoutMs = 1000 }) {
  const { numerator, denominator, unit } = fact.quantity;
  const { index, excerpt } = fact;
  const value = numerator + '/' + denominator + ' ' + unit;
  function local(reason) {
    try {
      turn.check();
      return { source: 'local', reason, statement: 'Normalized rate = ' + value };
    } catch {
      return { source: 'hold', reason: 'revoked' };
    }
  }
  try {
    if (turn.scope.retention === 'temporary' || !provider || !eligible() || turn.route('inference') !== 'review') return local('denied');
  } catch {
    return local('unavailable');
  }
  const payload = JSON.stringify({ version, index, excerpt, value });
  const stop = new AbortController();
  const signal = AbortSignal.any([stop.signal, turn.signal]);
  let timer;
  let onAbort;
  try {
    const cancelled = new Promise(resolve => {
      onAbort = () => resolve(local(stop.signal.aborted ? 'timeout' : 'revoked'));
      signal.addEventListener('abort', onAbort, { once: true });
      timer = setTimeout(() => stop.abort(), timeoutMs);
    });
    const run = async () => {
      signal.throwIfAborted();
      turn.beforeDispatch(payload);
      if (!eligible()) return local('denied');
      signal.throwIfAborted();
      const result = await provider(payload, signal);
      signal.throwIfAborted();
      turn.check();
      if (!eligible()) return local('revoked');
      if (result.status === 429) return local('quota');
      if (result.status !== 200 || result.version !== version) return local('provider');
      const body = JSON.parse(result.body);
      if (!body || Object.keys(body).length !== 3 || !['compact', 'guided'].includes(body.style))
        return local('format');
      if (body.value !== value) return local('contradiction');
      if (body.index !== index) return local('citation');
      const statement = body.style === 'guided'
        ? 'Divide the disappearance rate by the coefficient. Normalized rate = ' + value
        : 'Normalized rate = ' + value;
      const decision = turn.parseDecision({ kind: 'answer', claims: [{ statement, documentIndices: [index] }] });
      return { source: 'draft', decision };
    };
    return await Promise.race([cancelled, run()]);
  } catch {
    return local(turn.signal.aborted ? 'revoked' : 'unavailable');
  } finally {
    clearTimeout(timer);
    signal.removeEventListener('abort', onAbort);
    stop.abort();
  }
}
