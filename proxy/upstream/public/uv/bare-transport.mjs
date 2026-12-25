// Adapter: Ultraviolet passes request headers as an object, while
// @mercuryworkshop/bare-transport expects an array of [name, value] pairs
// and calls headers.push(...) (hence "headers.push is not a function").
import BareClient from "/baremod/index.mjs";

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
