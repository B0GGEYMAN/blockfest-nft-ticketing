# Security

**This code has not been audited.** It is meant for a test network.

## Contract

| Threat | Handling |
| --- | --- |
| Reentrancy through ETH transfers or `onERC721Received` | State is written before external calls, and `buyTicket`, `refundTicket` and `withdraw` share a reentrancy guard |
| Refunds that cannot be paid | Payments stay in per-event escrow until 3 days after the event or until it is cancelled; escrow never drops below what live, unused tickets are owed |
| Refunding twice, or after entry | The ticket is burned on refund, and used tickets are refused |
| Price moving before a purchase is mined | `maxPrice` from the buyer |
| Reusing a VIP proof elsewhere | The leaf contains chain, contract, event and wallet |
| A recipient that rejects ETH | It blocks only its own withdrawal and can withdraw to another address |
| Ticket sold while standing at the door | `checkIn` takes the verified holder and reverts if the owner has changed |
| Pausing used to trap funds | Refunds, withdrawals, cancellation and check-in ignore the pause |

## Door codes

The code contains an EIP-712 message with event, ticket, holder, a random nonce and an expiry, bound to the chain and contract.

- **Screenshot or copied code:** it expires after 60 seconds by default and works once. A copy scanned before the original still gets in, and the original is then refused. This is the remaining risk, so staff should scan from the guest's own screen.
- **Changed code:** any change breaks the signature. The server also compares the message with the nonce it issued.
- **Copy of the event:** another organiser can create a free event with the same name and make your staff and the relay its scanners, because `setScanner` asks nobody for consent. The door is therefore opened for one event number, and the server refuses codes for any other. Staff should open the link their own organiser gave them and compare the event number and organiser address on the page.
- **Two scanners at once:** the nonce is consumed atomically, each ticket has a lock, and the contract refuses a second check-in.
- **Guessing or flooding:** nonces are 32 random bytes, and requests are limited to 240 a minute per IP address. Signed-in scanning is counted per wallet instead, so guests on the venue's Wi-Fi cannot use up the requests of the door staff. Signing in still counts per IP address (20 a minute). Staff should sign in with a first scan before the doors open, and again on mobile data if somebody blocks the Wi-Fi: a session lasts 2 hours.

## Backend

- Sign-in follows EIP-4361 with single-use nonces. Sessions are HMAC-signed and last 2 hours. They cannot be revoked individually; changing `SESSION_SECRET` ends all of them.
- Every organiser or scanner request is authorised against the contract at that moment, not against stored roles.
- The relay key can only check tickets in, and only for events whose organiser authorised it. If it leaks, an attacker could mark tickets as used while check-in is open, which also makes them non-refundable. Remove it with `setScanner(eventId, relay, false)` and use a new account.
- Metadata is fetched only from the configured IPFS gateway and never from URLs found on chain, which would allow server-side request forgery.
- VIP lists are readable only as a wallet's own proof. The organiser and whoever runs the server can see the full list.
- Browser access is limited to the origins in `CORS_ORIGINS`, input is validated by hand-written checks, and unexpected errors are logged but not returned.
- `firestore.rules` denies all direct client access.

## Trust and known limits

- **Organisers** can run a poor event or none at all and still be paid if nobody cancels it. The admin can cancel until 3 days after the event, which returns the money for unused tickets.
- **Organisers and scanners** can check in a ticket without the guest being there. That removes the guest's refund if the event is cancelled afterwards.
- **A dishonest organiser can collect early.** From 12 hours before the start they can check in every ticket themselves, cancel the event and collect the whole escrow at once, before anything has taken place. The admin cannot undo this, so give `ORGANISER_ROLE` only to people you trust.
- **After a cancellation** the organiser keeps the retained share of refunds made before it.
- **The admin** can cancel any unsettled event and pause sales, but cannot take funds. Use a multisig for anything beyond a demo.
- **An organiser who loses their wallet** loses access to its events and proceeds; there is no recovery.
- **An organiser can fill the event list** with new events. Older ones stay reachable with "Show older events", organisers always find their own on the Organise page, and the admin can revoke `ORGANISER_ROLE`, which stops new events.
- **Wallet limits** can be bypassed with several wallets.
- **Buying to raise the price** is possible within the wallet limit. It costs at least 10% of the price paid to reverse.
- **Rate limits and the memory store** live in one process. To run several instances, use Firestore and put a shared rate limiter in front. Guests behind one venue network share the limit for door codes, so tune it in `src/app.js`. Somebody who signs in with many wallets gets a scanning limit for each of them.
- **Submissions from the relay** are ordered within one process. Two instances must not share a relay key.
- **Contract wallets** cannot create door codes, because signatures are verified as plain ECDSA.
- **Metadata** depends on somebody keeping it pinned.

## Reporting a problem

Open an issue, leaving out any private keys. As this is a testnet project, there is no bounty.
