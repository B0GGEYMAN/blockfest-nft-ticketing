// Lets Node load liveClient.js without ethers, a chain or Vite's import.meta.env.
const STUBS = { ethers: './ethers.js', './config.js': './config.js' };

export const resolve = (specifier, context, next) =>
  STUBS[specifier] ? { url: new URL(STUBS[specifier], import.meta.url).href, shortCircuit: true } : next(specifier, context);
