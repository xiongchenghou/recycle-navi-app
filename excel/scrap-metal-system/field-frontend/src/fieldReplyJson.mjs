// Lexical boundary only: callers still validate complete reply shapes and identity.
// Snapshot Recorded.value is a Java Double domain, not the safe integer N domain.
const fail = () => { throw new TypeError('field reply JSON: invalid input'); };
const encoder = new TextEncoder();
function scalar(text) {
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (c >= 0xd800 && c <= 0xdbff) { const low = text.charCodeAt(++i); if (!(low >= 0xdc00 && low <= 0xdfff)) fail(); }
    else if (c >= 0xdc00 && c <= 0xdfff) fail();
  }
  return text;
}
function recordedValue(path) {
  return path.length === 10 && path[0] === 'result' && path[1] === 'kernel' && path[2] === 'result' &&
    path[3] === 'state' && path[4] === 'lines' && typeof path[5] === 'string' &&
    path[6] === 'readings' && typeof path[7] === 'string' && path[8] === 'recorded' && path[9] === 'value';
}
export function parseFieldReplyJson(text, { snapshot = false } = {}) {
  if (typeof snapshot !== 'boolean' || typeof text !== 'string' ||
    encoder.encode(text).length > (snapshot ? 1048576 : 262144)) fail();
  let at = 0;
  const ws = () => { while (at < text.length && /[\x20\t\r\n]/.test(text[at])) at++; };
  function string() {
    const start = at++;
    while (at < text.length) {
      const c = text[at++];
      if (c === '\\') { at++; continue; }
      if (c === '"') { try { return scalar(JSON.parse(text.slice(start, at))); } catch { fail(); } }
    }
    fail();
  }
  function value(path) {
    if (path.length > 24) fail();
    ws();
    if (text[at] === '"') return string();
    if (text[at] === '{') {
      at++; const result = Object.create(null), names = new Set(); ws();
      if (text[at] === '}') { at++; return result; }
      while (at < text.length) {
        ws(); if (text[at] !== '"') fail();
        const name = string(); if (names.has(name)) fail(); names.add(name);
        ws(); if (text[at++] !== ':') fail();
        result[name] = value([...path, name]); ws();
        const end = text[at++]; if (end === '}') return result; if (end !== ',') fail();
      }
      fail();
    }
    if (text[at] === '[') {
      at++; const result = []; ws(); if (text[at] === ']') { at++; return result; }
      while (at < text.length) {
        result.push(value([...path, result.length])); ws();
        const end = text[at++]; if (end === ']') return result; if (end !== ',') fail();
      }
      fail();
    }
    for (const [token, parsed] of [['null', null], ['true', true], ['false', false]]) {
      if (text.startsWith(token, at)) { at += token.length; return parsed; }
    }
    const token = /^-?(?:0|[1-9][0-9]*)(?:\.[0-9]+)?(?:[eE][+-]?[0-9]+)?/.exec(text.slice(at))?.[0];
    if (!token) fail();
    at += token.length; const parsed = Number(token);
    if (snapshot && recordedValue(path)) { if (!Number.isFinite(parsed) || parsed < 0) fail(); }
    else if (!/^(?:0|[1-9][0-9]*)$/.test(token) || !Number.isSafeInteger(parsed)) fail();
    return parsed;
  }
  const parsed = value([]); ws(); if (at !== text.length) fail(); return parsed;
}
