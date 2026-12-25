const env = import.meta.env;

export const config = {
  contractAddress: env.VITE_CONTRACT_ADDRESS || '',
  chainId: Number(env.VITE_CHAIN_ID || 11_155_111),
  rpcUrl: env.VITE_RPC_URL || 'https://ethereum-sepolia-rpc.publicnode.com',
  explorerUrl: env.VITE_EXPLORER_URL || 'https://sepolia.etherscan.io',
  apiUrl: (env.VITE_API_URL || '').replace(/\/$/, ''),
  ipfsGateway: (env.VITE_IPFS_GATEWAY || 'https://gateway.pinata.cloud/ipfs').replace(/\/*$/, '/'),
};

export const networkName = config.chainId === 11_155_111 ? 'Sepolia' : `chain ${config.chainId}`;
