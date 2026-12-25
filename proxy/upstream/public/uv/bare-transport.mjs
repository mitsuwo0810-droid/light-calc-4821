// Adapter: Ultraviolet passes request headers as an object, while
// @mercuryworkshop/bare-transport expects an array of [name, value] pairs
// and calls headers.push(...) (hence "headers.push is not a function").
import BareClient from "/baremod/index.mjs";

// The bare-mux worker fetch does not send cookies by default, so the
// passphrase gate answered 404 "Not found". Force credentials on /bare/.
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
