# Architecture

Talocode Agent Wallet is one web app.

- The interface is TanStack Start, React, and Tailwind.
- Accounts are Better Auth. Data is Postgres (Neon when deployed, a local Postgres-compatible database in preview).
- Solana calls use `@solana/web3.js` 1.98 and `@solana/spl-token` against `https://api.devnet.solana.com`.
- The policy engine in `src/lib/wallet/policy.ts` is pure and tested. The store in `src/lib/wallet/store.server.ts` is the only place that writes payments.
- Signing is `src/lib/wallet/client-sign.ts`. A later delegated signer would replace that module. Nothing in the API assumes the server has a key.

## Payment path

1. An agent request hits a server function or `POST /api/v1/transactions`.
2. The policy runs. A failure does not create a spendable row.
3. A passing request is stored as `awaiting_approval`.
4. The browser asks for the unsigned transaction and the ciphertext.
5. The passphrase decrypts the key locally. The signed bytes go back.
6. The server checks the bytes match the row, submits them, and stores the signature.
7. Status becomes `confirmed` only after the cluster says so. Otherwise `submitted` or `failed`.

## Networks that are not built

The network value is fixed to `solana-devnet`. The policy rejects anything else. Adding mainnet later means a separate signer review, real fee handling, and an explicit user opt-in. It is not a config flag today.

## SDK, CLI, MCP, and API

The publishable package is `packages/agent-wallet` (`@talocode/agent-wallet`). The CLI is `talocode-wallet`. The MCP server is that package, also started by `mcp/server.mjs`. The in-app TypeScript client is `src/sdk/client.ts` and speaks the same routes.

`GET /api/v1/health` and `GET /api/v1/capabilities` are public. They do not call Devnet. Every other REST route still needs a bearer key. `POST /mcp` is the remote connector: no bearer returns 401 with OAuth discovery, and `/connect` mints a `cg_` grant that is questions or actions and expires. `request_payment` returns `signUrl`. The owner signs on that page. None of these clients can sign. The package can be packed locally. A registry publish is a separate step and is not claimed here.
