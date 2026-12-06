import { decodeFieldJoinReceipt, decodeFieldQualification } from './fieldPairingCodec.mjs';

function failure(code, status) {
  const error = new Error(code);
  error.code = code;
  if (status !== undefined) error.status = status;
  return error;
}
function apiOrigin(value) {
  const url = new URL(value);
  const loopback = ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname);
  if (!(url.protocol === 'https:' || (url.protocol === 'http:' && loopback)) ||
    url.username || url.password || url.search || url.hash ||
    !['/', '/api', '/api/'].includes(url.pathname)) throw failure('INVALID_FIELD_API_BASE');
  return url.origin;
}

// Only the frozen pairing boundary. Shared-work ports and persistence are separate consumers.
// The caller supplies the trusted API destination; object shape alone never authenticates a terminal.
export function createFieldPairingPorts({ apiBaseUrl, fetchImpl = globalThis.fetch, timeoutMs = 10000 }) {
  const origin = apiOrigin(apiBaseUrl);
  if (typeof fetchImpl !== 'function') throw failure('FIELD_FETCH_UNAVAILABLE');
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0 || timeoutMs > 60000) throw failure('INVALID_FIELD_TIMEOUT');
  async function request(action, method, session, body, decode) {
    const bound = action === 'join' ? undefined : decodeFieldJoinReceipt(session);
    const controller = new AbortController();
    let timer;
    const deadline = new Promise((_, reject) => {
      timer = setTimeout(() => {
        reject(failure('FIELD_REQUEST_UNKNOWN'));
        controller.abort();
      }, timeoutMs);
    });
    const operation = (async () => {
    let response;
    try {
      response = await fetchImpl(`${origin}/api/field-agent/${action}`, {
        // no-store only on GET: on a POST it makes Chromium preflight every time (see fieldKernelHttpPorts.mjs)
        method, signal: controller.signal, credentials: 'omit', redirect: 'error', ...(method === 'GET' ? { cache: 'no-store' } : {}), referrerPolicy: 'no-referrer',
        headers: { Accept: 'application/json', ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
          ...(bound ? { 'X-Field-Key': bound.credential } : {}) },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
    } catch {
      // Never leak fetch exception details, response bodies or credentials, and never retry a lost join.
      throw failure('FIELD_REQUEST_UNKNOWN');
    }
    if (response.status !== (action === 'leave' ? 204 : 200)) {
      throw failure('FIELD_HTTP_REJECTED', response.status);
    }
    if (action === 'leave') return;
    try {
      const decoded = decode(await response.json());
      if (bound && ['principalId', 'deviceKey', 'qualificationId', 'shiftId', 'credentialRevision', 'mode']
        .some(key => decoded[key] !== bound.qualification[key])) throw failure('FIELD_RECEIPT_INVALID');
      return decoded;
    } catch {
      throw failure('FIELD_RECEIPT_INVALID');
    }
    })();
    // Bound the response body as well as fetch. A lost join/leave is unknown,
    // never retried here, and a late result cannot turn the caller successful.
    try { return await Promise.race([operation, deadline]); }
    finally { clearTimeout(timer); }
  }
  return {
    async join(code) {
      if (typeof code !== 'string' || !/^[0-9]{6}$/.test(code)) throw failure('INVALID_PAIRING_CODE');
      return request('join', 'POST', undefined, { code }, decodeFieldJoinReceipt);
    },
    qualification: session => request('qualification', 'GET', session, undefined, decodeFieldQualification),
    leave: session => request('leave', 'POST', session),
  };
}
