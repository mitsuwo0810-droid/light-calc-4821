// Adapter between Ultraviolet and @mercuryworkshop/bare-transport:
// - UV passes request headers as an object; bare-transport expects an
//   array of [name, value] pairs and calls headers.push(...).
// - Bare requests are authenticated with the short-lived bare token
//   (Authorization header) instead of relying on cookies in the worker.
//   bare-transport captures globalThis.fetch at import time, so wrap it
//   before importing.
let bareToken = null;
let bareTokenAt = 0;
const nativeFetch = self.fetch.bind(self);

async function ensureBareToken() {
  if (bareToken && Date.now() - bareTokenAt < 4 * 60 * 1000) return bareToken;
  const response = await nativeFetch("/.well-known/halcyon-bare-token", {
    cache: "no-store",
    credentials: "include",
  });
  if (!response.ok) throw new Error(`Bare token request failed: HTTP ${response.status}`);
  const data = await response.json();
  bareToken = data.token;
  bareTokenAt = Date.now();
  return bareToken;
}

self.fetch = (input, init = {}) => {
  try {
    const url = new URL(input instanceof Request ? input.url : String(input), self.location.href);
    if (url.origin === self.location.origin && url.pathname.startsWith("/bare/")) {
      const headers = new Headers(init.headers || (input instanceof Request ? input.headers : undefined));
      if (bareToken) headers.set("Authorization", `Bearer ${bareToken}`);
      return nativeFetch(input, { ...init, headers, credentials: "include" });
    }
  } catch { /* fall through */ }
  return nativeFetch(input, init);
};

const { default: BareClient } = await import("/baremod/index.mjs");

export default class BareTransportAdapter extends BareClient {
  async request(remote, method, body, headers, signal) {
    await ensureBareToken();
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
