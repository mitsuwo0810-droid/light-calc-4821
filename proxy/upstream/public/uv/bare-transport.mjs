// Adapter between Ultraviolet and @mercuryworkshop/bare-transport:
// - UV passes request headers as an object; bare-transport expects an
//   array of [name, value] pairs and calls headers.push(...).
// - The bare-mux worker fetch must carry the passphrase-gate cookie,
//   otherwise the gate answers 404 "Not found". bare-transport captures
//   globalThis.fetch at import time, so wrap it before importing.
const nativeFetch = self.fetch.bind(self);
self.fetch = (input, init = {}) => {
  try {
    const url = new URL(input instanceof Request ? input.url : String(input), self.location.href);
    if (url.origin === self.location.origin && url.pathname.startsWith("/bare/")) {
      return nativeFetch(input, { ...init, credentials: "include" });
    }
  } catch { /* fall through */ }
  return nativeFetch(input, init);
};

const { default: BareClient } = await import("/baremod/index.mjs");

export default class BareTransportAdapter extends BareClient {
  async request(remote, method, body, headers, signal) {
    const pairs = Array.isArray(headers)
      ? headers
      : Object.entries(headers || {});
    return super.request(remote, method, body, pairs, signal);
  }
  connect(url, protocols, requestHeaders, onopen, onmessage, onclose, onerror) {
    const pairs = Array.isArray(requestHeaders)
      ? requestHeaders
      : Object.entries(requestHeaders || {});
    return super.connect(url, protocols, pairs, onopen, onmessage, onclose, onerror);
  }
}
