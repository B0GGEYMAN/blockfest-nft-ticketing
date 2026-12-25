# Contract

`contracts/src/BlockFestTickets.sol` is an ERC-721 (`BlockFest Ticket`, `BFT`) built on OpenZeppelin 5.1. It uses `ERC721Enumerable` so that a wallet's tickets can be listed without an indexer, at the cost of more gas per purchase and transfer.

## Roles

| Role | Can do |
| --- | --- |
| Admin (`DEFAULT_ADMIN_ROLE`) | Grant and revoke `ORGANISER_ROLE`, pause and unpause, cancel any unsettled event |
| Organiser (`ORGANISER_ROLE`) | Create events. The creator alone manages an event: VIP root, scanners, cancellation, proceeds |
| Scanner (per event) | Check tickets in. The event's organiser can always do this too |

Revoking `ORGANISER_ROLE` stops new events. It does not take existing events away.

## Functions

| Function | Caller | Effect |
| --- | --- | --- |
| `createEvent(params)` | Organiser role | Creates an event with fixed dates, prices and metadata |
| `setVipRoot(eventId, root)` | Event organiser | Publishes the VIP list; zero closes VIP sales |
| `setScanner(eventId, scanner, allowed)` | Event organiser | Authorises or removes a scanner |
| `cancelEvent(eventId)` | Event organiser or admin | Ends sales and makes every ticket, used or not, refundable at its original price |
| `releaseProceeds(eventId)` | Event organiser | Credits proceeds once the event has settled. Refused for a cancelled event |
| `buyTicket(eventId, tier, maxPrice, proof)` | Anyone | Buys one ticket and returns excess ETH |
| `refundTicket(tokenId, minAmount)` | Ticket holder | Burns the ticket and credits the refund. Reverts if that is less than `minAmount` |
| `claimKeptShare(eventId)` | Anyone who returned a ticket early | After a cancellation, credits the part of the price they had given up |
| `withdraw(to)` | Anyone with credits | Sends all of the caller's credits to `to` |
| `checkIn(tokenId, holder)` | Scanner or event organiser | Marks the ticket as used. No money moves |
| `pause()`, `unpause()` | Admin | Stops or resumes purchases and event creation only |

Views: `quote`, `refundQuote`, `refundBps`, `vipLeaf`, `settlementTime`, `canCheckIn`, `eventInfo`, `tierInfo`, `ticketInfo`, `ledgerInfo`, `credits`, `keptShares` and `purchases`.

## Event timeline

| When | What changes |
| --- | --- |
| Start − 14 days | Refund drops from 90% to 60% after this moment |
| Start − 7 days | Refund drops from 60% to 30% |
| Start − 2 days | Refunds close |
| Start − 12 hours | Check-in opens |
| Start | Sales close |
| End | Check-in closes. Used tickets can be transferred again |
| End + 3 days | Proceeds unlock, and the event can no longer be cancelled |

## Pricing

`PricingLib.price` is a pure function. With `sold` counting live tickets in the tier and `timeLeft` in seconds:

```
multiplier = 0.7
           + 0.6 × sold / supply
           + 0.2 × (30 days − timeLeft) / 30 days      only when timeLeft < 30 days

price = clamp(base × multiplier, floor, cap)
```

So `base` is the price at half sold, more than 30 days out. The arithmetic uses 18 decimals, and each division rounds down.

| Sold | Time left | Price for a base of 0.02 ETH, floor and cap not reached |
| --- | --- | --- |
| 0% | 60 days | 0.014 ETH |
| 50% | 60 days | 0.020 ETH |
| 50% | 15 days | 0.022 ETH |
| 100% | 0 | 0.030 ETH |

- For a fixed price, set floor, base and cap to the same value. For a free event, set all three to zero.
- The price can change between quoting and mining. `maxPrice` limits what the buyer accepts, and the contract keeps only the actual price.
- A refund lowers `sold`, so it also lowers the next price.

`shared/pricing.js` is a BigInt copy for display. When you change the formula, change the Solidity, the JavaScript and `contracts/test/vectors/pricing-vectors.json` together.

## VIP list

A leaf is `keccak256(keccak256(abi.encode(chainId, contract, eventId, wallet)))`. Pairs are sorted before hashing, as OpenZeppelin's `MerkleProof` expects.

A Merkle list was chosen over signed vouchers because no signing key has to stay online, the list is fixed by a public on-chain commitment, and replacing it takes one transaction and invalidates every old proof. The costs are one transaction per change and a slightly longer proof as the list grows.

VIP and general purchases count towards the same per-wallet limit. Tickets already sold are unaffected by a new list.

## Refunds

- The amount is a share of the price **actually paid** for that ticket, never of the current price.
- The refund goes to whoever holds the ticket when it is returned. After a resale, that is the new holder, and the amount is still based on the original sale price. Approved operators cannot refund a ticket.
- The refund can drop between reading `refundQuote` and mining. `minAmount` is the least the holder accepts.
- The kept share (10%, 40% or 70%) stays in the event's escrow. After a normal event it is part of the organiser's proceeds.
- After a cancellation, every ticket is refundable at 100% of its original price with no deadline, including used ones. Whoever returned a ticket earlier gets the kept share back with `claimKeptShare`. The organiser gets nothing.
- Without a cancellation, a used ticket is not refundable.
- A used ticket cannot be transferred until the event ends, so it cannot be sold to somebody who takes it for a valid one.
- Refunds and proceeds become credits. `withdraw` sends them, to another address if the caller prefers.
- The wallet limit counts purchases over the event's lifetime, so refunding does not allow buying again beyond it.

## Accounting

Each event has a ledger:

- `escrow`: ETH held for the event
- `liability`: the sum of prices paid for its live tickets, used or not

These hold after every transaction, and the invariant tests check them over random sequences of calls:

1. Until an event settles, `escrow = liability + sum(keptShares)`. That is exactly what its buyers are owed if it is cancelled.
2. Contract balance `= totalCredits + sum(escrow)`. ETH forced in through `selfdestruct` or block rewards can only make the balance larger.
3. `sold` equals the number of live tickets and never exceeds `supply`.

Checking a ticket in changes neither number, so an organiser cannot turn check-ins into money. They are paid once, when the event settles.
