// The parts of ethers that liveClient.js uses. Contract methods come from `contract`, which the tests fill in.
export const contract = {};

export const toQuantity = (value) => `0x${value.toString(16)}`;
export class JsonRpcProvider {}
export class BrowserProvider {
  getNetwork = async () => ({ chainId: 31_337n });
  getSigner = async () => ({ getAddress: async () => `0x${'AB'.repeat(20)}`, signMessage: async () => '0xsigned' });
}
export class Contract {
  interface = { parseLog: (entry) => entry };
  constructor() {
    return new Proxy(this, {
      get: (target, name) => target[name] ?? Object.assign((...args) => contract[name](...args), { staticCall: async () => {} }),
    });
  }
}
