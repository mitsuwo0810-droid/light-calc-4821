// epoxy-transport 3.x expects iterable [name, value] header pairs;
// Scramjet passes a plain object. Convert here.
import EpoxyClient from "/epoxy/index.mjs";

export default class EpoxyAdapter extends EpoxyClient {
  async request(remote, method, body, headers, signal) {
    const pairs = Array.isArray(headers) ? headers : Object.entries(headers || {});
    return super.request(remote, method, body, pairs, signal);
  }
  connect(url, protocols, requestHeaders, onopen, onmessage, onclose, onerror) {
    const pairs = Array.isArray(requestHeaders) ? requestHeaders : Object.entries(requestHeaders || {});
    return super.connect(url, protocols, pairs, onopen, onmessage, onclose, onerror);
  }
}
