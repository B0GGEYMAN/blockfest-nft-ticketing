import { createContext, useContext } from 'react';

/** { client, account, rightNetwork, connect, switchNetwork, busy, error } */
export const WalletContext = createContext(null);
export const useWallet = () => useContext(WalletContext);
