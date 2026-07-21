# Kaspa Pact

Kaspa Pact is a Cloudflare Workers application for deterministic SilverScript covenants on Kaspa testnet-10. The public product contains two focused workflows:

- Two-party trade escrow with separate buyer and seller funding signatures.
- Heartbeat inheritance vaults with one to five immutable heirs and fixed percentage allocation.

The application does not use AI. Contract source is deterministic, private keys remain in KasWare, and every transaction is preflighted before the browser broadcasts it to TN10.

## Safety boundary

- SilverScript is pinned to the reviewed experimental baseline at commit `26e3b9f94821b6fe47a2492755252ec4f995abb1`.
- Mainnet actions are disabled. The UI and transaction builders currently target `testnet-10` only.
- A compiled room or vault has zero on-chain value. The UI reports funds as locked only after wallet signatures, broadcast, and exact covenant UTXO confirmation.
- The Worker never receives private keys or seed phrases.
- D1 stores shared room/vault state and hashes of browser-held bearer tokens.
- Obtain an independent contract and transaction-builder audit before enabling mainnet.

## Trade escrow

1. The buyer creates a room and defines both deposits and a timeout.
2. The seller joins with a separate TN10 wallet.
3. Each participant selects a funded UTXO and signs only their own funding input.
4. After both signatures, the browser preflights and broadcasts the shared funding transaction.
5. The buyer can release funds to the seller. A pre-timeout refund requires both signatures; the timeout branch refunds the buyer after expiry.
6. Before any funding signature exists, participants can leave and an empty buyer room can be deleted.

## Inheritance vault

1. The owner selects one to five TN10 heir addresses, immutable shares totaling 100%, an amount, and a heartbeat interval.
2. The server deterministically builds and compiles the matching SilverScript source.
3. The owner signs and broadcasts funding from KasWare; the vault becomes active only after node confirmation.
4. A heartbeat recreates the same covenant output and resets its relative DAA age. The owner can withdraw at any time.
5. After expiry, anyone can trigger the inherit branch, but the covenant fixes every heir address, payout amount, and output order.
6. Kaspa does not initiate transactions automatically, so an heir, trusted person, or keeper must trigger inheritance after expiry.

## Local development

Requirements: Node.js 22.13 or newer.

```bash
npm install
npm run dev
```

Copy `.env.example` to `.env.local` only when overriding the Kascov-compatible compiler/preflight endpoint.

## Cloudflare deployment

Configure the `DB` D1 binding, apply the SQL migrations in `drizzle/`, then deploy:

```bash
npm run build
npx wrangler d1 migrations apply silverforge-rooms --remote --config wrangler.direct.jsonc
npm run deploy
```

The current production config uses the custom domain `cov.w00c00.cyou`. Forks should replace the route, D1 database name, and database ID in `wrangler.direct.jsonc`.

## Active API routes

- `GET|POST /api/rooms` — escrow room discovery, signing state, confirmation, and settlement metadata.
- `GET|POST /api/inheritance` — inheritance vault creation, confirmation, heartbeat, withdrawal, and public post-expiry claim metadata.
- `GET /api/network` — current TN10 DAA information for human-readable time estimates.
- `POST /api/preflight` — bounded TN10 Kascov preflight proxy used before browser broadcast.

Run `npm test` for the production build and deterministic unit tests. To intentionally call the public TN10 compiler/preflight service, run:

```bash
RUN_TN10_INTEGRATION=1 node --test tests/inheritance-preflight.integration.test.mjs
```
