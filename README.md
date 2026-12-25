# BlockFest: NFT event ticketing

Event tickets as ERC-721 tokens on the Sepolia testnet. Prices follow demand, VIP seats need an allowlist proof, refunds are paid from escrow, and the QR code at the door is signed by the ticket holder's wallet and works once.

**Deployment:** no contract address ships with this repository. Deploy your own with [docs/deployment.md](docs/deployment.md), then put the address in `CONTRACT_ADDRESS` (backend) and `VITE_CONTRACT_ADDRESS` (frontend).

> This is a student project for a test network. It has not been audited. Do not use it with real money.

## Features

- **Dynamic pricing.** Each ticket's price is a pure function of seats sold and time left, between a floor and a cap. Buyers set a maximum price, and any excess ETH comes back in the same transaction.
- **VIP verification.** The organiser publishes a Merkle root. A proof is bound to the chain, contract, event and wallet.
- **Funded refunds.** 90%, 60% or 30% of the ticket's original price, depending on timing. If the event is cancelled, whoever holds a ticket gets 100% of its original price, checked in or not, and people who had returned one for less can claim the rest. After a resale that is the price of the first sale, not what the holder paid. Organisers are paid 3 days after the event ends, and nothing for a cancelled event.
- **One-time door codes.** The holder signs a nonce that lasts 60 seconds. Staff open the door for one event, and the server checks the event, signature, ownership and ticket status before it records the check-in on chain.
- **Organiser tools.** Create events, publish VIP lists, authorise door staff, cancel and collect proceeds.
- **Demo mode.** The app runs without a wallet or contract on made-up data, labelled as a demo on every page.

## Architecture

```
contracts/  Solidity contract, deploy script and Foundry tests
shared/     ABI, pricing mirror, Merkle tree and door-code format, used by both apps
backend/    Express API: check-in, IPFS pinning, VIP proofs, event index (Firestore or memory)
frontend/   React app (Vite, ethers v6)
docs/       Architecture, contract, security and deployment notes
```

The contract is the source of truth for ownership, prices and money. The backend can admit people at the door but cannot move funds. More in [docs/architecture.md](docs/architecture.md) and [docs/contract.md](docs/contract.md).

## Quick start

You need Node.js 22.9 or later. The contract also needs [Foundry](https://book.getfoundry.sh/getting-started/installation) and `make`.

### Look around in demo mode

```sh
cd frontend
npm ci
npm run dev
```

Open http://localhost:5173/?demo.

### Run everything on a local chain

1. Start a chain. Anvil prints funded test accounts with their keys; never use these on a public network.

   ```sh
   anvil
   ```

2. Deploy, using the first account as admin and organiser:

   ```sh
   cd contracts
   make install
   ADMIN_ADDRESS=<account 0> INITIAL_ORGANISER=<account 0> \
     forge script script/Deploy.s.sol --rpc-url http://127.0.0.1:8545 --broadcast --private-key <key 0>
   ```

3. Start the backend. Copy `backend/.env.example` to `backend/.env` and set:

   ```sh
   SESSION_SECRET=<output of: openssl rand -hex 32>
   CHAIN_ID=31337
   RPC_URL=http://127.0.0.1:8545
   CONTRACT_ADDRESS=<address printed by the script>
   SCANNER_PRIVATE_KEY=<key 1>
   ```

   ```sh
   cd backend && npm ci && npm run dev
   ```

4. Start the frontend. Copy `frontend/.env.example` to `frontend/.env` and set:

   ```sh
   VITE_CONTRACT_ADDRESS=<the same address>
   VITE_CHAIN_ID=31337
   VITE_RPC_URL=http://127.0.0.1:8545
   ```

   ```sh
   cd frontend && npm ci && npm run dev
   ```

5. Import account 0 into your browser wallet, open http://localhost:5173 and create an event on the Organise page. Without a Pinata key, fill in the metadata address with any `ipfs://` URI. To try the door, set the start within the next 12 hours and authorise the door server for the event.

For Sepolia, follow [docs/deployment.md](docs/deployment.md).

## Testing

```sh
cd contracts && make test    # unit, fuzz and invariant tests
cd backend && npm test       # API, check-in, rate limit, pricing, Merkle and ABI tests
cd frontend && npm test      # helpers, the demo's money rules and the contract client
cd frontend && npm run build
```

The Solidity and JavaScript pricing code read the same [test vectors](contracts/test/vectors), and so do the VIP leaf and proof code. A backend test compares `shared/abi.js` with the contract source. CI runs all of this on every push.

The frontend tests cover helper functions, the demo, and the contract client against a stubbed contract. Tests that need Express, ethers or Vite are skipped if you have not run `npm ci`. Pages, wallet prompts and the camera have no automated tests.

## Limits

- Wallet limits stop one wallet from buying too many tickets, not one person with many wallets.
- The door depends on the backend and an RPC node. If the server is down, an organiser or staff wallet can still call `checkIn(tokenId, holder)` directly. **That call names no event, so check two things first:** `ticketInfo(tokenId).eventId` must be your event number, and `holder` must be the wallet of the person in front of you. The reasons are in [docs/security.md](docs/security.md#door-codes).
- Door codes need a wallet that signs with a private key. Contract wallets (EIP-1271) can buy and refund but cannot make door codes.
- Refunds go to the current holder at the original price. Resale prices are not tracked.
- An event cannot be rescheduled, only cancelled and created again.
- The event list loads 50 events at a time, newest first. The Organise and My tickets pages look through every event, and My tickets through every ticket of the wallet, 50 at a time. With thousands of them that takes a minute or more; an organiser can open an event by its number meanwhile.

The threat model and known trade-offs are in [docs/security.md](docs/security.md).

## License

[MIT](LICENSE) © 2026 Shubham Dabas
