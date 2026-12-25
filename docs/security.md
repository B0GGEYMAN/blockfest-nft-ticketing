# Security

**This code has not been audited.** It is meant for a test network.

## Contract

| Threat | Handling |
| --- | --- |
| Reentrancy through ETH transfers or `onERC721Received` | State is written before external calls, and `buyTicket`, `refundTicket` and `withdraw` share a reentrancy guard |
| Refunds that cannot be paid | Payments stay in per-event escrow until 3 days after the event. Until then the escrow equals what all buyers would get back after a cancellation |
| An organiser checking in every ticket, cancelling and collecting | Check-in moves no money, and a cancelled event pays its organiser nothing |
| An organiser announcing a cancellation to make people return tickets for less | After a real cancellation they get the rest back with `claimKeptShare`. The site says in the return dialog that the event is not cancelled on chain |
| Refunding twice, or after entry | The ticket is burned on refund. A used ticket is refunded only after a cancellation |
| Selling a used ticket as a valid one | A used ticket cannot be transferred until the event ends |
| Price or refund moving before a transaction is mined | `maxPrice` from the buyer, `minAmount` from the holder who returns a ticket |
| Reusing a VIP proof elsewhere | The leaf contains chain, contract, event and wallet |
| A recipient that rejects ETH | It blocks only its own withdrawal and can withdraw to another address |
| Ticket sold while standing at the door | `checkIn` takes the verified holder and reverts if the owner has changed |
| Pausing used to trap funds | Refunds, withdrawals, cancellation and check-in ignore the pause |

## Door codes

The code contains an EIP-712 message with event, ticket, holder, a random nonce and an expiry, bound to the chain and contract.

- **Screenshot or copied code:** it expires after 60 seconds by default and works once. A copy scanned before the original still gets in, and the original is then refused. This is the remaining risk, so staff should scan from the guest's own screen.
- **Changed code:** any change breaks the signature. The server also compares the message with the nonce it issued.
- **Copy of the event:** another organiser can create a free event with the same name and make your staff and the relay its scanners, because `setScanner` asks nobody for consent. The door is therefore opened for one event number, and the server refuses codes for any other. Staff should open the link their own organiser gave them and compare the event number and organiser address on the page.
- **Checking in without the server:** organisers and staff can call `checkIn(tokenId, holder)` on the contract themselves. That call names no event, and the contract accepts it for every event that made the wallet a scanner, a copy of yours included. Before each call:
  1. Read `ticketInfo(tokenId)` and compare its `eventId` with your event number. Refuse the ticket if they differ.
  2. Compare `holder` with the wallet that the person in front of you opens on their own phone. Nobody checks a signature here, so a picture of an address proves nothing.
- **Two scanners at once:** the nonce is consumed atomically, each ticket has a lock, and the contract refuses a second check-in.
- **Guessing or flooding:** nonces are 32 random bytes, and requests are limited to 240 a minute per IP address. Signed-in scanning is counted per wallet instead, so guests on the venue's Wi-Fi cannot use up the requests of the door staff. Signing in still counts per IP address (20 a minute). A guest on the Wi-Fi can use those up, so staff should sign in with a first scan before the guests arrive. The session lasts 12 hours and survives a reload of the page, but not a new tab, a change of wallet or an event that is longer. If signing in is blocked, mobile data has another IP address.

## Backend

- Sign-in follows EIP-4361 with single-use nonces. Sessions are HMAC-signed and last 12 hours, the time from the doors opening to the start. The browser keeps the token in `sessionStorage`, so a script injected into the page could read it. It proves only which wallet signed in: what that wallet may do is read from the contract for each request, so removing a scanner works at once. Sessions cannot be revoked individually; changing `SESSION_SECRET` ends all of them.
- Every organiser or scanner request is authorised against the contract at that moment, not against stored roles.
- The relay key can only check tickets in, and only for events whose organiser authorised it. If it leaks, an attacker could mark tickets as used while check-in is open, so that their guests are refused at the door. It could not take money. Remove it with `setScanner(eventId, relay, false)` and use a new account.
- Metadata is fetched only from the configured IPFS gateway and never from URLs found on chain, which would allow server-side request forgery.
- VIP lists are readable only as a wallet's own proof. The organiser and whoever runs the server can see the full list. A proof contains the hash of a neighbour on the list, and it becomes public with the purchase, so somebody who suspects a certain wallet can check whether it is that neighbour.
- Browser access is limited to the origins in `CORS_ORIGINS`, input is validated by hand-written checks, and unexpected errors are logged but not returned.
- `firestore.rules` denies all direct client access.
- `npm audit` (December 2026) reports nothing for the frontend and 8 moderate findings for the backend, all from `uuid` below `firebase-admin` 13, in a function that this project does not use.

## Trust and known limits

- **An organiser who does not show up** is still paid if the admin does nothing for 3 days after the event. Until then the admin can cancel it, which gives ticket holders the original price back. Give `ORGANISER_ROLE` only to people you trust.
- **Organisers and scanners** can check in a ticket without the guest being there. That guest is refused at the door and cannot pass the ticket on, but still gets the original price back if the event is cancelled.
- **Organisers can push up their own price** by buying their own tickets. The money returns to them with the proceeds, so it costs them only network fees. The highest price is fixed when the event is created, and buyers see the price before they pay.
- **The admin** can cancel any unsettled event, pause sales and appoint organisers, but cannot take funds. Somebody who steals the admin key can therefore cancel every event until 3 days after its end: ticket holders get the original price back, and the organisers get nothing. Use a multisig for anything beyond a demo.
- **An older deployment keeps its old rules.** A contract cannot be changed after it is deployed, and this site does not work with the earlier version. Deploy again to get these rules.
- **A resale is at the buyer's own risk.** Every refund, also after a cancellation, is based on the ticket's original price. Somebody who paid more in a resale does not get the difference back.
- **A stolen organiser key** can cancel each of that organiser's events until 3 days after its end, which wipes out the income of an event that took place as planned. After those 3 days it can collect the proceeds instead. Nobody can undo either, so keep the key in a hardware wallet, and collect and withdraw as soon as the 3 days are over.
- **An organiser who loses their wallet** loses access to its events and proceeds; there is no recovery.
- **An organiser can fill the event list** with new events. Older ones stay reachable with "Show older events", organisers always find their own on the Organise page, and the admin can revoke `ORGANISER_ROLE`, which stops new events.
- **Wallet limits** can be bypassed with several wallets.
- **Anybody else can buy to raise the price** within the wallet limit. Returning the ticket costs them at least 10% of what they paid.
- **Rate limits and the memory store** live in one process. To run several instances, use Firestore and put a shared rate limiter in front. Guests behind one venue network share the limit for door codes, so tune it in `src/app.js`. A wallet that is refused as a scanner 10 times in a minute is stopped before the contract is read again. Somebody who signs in with many wallets gets these limits for each of them: about 10 new wallets a minute from one IP address, each good for 12 hours. That can still load the RPC node, so choose an RPC plan with room to spare.
- **Submissions from the relay** are ordered within one process. Two instances must not share a relay key.
- **Contract wallets** cannot create door codes, because signatures are verified as plain ECDSA.
- **Metadata** depends on somebody keeping it pinned.

## Reporting a problem

See [SECURITY.md](../SECURITY.md).
