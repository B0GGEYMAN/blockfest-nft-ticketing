import { HttpError } from './errors.js';
import { metadata as validateMetadata } from './validation.js';

const PIN_URL = 'https://api.pinata.cloud/pinning/pinJSONToIPFS';
const CID_PATH = /^ipfs:\/\/([A-Za-z0-9]{46,100}(?:\/[\w-][\w.-]*)*)$/;
const MAX_METADATA_BYTES = 64 * 1024;

export function createIpfs({ jwt, gateway, fetch = globalThis.fetch, log }) {
  return {
    /** Pin a JSON document and return its ipfs:// address. */
    async pinJson(document) {
      if (!jwt) {
        throw new HttpError(503, 'pinning_not_configured', 'This server has no IPFS key. Pin the metadata yourself and enter its ipfs:// address.');
      }
      let cid;
      try {
        const response = await fetch(PIN_URL, {
          method: 'POST',
          headers: { 'content-type': 'application/json', authorization: `Bearer ${jwt}` },
          body: JSON.stringify({
            pinataContent: document,
            pinataMetadata: { name: `blockfest-${document.name}` },
            pinataOptions: { cidVersion: 1 },
          }),
          signal: AbortSignal.timeout(15_000),
        });
        if (!response.ok) throw new Error(`pinning service answered ${response.status}`);
        cid = (await response.json()).IpfsHash;
        if (typeof cid !== 'string' || !CID_PATH.test(`ipfs://${cid}`)) throw new Error('pinning service returned no CID');
      } catch (error) {
        log.error('pinning failed', { error: error.message });
        throw new HttpError(502, 'pinning_failed', 'The IPFS pinning service did not accept the metadata. Try again shortly.');
      }
      return `ipfs://${cid}`;
    },

    /**
     * Load metadata through the configured gateway, or return null. Only ipfs:// addresses are
     * followed: the URI comes from the chain, and fetching arbitrary URLs would allow SSRF.
     */
    async fetchMetadata(uri) {
      const path = CID_PATH.exec(uri)?.[1];
      if (!path) return null;
      try {
        const response = await fetch(new URL(path, gateway), { signal: AbortSignal.timeout(10_000) });
        if (!response.ok) return null;
        if (Number(response.headers.get('content-length') ?? 0) > MAX_METADATA_BYTES) return null;
        const body = await response.text();
        return body.length > MAX_METADATA_BYTES ? null : validateMetadata(JSON.parse(body));
      } catch (error) {
        log.error('metadata unavailable', { uri, error: error.message });
        return null;
      }
    },
  };
}
