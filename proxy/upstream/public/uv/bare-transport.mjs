// Adapter: @mercuryworkshop/bare-transport returns response headers as an
// object, while Ultraviolet/bare-mux expects an array of [name, value]
// pairs (hence "headers.push is not a function"). Convert on the way out.
import BareClient from "/baremod/index.mjs";

export default class BareTransportAdapter extends BareClient {
  async request(remote, method, body, headers, signal) {
    const result = await super.request(remote, method, body, headers, signal);
    if (result && result.headers && !Array.isArray(result.headers)) {
      result.headers = Object.entries(result.headers);
    }
    return result;
  }
}
