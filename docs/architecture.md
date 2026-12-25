# Architecture

```mermaid
flowchart LR
    subgraph Browser
        UI[React app]
        W[Wallet]
    end
    subgraph Server
        API[Express API]
        R[Relay account]
    end
    C[(BlockFestTickets on Sepolia)]
    F[(Firestore)]
    I[(IPFS via Pinata)]

    UI -- reads --> C
    UI -- transactions and signatures --> W
    W -- buy, refund, organise --> C
    UI -- door codes, VIP proofs, metadata --> API
    API -- reads --> C
    API --> R -- checkIn --> C
    API --> F
    API -- pins metadata --> I
    UI -- metadata not in the index --> I
```

## Who decides what

| Data | Source of truth |
| --- | --- |
| Ownership, price, refunds, used status, roles, money | Contract |
| VIP list membership | Merkle root in the contract; the addresses are stored by the backend |
| Event description and venue | IPFS document referenced by the contract, copied into the index |
| Door-code nonces, sign-in nonces, check-in locks | Backend store |

The app reads events and tickets straight from the contract, so browsing, buying general tickets, refunds and withdrawals work while the backend is down. VIP purchases need it for the proof.

Events show as soon as the chain has answered. Their venue and description load afterwards, from the backend's index or else from IPFS. The event list asks for the whole index once, other pages for one event. So a dead IPFS address leaves only its own description empty.

## Shared code

`shared/` has no dependencies and is imported by relative path from both apps:

- `abi.js`: the only copy of the contract interface
- `pricing.js`: BigInt mirror of the price and refund formulas, used for display
- `merkle.js`: VIP tree and proofs, with the hash functions passed in
- `checkin.js`: the EIP-712 message and the QR text format

## Buying a ticket

```mermaid
sequenceDiagram
    actor B as Buyer
    participant UI as App
    participant API as Backend
    participant C as Contract
    opt VIP tier
        UI->>API: sign in, then request the proof
        API-->>UI: Merkle proof for this wallet
    end
    UI->>C: quote(eventId, tier)
    C-->>UI: price
    UI->>B: confirm in the wallet (price + 3% as the maximum)
    B->>C: buyTicket(eventId, tier, maxPrice, proof)
    C->>C: check sale, limit, proof and price, then escrow the price
    C-->>B: ticket and any excess ETH
```

## Checking in

```mermaid
sequenceDiagram
    actor G as Guest
    actor S as Door staff
    participant API as Backend
    participant C as Contract
    G->>API: POST /api/checkin/challenge
    API->>C: owner, status, event times
    API-->>G: nonce, valid for 60 seconds
    G->>G: wallet signs the EIP-712 message, app shows the QR
    S->>API: POST /api/checkin/verify with the door's event id and the scanned text
    API->>API: is the code for this event?
    API->>C: is this staff wallet a scanner for the event?
    API->>API: expiry and signature
    API->>C: owner and status again
    API->>API: use up the nonce, lock the ticket
    API->>C: checkIn(tokenId, holder) from the relay account
    C-->>API: mined, ticket marked as used
    API-->>S: Admit
```

Staff open the door for one event (`#/door/<event id>`), from a link that the organiser copies on the Organise page. A code for any other event is refused with `wrong_event`. The scanner shows at once, while the event's name and organiser load.

The page says "Do not admit" only when the server refused the guest. If the server was busy, failed or did not answer, it says "Not checked. Scan again."

The nonce is used up only after every read has succeeded, so a network failure during the checks does not cost the guest their code. The relay signs the transaction itself, so its hash is known even if the node's reply to the submission is lost. The server then asks for the receipt every 2 seconds and ignores failed requests. If it has not seen the transaction mined after 45 seconds, the response is `pending` and the ticket stays locked for 10 minutes.

## API

Endpoints marked "yes" need `Authorization: Bearer <token>` from `/api/auth/verify`.

| Method and path | Session | Purpose |
| --- | --- | --- |
| `GET /api/health` | | Status and the relay address |
| `POST /api/auth/nonce` | | Sign-in message for a wallet (EIP-4361) |
| `POST /api/auth/verify` | | Exchange the signature for a 12-hour token |
| `GET /api/events`, `GET /api/events/:id` | | Event index |
| `POST /api/events/:id/sync` | yes, organiser of the event | Copy an event from the chain into the index |
| `PUT /api/events/:id/vip-list` | yes, organiser of the event | Store the list and return its root. The list already on chain keeps working until the new root is published |
| `GET /api/events/:id/vip-proof` | yes | The signed-in wallet's own proof |
| `POST /api/metadata` | yes, `ORGANISER_ROLE` | Validate and pin event metadata |
| `POST /api/checkin/challenge` | | Nonce for a door code, with its expiry time and its lifetime in seconds |
| `POST /api/checkin/verify` | yes, scanner for the event | Verify a code for the event in `eventId` and check the ticket in |

Errors look like `{ "error": { "code": "code_expired", "message": "…" } }`. Codes are stable, and messages are written to be shown to people.

## Backend structure

`src/services` holds the logic and receives its chain, store, clock and randomness as arguments, so the tests run it without a network. `src/chain.js` is the only file that uses ethers, `src/app.js` the only one that uses Express, and `src/stores/firestore.js` the only one that uses Firebase.
