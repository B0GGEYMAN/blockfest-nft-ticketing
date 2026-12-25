const ADDRESS = /^0x[0-9a-fA-F]{40}$/;

/** Parse and check environment variables, reporting every problem at once. */
export function loadConfig(env) {
  const problems = [];
  const check = (ok, message) => ok || problems.push(message);
  const integer = (name, fallback, min, max) => {
    const value = Number(env[name] || fallback);
    check(Number.isInteger(value) && value >= min && value <= max, `${name} must be an integer from ${min} to ${max}`);
    return value;
  };

  const config = {
    host: env.HOST || '127.0.0.1',
    port: integer('PORT', 8787, 1, 65_535),
    trustProxy: integer('TRUST_PROXY', 0, 0, 10),
    corsOrigins: (env.CORS_ORIGINS || 'http://localhost:5173').split(',').map((origin) => origin.trim()).filter(Boolean),
    sessionSecret: env.SESSION_SECRET ?? '',
    chainId: integer('CHAIN_ID', 11_155_111, 1, Number.MAX_SAFE_INTEGER),
    rpcUrl: env.RPC_URL ?? '',
    contractAddress: env.CONTRACT_ADDRESS ?? '',
    scannerPrivateKey: env.SCANNER_PRIVATE_KEY ?? '',
    doorCodeTtl: integer('DOOR_CODE_TTL', 60, 15, 300),
    pinataJwt: env.PINATA_JWT ?? '',
    ipfsGateway: env.IPFS_GATEWAY || 'https://gateway.pinata.cloud/ipfs/',
    store: env.STORE || 'memory',
  };

  for (const origin of config.corsOrigins) {
    check(URL.canParse(origin) && new URL(origin).origin === origin, `CORS_ORIGINS entry "${origin}" must be an exact origin such as https://example.com`);
  }
  check(config.corsOrigins.length > 0, 'CORS_ORIGINS must list at least one origin');
  check(config.sessionSecret.length >= 32, 'SESSION_SECRET must be at least 32 characters');
  check(URL.canParse(config.rpcUrl), 'RPC_URL must be a URL');
  // Without the final slash, resolving a CID against the gateway would drop the last part of its path.
  check(URL.canParse(config.ipfsGateway) && new URL(config.ipfsGateway).pathname.endsWith('/'), 'IPFS_GATEWAY must be a URL ending in /');
  check(ADDRESS.test(config.contractAddress), 'CONTRACT_ADDRESS must be the deployed contract address');
  check(/^0x[0-9a-fA-F]{64}$/.test(config.scannerPrivateKey), 'SCANNER_PRIVATE_KEY must be a 0x-prefixed 32-byte key');
  check(['memory', 'firestore'].includes(config.store), 'STORE must be "memory" or "firestore"');

  if (problems.length) throw new Error(`Invalid configuration:\n- ${problems.join('\n- ')}`);
  return config;
}
