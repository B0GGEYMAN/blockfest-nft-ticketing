# Deploying to Sepolia

You need Foundry, Node.js 22.9 or later, a Sepolia RPC URL, and a deployer account with some Sepolia ETH from a faucet. Use new accounts that have never held real funds.

## 1. Contract

A deployed contract cannot be changed. If yours has no `claimKeptShare` function, it is an earlier version, so deploy again: it keeps the old refund and cancellation rules, and the current site does not work with it. Events and tickets do not move to the new contract.

```sh
cd contracts
make install
make test
cp .env.example .env    # set ADMIN_ADDRESS, INITIAL_ORGANISER and SEPOLIA_RPC_URL
```

Store the deployer key in Foundry's encrypted keystore, so it never sits in a file or in your shell history:

```sh
cast wallet import blockfest-deployer --interactive
```

Deploy:

```sh
source .env
forge script script/Deploy.s.sol --rpc-url "$SEPOLIA_RPC_URL" --account blockfest-deployer --broadcast
```

The script prints the contract address. To publish the source on Etherscan, set `ETHERSCAN_API_KEY` in `.env` and run this with the values you deployed with (use the zero address if you left the organiser empty):

```sh
forge verify-contract <address> src/BlockFestTickets.sol:BlockFestTickets \
  --chain sepolia --etherscan-api-key "$ETHERSCAN_API_KEY" --watch \
  --constructor-args "$(cast abi-encode 'constructor(address,address)' "$ADMIN_ADDRESS" "$INITIAL_ORGANISER")"
```

To add organisers later, from the admin account:

```sh
cast send <address> "grantRole(bytes32,address)" "$(cast keccak ORGANISER_ROLE)" <organiser> \
  --rpc-url "$SEPOLIA_RPC_URL" --account <admin keystore name>
```

## 2. Backend

1. Create a relay account and send it a little Sepolia ETH for gas: `cast wallet new`.
2. Copy `backend/.env.example` to `backend/.env` and fill it in. On a hosting platform, set the same names as secrets.
   - `HOST`: set `0.0.0.0`. The default, `127.0.0.1`, accepts connections from the same machine only, which is right for development and behind a proxy on the same machine.
   - `CORS_ORIGINS`: the exact origin of the frontend. The first entry appears in the sign-in message.
   - `TRUST_PROXY`: the number of proxies in front of the server, often `1`. If this is wrong, rate limits apply to the proxy or can be dodged.
   - `PINATA_JWT`: a key that may only pin JSON.
3. `npm ci --omit=dev && npm start`

The server exits at startup with a list of problems if the configuration is wrong or there is no contract at the address.

### Firestore

The default memory store loses VIP lists on every restart, so use Firestore for anything lasting.

1. Create a Firebase project with a Firestore database in Native mode.
2. Set `STORE=firestore`. Outside Google Cloud, also set `GOOGLE_APPLICATION_CREDENTIALS` to the path of a service-account file. Keep that file out of the repository.
3. Deploy the rules from the repository root: `firebase deploy --only firestore:rules --project <project id>`
4. Let Firestore delete expired nonces:

   ```sh
   gcloud firestore fields ttls update expireAt --collection-group=shortLived --enable-ttl --project <project id>
   ```

## 3. Frontend

Copy `frontend/.env.example` to `frontend/.env`, set `VITE_CONTRACT_ADDRESS` and `VITE_API_URL`, then:

```sh
npm ci
npm run build
```

Serve `frontend/dist` from any static host over HTTPS; browsers allow camera access only on HTTPS or localhost. The app uses hash routes, so no rewrite rules are needed. `VITE_` values are public and fixed at build time, so rebuild after changing them.

## 4. Check it

1. Connect the organiser wallet and create an event that starts within 12 hours.
2. On the Organise page, authorise the door server for the event.
3. With a second wallet, buy a ticket and make a door code.
4. With the organiser wallet, open the event's door link from the Organise page and scan it.
5. Confirm the `TicketCheckedIn` event on Etherscan.
