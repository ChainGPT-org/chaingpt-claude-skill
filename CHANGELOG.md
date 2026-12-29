# Changelog

## [1.28.1] - 2026-12-29
### Fixed
- `chaingpt_research_token`, `chaingpt_intel_token` and `chaingpt_tron_research_token` show the price of the token that was asked for, or say that there is none. Prices name their token.

## [1.28.0] - 2026-12-29
### Changed
- The 1inch, CoW, OpenOcean, Jupiter and Across builders require `minAmountOut`, the least output you accept, in the output token's smallest unit.
- `chaingpt_x402_fetch` completes a payment with `paymentId` and `signature` instead of `xPaymentHeader`, and `chaingpt_x402_build_payment` is a preview that takes no signature.

### Added
- `chaingpt_x402_fetch` lists all payment options of a server and takes `option` to choose one.
- The 1inch, CoW, OpenOcean and Jupiter builders compare the quote with DexScreener's prices and refuse one more than 5% below them.

## [1.27.1] - 2026-12-28
### Changed
- Update @chaingpt/nft to 0.1.5. After updating the plugin, rerun `npm ci --omit=dev --ignore-scripts` in `mcp-server`. (#150)

## [1.27.0] - 2026-12-12
### Security
- 1inch `swap_tx` decodes the router calldata and accepts only the v6 generic `swap()`, bound to the requested source and destination tokens, amount and recipient (the wallet, or 0 for the sender). `srcReceiver` must be the executor the call hands control to, `flags` must be 0, and the minimum output must be at least the quote less slippage. Other router methods (`unoswap*`, `clipperSwap` and so on) are refused as unprovable. The output shows the decoded minimum, receivers and executor, and notes that the minimum is checked against 1inch's own quote. (#148)
- A new admin-only policy field, `maxSwapSlippageBps` (default 300, range 0–5000), caps slippage for 1inch swaps and CoW orders. It is checked before any request is sent. (#148)
- Restricted ERC-4337 native transfers need the recipient in the new admin-only `allowedNativeRecipients` list. `allowedToAddresses` no longer authorizes value transfers. A recipient reported to have code, or an unclear RPC answer, is refused. (#146, #148)
- Swap transactions built by OpenOcean and Jupiter are checked against the request: router, tokens, recipient and minimum output. (#144)
- Polymarket orders bind expiration and order type to the signed order. (#145)
- The running admin dashboard's token and sessions stay with `serve_ui`; an MCP caller can no longer rotate them. (#143)
- `httpJson` reads success bodies with an 8 MiB cap (16 KiB for errors) before parsing, including chunked, compressed and wrong-length bodies. Plan files are size-checked before every read and write (1 MiB per file, 64 MiB in total), and `mark_step` text is limited to 1024 characters. (#147)

### Changed
- Restricted wallets that send native value must list recipients in `allowedNativeRecipients`. Until an admin adds them, those transfers are refused.

## [1.26.0] - 2026-11-24
### Security
- Bundler (ERC-4337) and x402 facilitator calls go through the checked public transport: https only, public addresses checked at connect time, redirects never followed, a 1 MB body cap, and errors that name only the host (no URL, response bytes or parser `rawPacket`). `x402_fetch` and ERC-8004 agent-card reads use the same body cap. (#138)
- The x402 mainnet guard now asks before any signed payment leaves the plugin: an `x402_fetch` carrying an `xPaymentHeader`, and any facilitator call carrying a `paymentPayload` (verify as well as settle). It shows destination, amount and payee when known. (#140)
- The ERC-4337 signer applies `maxTxGas` to the sum of call, verification, pre-verification and paymaster gas, so a bundler cannot inflate the components the cap used to skip. (#139)
- `save_plan` is limited to 256 KB of payload/notes and 500 plans; `list_plans` skips files over 1 MB without reading them. (#141)

### Fixed
- The MCP server entry now lives in `.claude-plugin/plugin.json` instead of a root `.mcp.json`. Claude Code also reads a root `.mcp.json` as project config, where `${CLAUDE_PLUGIN_ROOT}` is empty, so opening this repo as a project started a server that crashed at launch. Plugin installs are unchanged.

## [1.25.0] - 2026-11-01
### Added
- Polymarket deposit-wallet orders (`signatureType` 3): `maker` is the deposit wallet and `signer` its owner EOA. The owner signs the ERC-7739 `TypedDataSign` envelope; `chaingpt_pm_submit_signed_order` checks that the signature recovers to the owner, wraps it for ERC-1271 as the official client does, and authenticates as the owner. A test reproduces the full signature in Polymarket's published client vector.

### Changed
- `chaingpt_pm_place_order_payload` reads the token's live order book: the book's version and neg_risk choose the signing domain, prices must sit on its tick size, and sizes must meet its minimum. The `bookVersion` and `negRisk` inputs are gone.
- The Polymarket skill describes order placement instead of calling it a follow-up.

## [1.24.2] - 2026-11-01
### Fixed
- Polymarket orders use the current CLOB order format, checked against Polymarket's docs and `clob-client-v2`. The signed `Order` struct is now salt, maker, signer, tokenId, makerAmount, takerAmount, side (uint8), signatureType (uint8), timestamp (unix ms), metadata and builder. Expiration is no longer signed; it travels in the POST body. CTF books sign against domain version "2" on the new CTF / Neg-Risk exchanges. Books that report `version: "v2"` sign against domain version "3" on `0xe3333700cA9d93003F00f0F71f8515005F6c00Aa`. A test checks the domain separator and struct hash against Polymarket's published client vector.
- `chaingpt_pm_place_order_payload` takes `bookVersion` ("ctf" or "v2") and no longer takes `feeRateBps`. Sizes are rounded down to 2 decimals and prices finer than 4 decimals are refused. `chaingpt_pm_orderbook` shows the book version, neg_risk, tick size and minimum order size. `chaingpt_pm_market` lists position ids for v2 markets.
- `chaingpt_pm_submit_signed_order` sends the official client's body shape and refuses legacy-format orders, which can no longer be filled. The API key is still sent as `owner`, the signer as `POLY_ADDRESS`, side as "BUY"/"SELL" and the salt as an exact JSON number.

Not supported yet: deposit-wallet orders (`signatureType` 3), which need an ERC-7739-wrapped signature.

### Security
- `follow-redirects` 1.16.2 (via axios): custom credential headers are no longer forwarded across redirects (Dependabot high-severity alert).

## [1.24.1] - 2026-11-01
### Fixed
- Tron unsigned builders decode the node-built transaction strictly (no duplicate, unknown or TRC-10 fields, memos, permission ids or >24h expiry) and refuse it unless txID, owner, recipient or contract, amount, call data and fee limit match the request.
- `chaingpt_dex_approve_tx` checks caller-supplied decimals against the token's `decimals()`.
- 1inch/CoW amounts must be positive decimals within the token's precision (no silent truncation); CoW order lifetime is 1-1440 minutes.
- Polymarket order submission sends the CLOB API key as `owner` and the signer address as `POLY_ADDRESS`, as the CLOB API expects (fixes proxy-wallet orders).
- Polymarket submission sends `side` as "BUY"/"SELL" and the salt as an exact JSON number (new salts are 48-bit CSPRNG values); `chaingpt_pm_place_order_payload` accepts `signer` and `signatureType` for proxy and Safe wallets.
- Session status labels locally recorded grants as built, not signed; the on-chain state is authoritative.

## [1.24.0] - 2026-11-01
### Breaking: agent wallet is ERC-4337 session keys only
- Removed `chaingpt_agent_wallet_sign_and_send` (direct EVM EOA signing), the three `chaingpt_agent_wallet_solana_*` tools and the two `chaingpt_agent_wallet_tron_*` tools. A locally held key cannot be bounded against an agent that runs as the same OS user; the remaining autonomous path, `chaingpt_agent_wallet_4337_sign_and_send`, acts through the user's smart account within caps the owner grants on-chain.
- New `scripts/export-agent-key.mjs`: a human-run, terminal-only script that prints the old EVM/Tron and Solana agent keys after a typed confirmation, so leftover funds can be moved to the owner's wallet.
- 149 tools in total (142 listed by default; the 7 agent-wallet tools appear with `CHAINGPT_AGENT_WALLET_ENABLED=true`). The agent wallet stays disabled by default until the Base Sepolia session-cap acceptance test passes.

Migration: if an old agent address holds funds, run `node scripts/export-agent-key.mjs` yourself and import the key into your own wallet. Existing policy files keep working; their Solana/Tron sections are ignored.

## [1.23.2] - 2026-11-01
### Security and correctness
- Mainnet `chaingpt_deploy_build_tx` refuses bytecode that was not compiled by `chaingpt_deploy_compile` from source audited by `chaingpt_audit_contract` in the same server session, unless `acknowledgeUnaudited: true`; its output states the audit status.
- ERC-4337 session grants refuse `validUntil` more than 365 days ahead (catches millisecond timestamps); the default salt is derived from the grant so different grants to one session key get different permission ids.
- `x402_fetch` and ERC-8004 agent-card fetches now check the host's addresses at connect time and connect only to an address that passed. A DNS server that answers with a public address for the check and a private one for the connection is refused. TLS certificate and Host checks still use the URL's hostname; redirects are still never followed.
- The read-only dashboard ends existing sessions when its token rotates, and logout checks Origin.
- Docs, skills and the defi-trader agent describe the agent wallet as off by default (142 tools listed by default), limit "custody-free" to the unsigned builders, and point security reports to the bug bounty page's channels.

Compatibility: mainnet deploys of bytecode compiled outside this plugin need `acknowledgeUnaudited: true`.

## [1.23.1] - 2026-11-01
### Security and correctness (tool inputs)
- Every tool call is validated against its inputSchema before it runs (the MCP server previously ignored schemas): a Polymarket `side: "buy"` no longer builds a SELL order, and Hyperliquid `isBuy: "false"` is rejected instead of read as true.
- `slippageBps` is an integer 0–5000 (50%) on all DEX/aggregator builders; Aave and EigenLayer builders check caller-supplied `decimals` against the token's `decimals()`.
- Across bridge quotes must return the published SpokePool for the origin chain; CoW orders must match the requested tokens and amount and never take the quote's receiver or appData.
- x402: building a payment for a server-set price requires `maxAtomicAmount` (your budget); authorizations are valid for at most one hour; `x402_fetch` never follows redirects and refuses private/loopback hosts.
- ERC-8004 agent cards are fetched only from public hosts without redirects; HTTP error messages redact key-like URL path segments.
- `aa_session_build_grant` no longer defaults to the agent wallet key while the wallet is disabled; Base Sepolia reads no longer fall back to the mainnet RPC.

Compatibility: calls with wrongly typed arguments now fail with a message naming the field. x402 payments for a 402 challenge need `maxAtomicAmount`. Bridging from Blast or Scroll is refused until a verified SpokePool is pinned.

## [1.23.0] - 2026-10-31
### Security and compatibility
- The agent wallet is disabled by default: `chaingpt_agent_wallet_*` tools are hidden and refused unless `CHAINGPT_AGENT_WALLET_ENABLED=true` is set in the real launch environment (a working-directory `.env` cannot enable it). Boot smoke asserts this.
- First-run signing is disabled. Strict policy validation rejects malformed booleans and limits.
- Cross-process signing locks and durable budget reservations precede signatures. Uncertain operations remain reserved and cannot be signed twice under the same operationId.
- Solana verifies RPC cluster genesis identity against administrator pins, preventing custom-URL cluster confusion.
- EVM fallback reuses frozen signed bytes. Solana missing simulation state fails closed; confirmation timeouts preserve broadcast reservations.
- Restricted signing permits canonical transfers and bounded ERC-20 approvals with explicit asset/recipient limits. Opaque protocol transactions require external signing.
- Native budgets include fee reserves; Tron prices bandwidth and activation from current chain parameters.
- Every signer requires operationId. Scheduled due_steps supports claim=true and immutable execution records.
- Confirmation hook covers Tron, signed submissions and x402 settlement; malformed input denies.
- x402 signature assembly preserves and verifies the original authorization; facilitator JSON is encoded once.
- Clarified host-isolation assumptions, workflow-only audit checks, ERC-4337 beta status and privacy disclosures.
- Fixed Bash pipefail/SIGPIPE frontmatter checks; added guard and catalog checks.
- `chaingpt_agent_wallet_serve_ui` no longer returns the admin token in its tool result (model context). The human operator reads it from the 0600 token file; the dashboard refuses to start if that file cannot be written, and the write never follows a symlink.
- A working-directory `.env` supplies API credentials only. Keystore/policy/ledger/plan paths, `CHAINGPT_AGENT_WALLET_PASSPHRASE`, `CHAINGPT_DISABLE_KEYCHAIN` and RPC URLs are read from the real launch environment only; ignored keys are reported on stderr.
- Dashboard Form editor saves merge only the form's own fields into the saved policy; daily caps and the asset/Solana/Tron/ERC-4337 sections are no longer dropped. A form save from a page whose policy has since changed is refused.
- Scheduled plan step operationIds derive from the plan name and step content, so deleting and re-saving a finished plan cannot make the signer execute its steps again.
- The mainnet guard asks for every `chaingpt_agent_wallet_*sign_and_send` tool, including future chains; Tron prompts show the TRX/TRC-20 amount, token and recipient.

Compatibility: RPC URLs and file-path overrides in a project `.env` are now ignored; set them in the MCP server launch environment. Existing policies must be reviewed for supported calls and assetLimits. Read docs/wallet-safety.md before enabling the updated signer. No live-chain acceptance test has been run; the agent wallet stays disabled by default.

## [1.22.2] - 2026-06-29
### Fixed — duplicate hooks-file load error
The plugin loaded with `Failed to load hooks … Duplicate hooks file detected:
./hooks/hooks.json`. Claude Code auto-loads the standard `hooks/hooks.json`, so
`plugin.json` must not also reference it — `manifest.hooks` is only for
*additional* hook files. Removed the redundant `"hooks": "./hooks/hooks.json"`
key from `.claude-plugin/plugin.json`; the `mainnet-guard` PreToolUse hook still
loads automatically. No functional change to the hook.

## [1.22.1] - 2026-06-28
### Fixed — plugin install no longer fails to start the MCP server (`-32000`)
A fresh `claude plugin install` could not start the MCP server, surfacing as
`Failed to reconnect to plugin:chaingpt:chaingpt: -32000`. Root cause: the
plugin shipped TypeScript source only — `dist/` and `node_modules/` are
`.gitignore`d, and **Claude Code runs no build/install step on plugin install**
(it copies files as-is). So `.mcp.json`'s `node …/dist/index.js` had nothing to
run.

- **Ship `dist/` prebuilt.** `mcp-server/dist/` is now committed (un-ignored);
  a `build-check` CI job fails if it ever drifts from `src/`.
- **Zero-dep launcher** (`mcp-server/launch.mjs`) is the new MCP entrypoint. On
  first launch (and after an update wipes the cache) it runs `npm install
  --omit=dev` once — sending all output to stderr so stdout stays a clean
  JSON-RPC channel — then imports the prebuilt server. Subsequent launches skip
  straight to boot. Deps can't be bundled into one file (solc loads its compiler
  blob via runtime require), hence the one-time install.

No tool or API behavior changed; 154 tools as in 1.22.0.

## [1.22.0] - 2026-06-15
### Added — Tron (TVM): full non-EVM chain support at parity with EVM + Solana
Tron joins as a first-class non-EVM chain (`chainId: null`), the same way Solana did. The agent's Tron account is controlled by the SAME secp256k1 key as the EVM keystore — only the address encoding differs (`0x41` + Base58Check) — so there is NO separate keystore. Custody-free by default (every builder returns an UNSIGNED tx for TronLink / external signing, mainnet-ack-gated); the agent-wallet path signs autonomously behind a new deterministic `tron` policy chokepoint. Signing is build-via-node then verify-`txID == SHA256(raw_data_hex)`-and-sign-locally: no protobuf hand-rolling, ZERO new dependencies (sha256 / secp256k1 / ABI from viem, base58 hand-rolled + golden-vector tested).

- **14 new MCP tools (140 → 154):**
  - Reads: `chaingpt_tron_validate_address`, `_balances`, `_token_balance`, `_account_resources`, `_tx_info`
  - Research / risk: `_research_token` (DexScreener `tron`), `_risk_token` (GoPlus `tron`)
  - Builders (custody-free, mainnet-ack-gated): `_build_transfer_tx` (TRX), `_build_trc20_transfer_tx`
  - DeFi: `_dex_sunswap_quote` (V2 `getAmountsOut`), `_lend_justlend_account` (read), `_lend_justlend_build_tx` (approve/supply/withdraw/borrow/repay)
  - Agent wallet: `chaingpt_agent_wallet_tron_address`, `chaingpt_agent_wallet_tron_sign_and_send` (intents: `trx_transfer` / `trc20_transfer` / `contract_call`)
- **`tron` policy sub-policy** — fail-closed, type-strict (refused for every policy file that predates Tron; `unrestricted` does not bypass the enable gate). Destination allowlist + per-tx SUN cap + rolling-24h SUN spend / tx-count caps + `fee_limit` (energy) cap + memo. The balanced default enables Tron with USDT / SunSwap / JustLend allowlisted at 100 TRX/tx.
- **Velocity ledger** gains a `tron` class — SUN is isolated from EVM wei and Solana lamports (the three never sum).
- **`chains.ts`** gains a verified `tron` entry (DexScreener / GoPlus / CoinGecko `tron` slugs, Tronscan explorer) + `trx` / `trc20` aliases.
- Verified mainnet registry (USDT / USDC / WTRX / JST / SUN / USDD / TUSD / stUSDT + SunSwap + JustLend) with a poisoned-address blocklist (USDDOLD, old SUN, a dead contract).
- **Safety:** `sign_and_send` builds from a structured intent (never LLM bytes), cross-checks the node's decoded `raw_data` against the intent (owner / destination / value), verifies `txID == SHA256(raw_data_hex)` before signing, revert-prechecks contract calls (never broadcasts a sim-failure), and refuses autonomous signing against a non-TronGrid host. OpenOcean / Moralis don't support Tron, so DEX routing uses SunSwap directly.

### Tests
- Suite 428 → 491 (+63): tron-address golden vectors + base58 codec, token/DeFi registry integrity + poisoned-address safety, the `checkTronPolicy` fail-closed matrix, signing (txID verify, recid mapping proven via signature recovery, raw_data decode), tool offline behavior + mainnet-ack gate + zero-network refusal assertions, and SUN-isolation in the velocity ledger.

## [1.21.0] - 2026-06-11
### Added — ERC-4337 session keys: caps designed to be enforced on-chain (beta)
The trust-story endgame. The user's ERC-7579 smart account grants the agent's existing EOA a scoped on-chain session via the audited Smart Sessions module (ChainLight/Ackee/Cantina-reviewed, vendor-neutral across Nexus/Kernel/Safe7579): cumulative per-token spend caps, mandatory expiry, optional usage caps — validated by the EntryPoint on every operation. The intent: even a fully compromised host (policy file rewritten, `unrestricted: true`) should not be able to exceed what the chain granted. **This on-chain layer is BETA: the module addresses are verified deployed on Base Sepolia, and the full grant → over-cap-refusal loop will be published before we claim it unconditionally. Until then, rely on the local policy gate (tested) as your primary fence.** Zero new dependencies: deterministic module addresses + viem encoders only.

- **5 new MCP tools (135 → 140):**
  - `chaingpt_aa_session_build_grant` / `_build_revoke` — UNSIGNED grant/revoke payloads; the account OWNER signs externally (never the agent key); unbounded grants are refused by construction. Revoke = chain-level kill.
  - `chaingpt_aa_session_status` — authoritative on-chain state: account kind, module installed, permission enabled, granted caps.
  - `chaingpt_aa_submit_userop` — eth_sendUserOperation, custody-free (refuses empty signatures); completes the owner-signs loop.
  - `chaingpt_agent_wallet_4337_sign_and_send` — the agent acts through the smart account: local gates first (`erc4337` who/where sub-policy + the standard per-tx/velocity checks on the inner call), then the agent signs with its keystore EOA in the Smart Sessions USE envelope, and the CHAIN enforces the granted caps at validation. Bundler-side cap rejections render as the chain-side refusal they are — never retried around.
- **`erc4337` policy sub-policy** — fail-closed, type-strict, OFF even in the balanced default (this surface acts on a third-party account): smart-account allowlist + https-only bundler-host allowlist.
- v1 account support: Biconomy Nexus 1.x (Kernel v3 / Safe7579 follow — the module layer is already shared). PreToolUse guard asks on both new signing/submitting tools.

### Verification status (be precise on what's proven)
- **Proven + tested:** the local policy gate — per-tx caps, rolling-24h velocity caps, allowlists, kill switch, custody-free unsigned-tx flow — across 428 vitest cases incl. adversarial refusals.
- **Beta / pending live proof:** the ON-CHAIN session-cap layer. Smart Sessions module addresses verified deployed on Base Sepolia via eth_getCode; the encoders/readers are unit-tested; the end-to-end grant → over-cap-refusal loop (TESTING.md recipe) is not yet published. We will not market "the chain refuses it even on a hacked host" as a settled fact until that loop is recorded.

### Tests
- Suite 399 → 428 (+19 lib/gate from PR A, +10 tool surface/custody-invariant/offline-refusal incl. zero-network assertions on every pre-RPC gate).

## [1.20.0] - 2026-06-10
### Added — x402 in one tool + the pay-per-call spec
- **`chaingpt_x402_fetch` (134 → 135)** — the whole agent-pays loop, custody-free: fetch an x402-protected URL; 2xx returns the body; 402 decodes the PaymentRequirements and (given `from`) emits the UNSIGNED EIP-3009 typed data; after external signing, re-call with `xPaymentHeader` to complete the paid request. Prefers exact-scheme challenges on known networks, handles malformed 402 bodies gracefully, https-only.
- **Pay-per-call spec for api.chaingpt.org** (`.plans/x402-pay-per-call-spec.md`): 402 challenge shape, credit-mirroring pricing map, verify-then-settle-async with a replay cache, failure semantics, phased rollout. The goal: agents pay $0.01 USDC per call with zero signup — the first major AI API agents can pay autonomously. Agent-wallet AUTO-pay deliberately deferred to a policy extension (USDC caps are a new dimension; same fail-closed discipline required).
- skills/x402 teaches the one-tool fast path.

### Tests
- Suite 393 → 399 (fetch orchestrator: 2xx, https-only, challenge decode, typed-data build, paid retry header, malformed 402).

## [1.19.0] - 2026-06-10
### Added — Solana signing parity: the policy fence crosses chains
The agent wallet's bounded autonomy, extended to Solana. Any unsigned `VersionedTransaction` from the existing builders (Jupiter swaps, Marginfi/Kamino deposits/withdrawals, SOL transfers) can now execute autonomously inside hard caps.

- **3 new MCP tools (131 → 134):** `chaingpt_agent_wallet_solana_init` (Ed25519 keystore — same AES-256-GCM/scrypt cipher core and same admin passphrase as the EVM keystore, separate file), `_address`, and `_sign_and_send` (structural checks → simulate → policy gate → sign → journal).
- **`solana` policy sub-object** — `enabled` (FAIL-CLOSED: every policy file that predates Solana support refuses until the admin opts in; `unrestricted` does NOT bypass it), `allowedPrograms`/`blockedPrograms` (base58, top-level instruction programs — fences which protocols the agent may enter; inner CPIs are invisible by design and documented as such), `maxTxLamports` + `maxDailySpendLamports` + `maxDailyTxCount` + `requireMemo`.
- **Simulation-priced spend caps:** every send is simulated first; the fee-payer lamport delta is the spend measure for both the per-tx cap and the rolling-24h velocity cap, and a tx that cannot be simulated (or simulates to failure) is refused — fail closed, never broadcast blind.
- **Structural refusals:** multi-signer transactions and foreign fee payers are rejected outright (closes the co-signing/sponsoring injection hole); blockhash is refreshed at sign time (kills the stale-blockhash flake class; safe — agent is sole signer).
- **Ledger chain classes:** `spendStats(hours, 'evm'|'solana')` — wei and lamports can never sum together; EVM chokepoints pass `'evm'` explicitly (bit-identical behavior on existing ledgers, proven by test).
- **Surfacing:** wallet status shows the Solana address, enabled state, caps and the 24h SOL window; the dashboard activity feed renders Solana entries in SOL with solscan links. The PreToolUse mainnet guard asks before every autonomous Solana send. All 4 relevant policy templates ship `solana` blocks (balanced default: System/Token/ATA/ComputeBudget/Jupiter/Marginfi/Kamino, 0.1 SOL/tx, 0.3 SOL + 20 tx per day).

### Tests
- Suite 365 → 391: Solana keystore (roundtrip, tamper, wrong-pass), checkSolanaPolicy matrix (fail-closed opt-in, allowlist semantics, sim-unavailable refusal, velocity trio, unrestricted-vs-enabled), offline handler suite asserting refusals happen with ZERO network calls, ledger chain-class invariants, template validation.

## [1.18.0] - 2026-06-10
### Added — Usage insights (local-first) + self-healing CI
- **Tool-usage counters, local-only by construction** (`lib/usage.ts`): every tool call increments a per-tool count in `~/.chaingpt-mcp/usage.json` (debounced flush, never blocks a call). Stored: tool names, counts, last-used timestamps — never arguments, addresses, amounts, or results. No remote endpoint exists in the code. `CHAINGPT_USAGE=off` disables entirely.
- **Dashboard → Health: "Tool usage (top 15)"** — which tools actually earn their context cost, with the privacy note inline.
- **`chaingpt_agent_wallet_status` shows the 24h velocity window** — `0.12/0.3 native spent · 4/20 txs` against the daily caps, so "how much room is left today" never requires reading the ledger by hand. Ledger-unreadable surfaces as the fail-closed warning it is.
- **Self-healing CI** (`.github/workflows/self-heal.yml`, PR #72): a failed daily smoke dispatches Claude to reproduce, probe the live upstream, patch the parser, run the full gate, and open an evidence-backed PR (PR-only authority; skips until `ANTHROPIC_API_KEY` secret is provisioned).

### Tests
- New usage suite (counting, debounced flush, privacy-shape assertion on the file, off-switch). Suite 361 → 365.

## [1.17.0] - 2026-06-10
### Added — Scheduled Autonomy: strategies that run while the user sleeps
The missing connective tissue between the strategy planners, the agent wallet, and Claude Code's scheduled agents. Three independent safety layers: the saved plan + execution journal (what/when, idempotent), the policy gate (per-tx + rolling-24h velocity caps), and the schedule itself (which holds zero spending authority).

- **2 new MCP tools (129 → 131):**
  - `chaingpt_strategy_due_steps` — which steps of a saved plan are due now (overdue + configurable lookahead) and not yet executed. The heart of crash-safe scheduled execution: re-runs never double-execute.
  - `chaingpt_strategy_mark_step` — record execution (or a deliberate skip) in the plan's journal with tx hash. Idempotent: double-recording is refused (a refusal means something double-fired); `overwrite: true` only corrects wrong entries.
- **Plan journal** — `executions` map persisted alongside (not inside) the payload, so the original plan stays pristine. Local files only, nothing uploaded.
- **`chaingpt_strategy_dca_plan` now emits a machine-readable payload** (`{ kind, network, outToken, steps: [{id, atUnix, action, usd}] }`) ready for `save_plan` → scheduled execution.
- **New `scheduled-autonomy` skill** (22 → 23) — the full loop: plan → save → `/schedule` cron → each tick: due steps → fresh quote pre-flight → policy-gated sign → mark. Hard rules (mark immediately, never before send, refusals are final), failure table, agent-wallet vs user-signs modes.
- **New reference walkthrough** (`reference/scheduled-autonomy.md`, 19 → 20) — zero to a running daily DCA in 10 minutes, including the dry-run journal test, the `dca-base` policy pairing, catch-up cadence design, and recipes beyond DCA (Aave health sentinel, funding monitor, grid rebalance, weekly risk re-check).

### Tests
- Plans suite 6 → 11 (due/lookahead windowing, journal lifecycle, idempotency refusal, unknown-step rejection, skip + completion reporting, non-schedulable-plan guidance). Suite total 356 → 361.

## [1.16.0] - 2026-06-10
### Added — Trustworthy Autonomy: velocity caps, shipped subagents, mainnet-guard hook
- **Cumulative-spend velocity caps** — the policy gate's missing dimension. Two new policy fields, `maxDailySpendWei` + `maxDailyTxCount` (rolling 24h window over the activity ledger, computed fresh at sign time via `spendStats()`), enforced inside `checkPolicy` as a single chokepoint. Fail-closed: caps set + ledger unreadable (or stats not provided) → refuse. All 8 dashboard templates and the balanced first-run default now ship with proportional velocity caps. Per-tx caps alone allowed an unbounded series of individually-compliant transactions; this closes the drain vector.
- **Shipped subagents** (`agents/`) — three opinionated agents over the existing 129 tools: `web3-researcher` (read-only analyst, cannot touch tx tools), `contract-auditor` (generate → audit → fix → deploy discipline, never sets `acknowledgeMainnet` itself), `defi-trader` (mandatory pre-flight risk/quote/health checks, per-action human confirmation).
- **PreToolUse mainnet guard** (`hooks/mainnet-guard.js`) — a deterministic confirmation layer OUTSIDE the model: forces Claude Code's permission prompt when the agent wallet is about to sign-and-send, or when any tool is called with `acknowledgeMainnet: true`. `CHAINGPT_GUARD=off` to disable, `=strict` to also cover EIP-712 order builders.

### Fixed — upstream API drift (Morpho, Pendle) + Drift degradation
- **Morpho GraphQL** (down for weeks): `Market.uniqueKey` → `marketId`; vault curators moved to `state.curators`. Markets query now filters `listed: true` so oracle-manipulated junk markets can't top the TVL sort.
- **Pendle markets list**: the list endpoint moved liquidity/APYs under `details` — was rendering every field as `n/a`. New-shape-first parsing with old-shape fallback.
- **Drift**: dlob.drift.trade is 503 ("no healthy upstream") and data.api.drift.trade is 403 — public data plane gated. All Drift reads now try every known host (+ `DRIFT_DLOB_URL` self-host override) and fail with a clear DEGRADED explanation instead of a bare upstream error.

### Fixed — security & correctness (from the 2026-06-09 audit)
- `maxTxGas` was silently skipped when the caller omitted `gasLimit` — the cap is now fail-closed (explicit gasLimit required when a cap is set).
- Polymarket order salt: `Math.random()` → `crypto.randomBytes` (CSPRNG); tiny SELL orders that floor to 0 USDC (`takerAmount=0`) are now rejected.
- `chaingpt_dex_approve_tx` gained the `acknowledgeMainnet` gate — it was the only tx-building tool without one, and approvals delegate spend authority.
- Admin-token comparison: double-HMAC constant-time compare (no length early-exit) on both localhost servers; both servers also gained a Host-header allowlist (DNS-rebinding defense, HTTP 421).
- Jupiter quotes no longer guess output decimals (was hardcoded 6 → ~1000x display errors on 9-dec tokens); pass `decimalsOut` for human-readable amounts.
- Hyperliquid nonces are monotonic per process (same-millisecond actions no longer collide).
- Across bridge math used `relayFeeTotal` AND a separately-computed LP fee — but v3's `relayFeeTotal` already includes the LP fee (double-count). Output now prefers the API's authoritative `outputAmount`.
- Marginfi/Kamino routing: exact-match → prefix+suffix routing so future `*_tx` tools can't silently fall through to the wrong handler.

### Changed — reliability CI + product polish
- Smoke harness: `expectData` data-quality assertions (catches "call succeeds but every field is n/a" drift) + `degradedOk` WARN tier for known-gated upstreams (Drift) — visible without failing the run.
- `smoke.yml`: ONE rolling failure issue (comment per failing day, auto-close on first green run) instead of a new issue every day. Issues #49–#68 taught us that an alert nobody can keep up with is the same as no alert.
- Missing/invalid `CHAINGPT_API_KEY` now returns a 30-second setup recipe per call instead of a raw upstream error.
- `chaingpt_research_trending` enriches paid boosts with live price/24h/liquidity/volume per token (DexScreener batch endpoint) and labels them as promoted listings.
- `chaingpt_dex_quote` derives min-out from expected output × slippage when the router omits `minOutAmount`; gas tool renders block utilization as one averaged percentage.
- README: 22 sub-skills (was claiming 16) + complete project tree.

### Tests
- Suite grew to **356 vitest** (+ new `agent_activity` ledger suite, velocity-cap + approve-gate + fail-closed coverage). All green.

## [1.15.0] - 2026-05-20
### Added — Agent-economy layer: x402 payments, Base ecosystem, ERC-8004 trustless agents
13 new custody-free MCP tools (116 → 129) across four areas (PR #45):

- **x402 agentic payments** (Coinbase HTTP 402) — `chaingpt_x402_decode`, `_build_payment` (UNSIGNED EIP-3009 `transferWithAuthorization` typed data + `X-PAYMENT` header assembly), `_facilitator` (supported/verify/settle), `_create_requirements` (monetize an endpoint). Settles in USDC on Base; the facilitator can only broadcast the signed authorization, never alter amount/recipient.
- **Base — Basenames** (`name.base.eth`) — `chaingpt_base_resolve_name` (forward + reverse, **verified live on Base mainnet**), `_name_availability`, `_register_name_tx` (unsigned, mainnet-gated).
- **Base App / Farcaster Mini Apps** — `chaingpt_miniapp_manifest`, `_embed` (`fc:miniapp` + legacy `fc:frame`), `_validate`. Offline scaffolding.
- **ERC-8004 Trustless Agents** — `chaingpt_erc8004_resolve_agent` (Identity Registry ERC-721 → owner + AgentCard, **verified live on Base**), `_registries` (the `0x8004…` singletons, verified on 5 chains), `_agentcard` (`registration-v1` generator incl. `x402Support`). Write path deferred while the draft EIP's write ABIs stabilize.
- New `lib/x402.ts` (EIP-712 builder) + `lib/basenames.ts`. EVM reads use a viem `fallback()` transport + `BASE_RPC_URL` override. 3 new skills (`x402`, `base`, `trustless-agents`).

### Added — Solana lending signed actions (Marginfi + Kamino)
- **Marginfi v2** deposit/withdraw (PR #41) and **Kamino** deposit/withdraw (PR #44) — custody-free unsigned `VersionedTransaction`s built by each protocol's own SDK (lazy-loaded), **mainnet-verified via `simulateTransaction`**. Every build self-simulates and surfaces whether a non-null result is an encoding problem (don't sign) or a benign state error.
- Shared `lib/solana-sim.ts` simulation classifier (keyed on whether the program logged `Instruction: <name>`), used by both (PR #46). Requires a real `SOLANA_RPC_URL` (the SDK fetches are heavy).

### Fixed — Dashboard responsiveness (PR #42)
- The agent-wallet dashboard rendered balances by awaiting each chain/token sequentially against an 8s-per-endpoint RPC fallback, blocking every page load / POST re-render. Now **parallel + a 3.5s per-call timeout + a short balance cache** (success 30s / error 15s). Fixed a flaky test (20s timeout → ~3.6s).
- Corrected stale counts across README + `marketplace.json`; added a prominent `SOLANA_RPC_URL` note.

### Tests
- Suite grew to **347 vitest** + 26 mock + validate (173 checks). All green.

## [1.14.0] - 2026-05-19
### Added — OS-keychain auto-managed passphrase (zero-setup agent wallet)
The agent-wallet keystore passphrase no longer *requires* a manually-set env var. New resolution order:

1. **`CHAINGPT_AGENT_WALLET_PASSPHRASE` env var** — explicit override (CI / headless / power users). Highest priority, unchanged behavior.
2. **OS keychain** — auto-managed. On macOS (Keychain via `security`) or Linux (libsecret via `secret-tool`), `chaingpt_agent_wallet_init` generates a strong 256-bit passphrase and stores it in the keychain. The user never types or remembers it; the MCP server reads it back on each load.

- **`mcp-server/src/lib/agent-secret.ts`** (new) — `resolvePassphrase()`, `provisionKeychainPassphrase()`, `detectKeychainBackend()`, `describeSecretSource()`. Shells out to the OS keychain CLI (no native `keytar` dep → no node-gyp build that breaks on user machines). `CHAINGPT_DISABLE_KEYCHAIN=1` forces env-only resolution (used by tests).
- **`agent-keystore.ts`** — `initKeystore()` auto-provisions a keychain passphrase when no env var is set and a backend is available; returns the `passphraseSource`. Falls back to a clear error (never silently opens) on a host with neither.
- **`chaingpt_agent_wallet_init`** output + `chaingpt_agent_wallet_status` now report which source the passphrase came from, with macOS export instructions for backup.
- **Security:** the secret stays out of plaintext-on-disk AND out of the LLM context. The documented tradeoff: the keychain is unlocked while you're logged in, so a local attacker on an unlocked session could read it — a far higher bar than a plaintext file, appropriate for a low-value bounded hot wallet. Power users wanting zero local exposure use the env var. Why not write a `.passphrase` file: that's taping the key to the lock (anyone who can read the keystore can read the passphrase beside it).
- 5 new tests (323 total). `CHAINGPT_DISABLE_KEYCHAIN=1` in the test setup guarantees tests never touch the real keychain. Coverage: env wins, disabled-keychain → backend null, no-env + disabled → source `none`, init reports `env` source, init with neither fails closed.

## [1.13.0] - 2026-05-19
### Changed — Balanced DeFi is the new default policy (killSwitch OFF)
The first-run agent-wallet policy was fail-closed (`killSwitch: true`, refuse everything). It's now a **Balanced DeFi** policy with the kill switch OFF: the agent may interact with major DEX aggregators (OpenOcean + 1inch) + Aave V3 + Lido across Ethereum / Base / Arbitrum / Optimism / Polygon, capped at **0.1 native per tx**, memo required, scam-address blocklist.

- A freshly-created wallet holds zero funds, so a usable balanced default is safe and far better UX than a wall that refuses everything. The conservative 0.1-native per-tx cap keeps blast radius low even if the user funds it and never tightens.
- **Security preserved:** a *corrupt or tampered* policy file still falls back to a separate `FAIL_CLOSED_POLICY` (killSwitch on) — only the clean first-run default changed. `agent-policy.ts` now has two distinct constants: `DEFAULT_POLICY` (balanced, first-run) and `FAIL_CLOSED_POLICY` (the missing-field / unparseable fallback).

### Added — "Balanced DeFi (recommended)" policy preset
New ⚖️ template, listed first in the dashboard. Matches the new default exactly so applying it re-establishes the recommended baseline.

### Removed — two niche presets
- 🧪 **Read-only explore** — confusing (killSwitch off + empty allowlist still refuses everything; functionally identical to Locked down for writes).
- 🪙 **ERC-20 only** — niche; the value cap already covers "no native transfers" use cases.

Preset lineup is now 8, ordered most-common-first: **Balanced DeFi · Locked down · DCA bot · Yield farmer · Cross-chain rebalancer · Power user · Unrestricted · Show all knobs.**

### Fixed — applying a policy template no longer reloads the page
The dashboard's template cards were `<form method="POST">` submissions that triggered a full page navigation, dumping the admin back on the first tab. They're now `fetch()`-based: clicking a template applies it server-side and the policy form repopulates **in place** — the admin stays on the Policy tab with no reload. The `/api/policy/template` endpoint returns JSON when called with `x-requested-with: fetch`, and falls back to the full re-render for the no-JS path (progressive enhancement). The kill-switch banner + raw-JSON editor update in place too.

### Version
Bumped 1.12.0 → 1.13.0 (cache-invalidation + the default-policy change is user-visible).

## [1.12.0] - 2026-05-19
### Fixed — dashboard SKILL.md doc + version bump to force clean cache refresh
- **`skills/dashboard/SKILL.md`** — the description + panel table still said "five read-only panels (Overview, Skills, Activity, Health, About)" after the Wallet tab shipped in 1.11.0. Updated to "six panels" and added the Wallet row documenting what it shows (agent EOA address, policy summary, tracked-token/custom-chain counts, signed-tx count, CTA to the full Wallet Admin UI).
- **Version bump 1.11.0 → 1.12.0** with no functional code change. Claude Code caches installed plugins by version string under `~/.claude/plugins/cache/<marketplace>/<plugin>/<version>/`. Two different builds both tagged `1.11.0` (the pre-Wallet-tab build and the post-Wallet-tab build) did not invalidate the cache on `/plugin marketplace update` + `/reload-plugins`, so users kept seeing the stale 5-tab dashboard. Bumping the version guarantees a fresh cache directory on the next install/update.

**If you installed 1.11.0 and see only 5 dashboard tabs:** run `/plugin marketplace update chaingpt-claude-skill` then `/reload-plugins`. The version bump to 1.12.0 forces Claude Code to re-copy the plugin into a new cache dir. If it still shows 5 tabs, `rm -rf ~/.claude/plugins/cache/chaingpt-claude-skill` and `/reload-plugins`.

## [1.11.0] - 2026-05-19
### Added — Marketplace dashboard (1 new tool, 1 new skill, 1 new slash command)
A localhost web UI that gives a glance-at-it view of the marketplace. Read-only by design — no signing flows are proxied through the browser.

- **`mcp-server/src/tools/dashboard.ts`** — new MCP tool `chaingpt_dashboard_serve`:
  - Boots a self-contained HTTP server on `127.0.0.1` (default port 8788; coexists with `chaingpt_agent_wallet_serve_ui` on 8787).
  - Independent admin token at `~/.chaingpt-mcp/dashboard/.admin-token` (0600, 192-bit, rotated every invocation). Independent session cookie `cg_dash_sid` (HttpOnly, SameSite=Strict, 1 h sliding TTL, in-memory only).
  - Same-origin CSRF defense: every state-changing request validated against `Origin`/`Referer`.
  - Six JSON panel endpoints under `/dashboard/api/*` (overview, **wallet**, skills, activity, health, about).
- **`skills/dashboard/SKILL.md`** — natural-language trigger ("dashboard", "marketplace dashboard", "control panel", "env check", etc.).
- **`.claude-plugin/commands/dashboard.md`** — `/chaingpt:dashboard` slash command. Optional `[port]` arg. Surfaces URL + token, offers to open the browser, never auto-opens.
- **Panels (Day 1):**
  - **Overview** — plugin / MCP / marketplace versions; skill count; agent-wallet init state.
  - **Wallet** *(new)* — agent EOA address (with copy button), policy summary (kill-switch state, allowed-chain count, allowed/blocked address counts, max-tx-value, max-gas, memo requirement, policy digest), tracked-token + custom-chain counts, signed-tx count, prominent CTA to launch the full Wallet Admin UI for editing.
  - **Skills** — one card per skill in `skills/`, rendered from each `SKILL.md` frontmatter.
  - **Activity** — recent agent-wallet signed transactions (reads `~/.chaingpt-mcp/agent-wallet/activity.jsonl`; shows empty state if you haven't signed yet).
  - **Health** — presence (never value) of `CHAINGPT_API_KEY`, agent-wallet passphrase, Etherscan/Moralis/GoPlus keys; Node runtime; key paths.
  - **About** — plugin metadata + top of `CHANGELOG.md`.

### Changed — MCP server no longer hard-exits when `CHAINGPT_API_KEY` is missing
`mcp-server/src/index.ts` previously called `process.exit(1)` on missing key. Now it emits a soft warning to stderr and continues — so users can open `/chaingpt:dashboard`, browse skills, and use the on-chain tools that don't need a ChainGPT key (DEX swaps, wallet/research/risk/on-chain reads, Hyperliquid / Polymarket / Drift reads) **before** signing up at app.chaingpt.org. ChainGPT-product tools (chat / NFT / audit / generator / news) still fail per-call with a clear message when the key isn't set.

### Security posture (unchanged)
The dashboard cannot move funds. `chaingpt_agent_wallet_sign_and_send` remains MCP-only and continues to enforce the policy gate in code, not in the prompt. The Wallet tab is **read-only inspection** — it reads `keystore.json` (public address only, never decrypts), `policy.json`, and `tracked-tokens.json` directly from disk. All wallet writes (init, policy edit, signing) stay in the dedicated wallet admin UI on port 8787 or in MCP tool calls.

### Docs — Full step-by-step Quickstart in README
`README.md` Quickstart rewritten end-to-end: install Claude Code → add marketplace → `/plugin` picker install → `/reload-plugins` → API-key setup → `/mcp` verify → `/chaingpt:dashboard` → optional Agent Wallet bootstrap. Each command explained with what it does behind the scenes. Adds a slash-command reference table and an 8-row troubleshooting matrix covering every error message users hit when installing the plugin for the first time. Tool count bumped 111 → 112 throughout.

## [1.10.0] - 2026-05-19
### Added — Tier 6.5 Solana signing foundation + native/SPL transfer (2 new tools)
Custody-free Solana transaction building lands. The plugin now constructs unsigned `VersionedTransaction`s that the user signs in Phantom / Backpack / Solflare / hardware wallet and submits via their preferred RPC.

- **`mcp-server/src/lib/solana-sign.ts`** — foundation:
  - Public RPC fallback (`api.mainnet-beta.solana.com` → `solana-rpc.publicnode.com` for mainnet; devnet + testnet endpoints for the other networks). Override via `SOLANA_RPC_URL`.
  - `makeConnection(network)` with per-(network,endpoint) cache.
  - `parseAddress(addr, label)` — friendly base58 validation that surfaces the field name in the error.
  - `buildVersionedTransaction({ payer, instructions, connection })` — fetches a fresh blockhash, compiles a v0 message, returns an unsigned tx plus the blockhash + lastValidBlockHeight.
  - `serializeUnsigned` / `deserializeUnsigned` — base64 ser/de of `VersionedTransaction`.
  - SPL instruction builders: `buildSolTransferInstruction`, `buildSplTransferCheckedInstruction` (discriminator 12, always emits mint + decimals so the runtime catches mint-mismatch), `buildCreateAtaIdempotentInstruction` (discriminator 1, safe to always include before a first-time-recipient SPL transfer).
  - `deriveAssociatedTokenAccount(owner, mint, tokenProgramId?)` — canonical ATA PDA for both classic Token and Token-2022.
  - `fetchMintInfo(conn, mint)` — decodes mint decimals + auto-detects Token vs Token-2022 from the account owner.
- **`mcp-server/src/tools/solana.ts`** — tool surface:
  - `chaingpt_solana_build_transfer_tx` — native SOL or SPL token transfer. Decimals auto-fetched from the mint. ATAs auto-derived. Idempotent create-ATA prepended so first-time-recipient transfers work without an extra setup step. `acknowledgeMainnet:true` required on `network=mainnet`.
  - `chaingpt_solana_decode_tx` — decode an unsigned base64 versioned transaction (payer, blockhash, instruction list with program-id annotations for System / SPL Token / Token-2022 / Associated Token / Compute Budget).
- **`mcp-server/src/__tests__/solana.test.ts`** — 29 new vitest cases:
  - Tool surface assertions (exact names, schema validity).
  - "No tool accepts a secret-key-shaped parameter" — belt-and-suspenders custody-free guard that breaks the build if a future addition adds `privateKey` / `mnemonic` / `seedPhrase` to any schema.
  - `parseAddress` happy + error paths.
  - `decimalToBaseUnits` — whole, fractional, zero, over-precision, malformed, non-string.
  - ATA derivation determinism + Token-vs-Token-2022 divergence.
  - Instruction-builder layout assertions (discriminators, account ordering, writable/signer flags, amount + decimals byte positions).
  - `buildVersionedTransaction` round-trip — serialize, deserialize, assert structural identity.
  - Mainnet ack gate (refusal text + the explicit checklist).
  - Devnet happy path with mocked `Connection.getLatestBlockhash`.
  - Decode tool: full annotated output, error on garbage base64, error on missing arg.
  - Unknown tool name returns the friendly error path.
- **`skills/solana/SKILL.md`** — new sub-skill documenting the surface, custody model, mainnet gate, typical flow, why `TransferChecked` over `Transfer`, RPC override knob, and what is deliberately *not* yet implemented (Drift / Marginfi / Kamino signed actions — they reuse this foundation in follow-up PRs).
- **`@solana/web3.js@1.95.4`** added as a runtime dep on `mcp-server`. ~1MB transitive footprint.
- **Version bumped to 1.10.0** across `VERSION`, `.claude-plugin/plugin.json`, `mcp-server/package.json`, `mcp-server/src/index.ts` Server() literal, and the README badge.

Why this PR is foundational rather than full Drift/Marginfi/Kamino signing: each of those protocols needs careful per-instruction encoding (Anchor IDLs, oracle pubkeys, PDA derivation, market accounts). Doing all three at once in one autonomous PR is too much surface to land safely. The transfer tool exercises the entire pipeline (RPC, blockhash, instruction encoding, v0 message, base64 ser/de) end-to-end, and per-protocol signed actions can be layered on top in subsequent PRs without changing the foundation.

## [Unreleased] - 2026-05-19
### Added — Tier 7 ERC-4337 v0.7 account-abstraction foundation (4 new tools)
Custody-free shared primitives for every v0.7 smart-contract wallet. The plugin never sees an owner key or session key; it computes the userOpHash the signer signs and proxies read-only bundler-RPC calls. Provider-specific session-key issuance (Safe / Kernel / Biconomy / Alchemy SW) is queued as follow-up PRs that layer on this foundation.

- **`mcp-server/src/lib/erc4337.ts`** — primitives built on viem v2.49's audited `viem/account-abstraction` module:
  - `normalizeUserOp` — accepts user-friendly string inputs (decimal or 0x-hex), converts to bigint with per-field error labels, validates factory+factoryData and paymaster gas-limit pairing.
  - `computeUserOpHash` — v0.7 hash = keccak256(keccak256(abi.encode(packedFields)) ++ entryPoint ++ chainId). The bytes a signer signs.
  - `packUserOp` — converts to the on-the-wire `PackedUserOperation` struct (gas limits + fees packed into bytes32).
  - `userOpToBundlerJson` — bigint-safe conversion to the bundler-RPC JSON shape (uint256 → 0x-hex).
  - `bundlerRpc` — thin POST wrapper for `eth_estimateUserOperationGas` / `eth_getUserOperationReceipt` / `eth_supportedEntryPoints` against any v0.7 bundler URL (Pimlico, Alchemy, Stackup, Particle).
  - Canonical EntryPoint addresses exported for v0.7 and v0.6.
- **`mcp-server/src/tools/aa.ts`** — 4 tools:
  - `chaingpt_aa_userop_hash` — compute the hash the signer signs (chainId + EntryPoint contribute to the hash, so cross-chain replay is impossible).
  - `chaingpt_aa_pack_userop` — emit both the EntryPoint-wire `PackedUserOperation` struct and the bundler-RPC JSON shape, with the userOpHash inline. Useful for inspection.
  - `chaingpt_aa_estimate_userop` — POSTs `eth_estimateUserOperationGas` to an admin-supplied bundler URL.
  - `chaingpt_aa_userop_receipt` — POSTs `eth_getUserOperationReceipt`; returns "Not yet bundled" on null result, full receipt JSON otherwise.
- **`mcp-server/src/__tests__/aa.test.ts`** — 30 cases including:
  - Tool surface (exact names, schema validity, descriptions ≥40 chars).
  - **Custody-free invariant test:** walks every input schema and asserts no parameter name matches `/privatekey|ownerkey|sessionkey|mnemonic|seedphrase|signer/`. Catches accidental future additions that would weaken custody.
  - `normalizeUserOp` over decimal/hex, missing fields, invalid sender, non-hex callData, JS-number-as-uint256 (refused for precision), factory+factoryData pairing, paymaster gas-limit pairing.
  - `computeUserOpHash` determinism, sensitivity to chainId, sensitivity to EntryPoint, sensitivity to any input field.
  - `packUserOp` shape — bytes32 packed fields, empty initCode / paymasterAndData when omitted.
  - `userOpToBundlerJson` hex encoding + paymaster-field gating.
  - `chaingpt_aa_estimate_userop` mocked fetch — assertions on POST URL, body envelope, params[0]=userOp, params[1]=EntryPoint, response shape.
  - Bundler-side error surfaced verbatim to the caller.
  - `chaingpt_aa_userop_receipt` mocked null → "Not yet bundled" and mocked receipt → JSON formatting.
- **`skills/aa/SKILL.md`** — new sub-skill documenting the surface, custody invariant, foundation vs per-provider distinction, typical signed-userop flow, why `eth_sendUserOperation` is deliberately not proxied (irreversible step stays in user code), bundler URL conventions, what is deliberately NOT done yet (per-provider session-key issuance, paymaster sponsorship, EIP-7702).

Why this is a "foundation" rather than a full session-key flow: each major SCW provider (Safe + Zodiac, Kernel/ZeroDev, Biconomy, Alchemy SW) has its own validator-module ABI for session keys. Picking one would lock the plugin into a single vendor. Shipping the shared primitives that every v0.7 SCW needs lets provider-specific PRs layer on top without re-engineering the foundation.

### Added — SSE streaming demo + Go/Rust SDK examples
Closes three "Next up" roadmap items in one minimal PR: SSE demo, Go example, Rust example. Each is intentionally self-contained (own README, own deps) so users can copy a single directory out and run it.

- **`examples/sse/`** — Server-Sent Events demo around `GeneralChat.createChatStream(...)`:
  - `server.js` — Express endpoint `GET /sse/chat?q=...` that pipes the chat stream to the browser as SSE. Sends named `token` / `done` / `error` events. 15s `: keep-alive` heartbeat prevents intermediate proxies from idling the connection out. Sets `x-accel-buffering: no` so nginx/CDNs don't buffer.
  - `client.html` — single-file browser EventSource client. Renders tokens as they arrive, closes the connection on `done`, displays errors inline.
  - `README.md` — run instructions + SSE wire-format primer + "why SSE over WebSockets" rationale.
- **`examples/go/`** — stdlib-only Go program calling `POST /news/getNews`:
  - `main.go` — `net/http` + `encoding/json`, single file, no SDK dep. Honors `CHAINGPT_API_BASE` so it can target the mock server.
  - `go.mod` — module declaration (`go 1.21`, zero deps).
  - `README.md` — run + override instructions, link to the gateway docs.
- **`examples/rust/`** — reqwest (blocking, rustls-tls) + serde program calling the same news endpoint:
  - `src/main.rs` — single source file with friendly error reporting and `CHAINGPT_API_BASE` override.
  - `Cargo.toml` — pinned reqwest 0.12 with rustls instead of native-tls so the binary works in Alpine/scratch containers without OpenSSL.
  - `README.md` — run + override instructions, "why blocking", "why rustls" rationale.
- **`scripts/test-all.sh`** — examples layer extended:
  - `find examples/js examples/sse` instead of just `examples/js` (catches the new SSE server).
  - When `go` is on PATH, runs `go vet ./...` under `examples/go/`.
  - When `cargo` is on PATH, runs `cargo check` under `examples/rust/`.
  - Both Go and Rust report `skip` (not `fail`) when the toolchain is absent, so the layer stays green on machines without those compilers.
- **README roadmap** — SSE streaming demo and Multi-language SDK examples (Go, Rust) checked off in the "Next up" section.

## [Unreleased] - 2026-05-19
### Added — Three new CI gates: solidity pattern compilation, MCP boot smoke, version consistency
Closes the three top "Next up" items from the roadmap.

- **`scripts/check-patterns.mjs`** — extracts every ```` ```solidity ```` block from `patterns/*.md` (47 blocks) and compiles each with the `solc` package already vendored under `mcp-server/node_modules`. Custom import callback resolves `@openzeppelin/contracts/...` and `@openzeppelin/contracts-upgradeable/...` from node_modules so OZ-imported snippets compile end-to-end. Fails CI on any compilation error; warnings allowed. Caught and fixed 3 real bitrot cases on first run:
  - `patterns/governance.md` — OZ v5 `votingDelay()` / `votingPeriod()` return `uint256`, not `uint48` (older OZ).
  - `patterns/security.md` — `event Unpaused` collided with `Pausable.Unpaused`; renamed to `ContractUnpaused`.
  - `patterns/security.md` — `@openzeppelin/contracts-upgradeable` in a NatSpec comment was lexed as an unknown doc-tag; wrapped under `@custom:install`.
- **`scripts/mcp-boot-smoke.mjs`** — spawns the built `mcp-server/dist/index.js`, completes the MCP `initialize` handshake, sends a `tools/list` JSON-RPC request over stdio, asserts the response contains ≥ `MIN_EXPECTED_TOOLS` (default 95) unique `chaingpt_*`-prefixed tools with valid `name`/`description`/`inputSchema`. Catches missing-export and double-registration regressions that vitest can't see because they only manifest at boot. Current count: 105 tools.
- **`scripts/validate.sh` version-consistency section** — asserts `VERSION` ↔ `.claude-plugin/plugin.json` ↔ `mcp-server/package.json` ↔ `mcp-server/src/index.ts` Server() literal ↔ README version badge all agree. `mock-server/package.json` is checked but a mismatch only warns (it's internal infra, not user-facing). Initial run caught `mock-server` at 1.0.0 while everything else is 1.9.0 — kept the WARN, didn't bump.
- **`scripts/test-all.sh`** — adds two layers (`patterns`, `boot`) between `examples` and `smoke`. Now eight layers total; `--fast` skips only the live smoke as before.
- **`.github/workflows/ci.yml`** — adds two parallel jobs: `patterns` (npm ci + `node scripts/check-patterns.mjs`) and `boot-smoke` (npm ci + build + `node scripts/mcp-boot-smoke.mjs`). `validate` job already covers the new version-consistency section.
- **`mcp-server/package.json`** devDeps — pins `@openzeppelin/contracts@5.0.2` and `@openzeppelin/contracts-upgradeable@5.0.2` so the patterns gate has a stable import target.
- **`TESTING.md`** + **`README.md`** — rewritten "Six-layer" wording to "Eight-layer"; tables list the new layers with pass counts.

### Added — Unified test harness (`scripts/test-all.sh` + `TESTING.md`)
- `scripts/test-all.sh` — single orchestrator that runs all six test layers (validate / typecheck / mcp-test / mock-test / examples / live smoke). Supports `--fast` to skip live smoke, `--only <layer>` for a single layer, `--skip-drift` for when `dlob.drift.trade` is in an outage. Summary report with per-layer timing and pass/fail/skip counts.
- `TESTING.md` — full testing guide. Layer-by-layer reference, what each upstream the smoke test hits, how to add tests for a new capability, failure-mode cheat-sheet, the contract that every PR must add tests in the same PR.
- README "Testing" section rewritten to point at `test-all.sh` + `TESTING.md` with a six-layer summary table.
- `CONTRIBUTING.md` Testing Requirements section rewritten — every PR adding a capability must add tests in the same PR.
- `smoke-test.ts` honors `SKIP_DRIFT_SMOKE=1` to skip Drift cases when the public DLOB endpoint is down (it 503s periodically).

### Fixed — Test infrastructure
- `mock-server/src/index.ts` no longer calls `app.listen()` at module load when `process.env.VITEST` is set. Eliminates `EADDRINUSE :3001` noise when running `npm test` while another process holds port 3001.
- `mcp-server/package.json` and `mock-server/package.json` `"build"` scripts now invoke `node ./node_modules/typescript/bin/tsc` directly, sidestepping the rogue transitive `tsc@2.0.4` shim package (pulled in by `@chaingpt/smartcontractgenerator`) that printed "This is not the tsc command you are looking for" and aborted the build.
- New `"smoke"` npm script in `mcp-server`: `npm run smoke` builds + runs the live smoke in one shot.

### Added — Agent-wallet dashboard polish + custom chains + blue-chip auto-scan + unrestricted mode
Major UX pass on the agent-wallet localhost admin dashboard. The dashboard is now a real wallet UI (MetaMask / Rabby / Trust patterns) instead of a single-column form dump.

**Dashboard rewrite (tabbed):**
- **Assets / Policy / Activity / Settings** tabs (URL-hash-routable: `#policy`, etc.)
- **Assets** tab: address card with copy button + larger QR, balance list for all 10 built-in EVM chains + every custom chain, custom token tracker (paste any ERC-20 — symbol/decimals auto-fetched via `eth_call`), 🔍 scan-blue-chips button, hide-zero toggle persisted to localStorage, 30s auto-refresh while on Assets tab.
- **Policy** tab: kill-switch banner, **9 quick template cards** (one-click apply), form-based editor with chain checkboxes / repeatable address rows / wei-gwei-ether unit dropdown / selector rows / memo toggle / notes, raw JSON editor as power-user fallback.
- **Activity** tab: every `sign_and_send` appended to `activity.jsonl`, surfaced newest-first with explorer links + memo display.
- **Settings** tab: custom-chain registration form, file paths, security checklist.

**New features:**
- **Unrestricted "YOLO" mode** (`policy.unrestricted: true`) — opt-in admin toggle that bypasses every per-tx check. Kill switch still wins (panic button stays functional). Dashboard shows pulsing orange banner + logo dot when active. New **🚨 Unrestricted** template card for one-click apply.
- **Custom EVM chains** — admin can add chains not in the built-in registry (slug, chainId, name, native symbol, RPC URL, optional fallbacks + explorer). Validated server-side: slug format, chainId/slug collision check against built-ins, https URL check. Persisted to `~/.chaingpt-mcp/agent-wallet/custom-chains.json` (0600, atomic write + `.bak`). Merged into chain lookup so the agent can sign on the new chain immediately.
- **Blue-chip token auto-scan** with spam filter — a curated allowlist of major stablecoins, wrapped natives, LSTs, and DeFi blue chips per chain (USDC/USDT/DAI/WETH/WBTC/stETH/wstETH/etc.). Click "🔍 Scan & auto-add blue chips" → server calls `balanceOf(agent)` for each entry, auto-tracks the ones with non-zero balance. Only addresses in the static allowlist are eligible — random meme drops can't pollute the wallet view.
- **Custom token tracker** — paste any ERC-20 contract + chain; symbol + decimals auto-fetched. Friendly error "No contract code at X on Y, or address does not implement ERC-20 decimals()" when the address is wrong.
- **Default policy is now rich/diverse** — first-load default demonstrates every available policy field with example values + inline comments (chain IDs, router addresses, gas presets, selectors). Still fail-closed (killSwitch=true, no allowed addresses).
- **Policy templates expanded to 9** (was 5): Locked down · Read-only explore · DCA bot (Base+OpenOcean) · Yield farmer (Aave+Lido+DEX) · Cross-chain rebalancer (Across+DEX) · Power user · ERC-20 only · **🚨 Unrestricted** · 📋 Show all knobs.

**New API endpoints (all require valid admin session + Origin check):**
- `POST /api/scan-bluechips` — auto-track blue chips with non-zero balance
- `POST /api/chains/add` / `POST /api/chains/remove` / `GET /api/chains`
- `POST /api/tokens/add` / `POST /api/tokens/remove` / `GET /api/tokens`
- `POST /api/policy/template` / `GET /api/templates`
- `GET /api/activity`

**Security fixes / hardening:**
- **`.bak` permission leak fixed** — `copyFileSync` was creating backups with 0644 (world-readable) while the source files were 0600. All three save paths (policy / tracked-tokens / custom-chains) now `chmod 0600` immediately after backup. Test asserts the perms.
- **BigInt-safe wei conversion** in form editor — pure BigInt decimal-to-wei math instead of `Math.floor(Number(x) * 1e9)` which lost precision for big values.
- **Friendlier error for non-ERC-20 token-add** — was leaking "Cannot convert 0x to a BigInt", now returns "No contract code at X on Y".

**New libs:**
- `lib/agent-policy-templates.ts` — 9-template registry
- `lib/agent-tokens.ts` — tracked-token persistence
- `lib/agent-erc20.ts` — minimal `balanceOf` / `decimals` / `symbol` / `name` via `eth_call` (no viem dep)
- `lib/agent-activity.ts` — JSONL activity log
- `lib/agent-custom-chains.ts` — custom EVM chain registry
- `lib/agent-blue-chips.ts` — curated per-chain allowlist of major tokens

**Tests:** 242 → 249 (+7 covering unrestricted mode, custom-chains validation, blue-chip registry sanity, `.bak` perm assertion).

**Threat model preserved:** still no MCP tool can write the policy file, tracked-tokens file, or custom-chains file. The LLM has no HTTP-issuing tool that could reach the localhost dashboard's POST endpoints. The dashboard binds to `127.0.0.1` only.

## [1.9.0] - 2026-05-19
### Added — Tier 5 agent wallet with admin-controlled policy gate (7 new tools)
The agent has its own EOA. The admin sets policies the agent CANNOT bypass — even under prompt injection.

- **Encrypted keystore** at `~/.chaingpt-mcp/agent-wallet/keystore.json`. AES-256-GCM + scrypt (N=2^14) KDF. Passphrase from `CHAINGPT_AGENT_WALLET_PASSPHRASE` env var; agent never sees it. File 0600, dir 0700.
- **Policy file** at `~/.chaingpt-mcp/agent-wallet/policy.json`. Admin edits with a text editor. **No MCP tool writes this file** — that's the defense against prompt-injected "relax your own rules" attacks.
- **Defaults fail-closed:** new policy is `killSwitch: true`. Agent refuses every signing op until admin opts in.
- **Deterministic policy gate** runs on every `chaingpt_agent_wallet_sign_and_send` call: chain whitelist, allow/block address lists, max value, max gas, blocked function selectors, optional memo requirement. Loaded fresh on each call.

Tools:
- `chaingpt_agent_wallet_init` — generate + encrypt + persist (one-shot, refuses overwrite)
- `chaingpt_agent_wallet_address` — public address (for receiving funds, no decryption)
- `chaingpt_agent_wallet_status` — full overview + policy digest + kill-switch state
- `chaingpt_agent_wallet_balances` — multi-chain native-coin balances
- `chaingpt_agent_wallet_policy` — display current policy (read-only)
- `chaingpt_agent_wallet_sign_and_send` — the only fund-moving tool; policy-gated
- `chaingpt_agent_wallet_serve_ui` — local admin **dashboard** on `127.0.0.1:8787` with token-gated login, inline policy editor, and one-click kill switch

**Admin dashboard (localhost only):**
- Admin token rotated on every (re)start, printed in tool output + saved to `.admin-token` (0600). Login required to access the dashboard.
- Session cookie: HttpOnly + SameSite=Strict + 1h sliding TTL.
- Origin + Referer check on every POST (CSRF defense).
- Inline policy JSON editor — server-side validation rejects unknown fields, malformed addresses, non-integer wei. Atomic write to disk with `.bak` backup of the previous version.
- One-click kill switch toggle.
- LLM cannot reach the dashboard: no MCP tool issues HTTP requests, and the policy-write function is imported only by the HTTP handler, not by any agent-facing tool.

New `skills/agent-wallet/SKILL.md` documents the threat model, policy file format, dashboard endpoints, and seven layers of defense.

32 new tests covering keystore round-trip, all policy refusal paths, sign-and-send gate, a hard test that the tool surface contains NO "set policy" or "unlock" or "export key" surface (catches future regressions), policy-JSON schema validation, atomic-save-with-backup, and a full end-to-end HTTP flow: login → edit policy → kill-switch flip → invalid input rejection → CSRF defense → logout.

### Added — Tier 6.5 Solana lending (4 new tools)
Completes the Solana DeFi triad alongside Drift (perps).
- **Marginfi v2** (`chaingpt_defi_marginfi_banks / account`) — list banks with supply/borrow APYs + utilization; user account view with deposits/borrows + health ratio.
- **Kamino** (`chaingpt_defi_kamino_markets / vaults`) — lending markets + vault strategies (Kamino Multiply, automated yield).
- Read-only. Defensive endpoint parsing: tries v2 then falls back to legacy paths; surfaces a friendly error pointing at the official UI when both endpoints fail.

### Added — Strategy plan persistence (4 new tools)
File-backed save/load/list/delete for multi-session strategies.
- `chaingpt_strategy_save_plan / load_plan / list_plans / delete_plan`
- Stored as JSON under `~/.chaingpt-mcp/plans/` (overridable via `$CHAINGPT_PLAN_DIR`).
- Plans stay on the user's machine — no remote upload.
- Filesystem-safe name sanitization prevents path-traversal.
- `delete_plan` requires explicit `confirm: true`.

### Added — Grid backtester (1 new tool)
`chaingpt_backtest_grid` replays a buy/sell ladder against historical CoinGecko prices. Reports buys filled, sells filled, total fees paid, realized P&L from grid spreads, inventory held, and the delta vs buy-and-hold. Catches the "oscillating range = grid wins, trending = B&H wins" intuition empirically.

### Changed — CI split for fast feedback
`.github/workflows/ci.yml` now runs four parallel jobs: `typecheck` (`tsc --noEmit`), `test-mcp` (vitest mcp-server), `test-mock` (vitest mock-server), and `validate` (file/frontmatter checks). Previously these were serial — a vitest failure delayed seeing the validate failure by minutes.

### Added — Tier 6 protocol breadth (~17 new tools)
Plugin grows from "EVM trading + DeFi" into a multi-protocol Web3 toolkit.

- **Cross-chain bridging** (3 tools, `chaingpt_bridge_*`) — Across Protocol v3 across 10 EVM mainnets. `_quote` returns fees + estimated fill time + SpokePool addresses; `_build_deposit_tx` returns the unsigned `depositV3` tx (mainnet-ack gated); `_status` tracks a deposit by origin-chain tx hash. Custody-free.
- **1inch v6 aggregator** (2 tools, `chaingpt_dex_1inch_*`) — key-gated on `ONEINCH_API_KEY` with a friendly setup hint when missing; better routing than OpenOcean on Ethereum + L2 blue-chip pairs.
- **CoW Protocol intent-based swaps** (2 tools, `chaingpt_dex_cow_*`) — MEV-protected for large trades. User signs an EIP-712 order intent (not a tx); CoW solvers settle on-chain via the GPv2 Settlement contract.
- **Pendle yield-strip discovery** (2 tools, `chaingpt_defi_pendle_*`) — list active markets, fixed APY (buy PT), implied APY, YT floating APY, maturity days. Supports ethereum / arbitrum / optimism / bsc / base / mantle.
- **Morpho Blue lending** (3 tools, `chaingpt_defi_morpho_*`) — isolated markets (loan / collateral / LLTV), MetaMorpho curated vaults (Gauntlet, Steakhouse, MEV Capital), user positions with health factor.
- **Drift Solana perps** (5 tools, `chaingpt_drift_*`) — Solana-native Hyperliquid alternative. Markets / orderbook / funding / user account. Read-only; Ed25519 signing deferred.

### Added — Tier 8 multi-protocol portfolio (1 tool)
`chaingpt_portfolio_snapshot` fans out in parallel to Hyperliquid + Polymarket + Morpho + Drift for one user. Returns consolidated cross-venue exposure + uPnL. Per-venue best-effort — a failure on one venue logs a warning line in the output and the other venues still surface.

### Added — Tier 10 live-API smoke CI
- New `.github/workflows/smoke.yml` runs the smoke harness daily at 09:00 UTC + on-demand via `workflow_dispatch`.
- On scheduled-run failure, opens a deduplicated GitHub issue labeled `smoke-failure` / `live-api` so endpoint drift gets caught within 24h.
- Extended `src/smoke-test.ts` with new cases for the tier-6 / tier-8 / blue-chip / plans surface. Total smoke surface: **43 cases** (up from 28 at the start of this release cycle).

### Added — Skills
- `skills/bridge/SKILL.md` — Across cross-chain pipeline (quote → approve → build_deposit → status).
- `skills/drift/SKILL.md` — Drift Solana perps read tools + when-to-use-vs-Hyperliquid guidance.

### Changed
- Routing in `mcp-server/src/index.ts`: `chaingpt_dex_1inch` / `_cow` are matched BEFORE the generic `chaingpt_dex` prefix; `chaingpt_defi_pendle` / `_morpho` matched BEFORE generic `chaingpt_defi`.
- `skills/trade/SKILL.md` now documents 1inch + CoW alternatives alongside the default OpenOcean.
- `skills/defi/SKILL.md` adds Pendle + Morpho discovery flows.
- Plugin to v1.9.0; MCP server to v1.9.0.

### Test count
- Unit tests: 142 → 242 (+100 across 8 new test files: bridge, aggregators, yield, drift, portfolio, solana_lending, plans, agent_wallet).
- Live-API smoke: 28 → 43 cases wired (agent-wallet tests are local-only — no remote endpoints).

## [1.8.0] - 2026-05-19
### Added — Tier 4 agent infrastructure: strategy planners + backtester
The agent layer that composes Tier 1-3 tools into multi-step plans. **Strategy tools return plans, they don't execute** — every step the plan lists is a separate `chaingpt_dex_build_swap_tx` / `chaingpt_hl_place_order_payload` / etc. call with its own mainnet ack gate. Keeps the agent surface reviewable and refusal-safe.

- **5 new tools**:
  - `chaingpt_strategy_dca_plan` — dollar-cost-average schedule (timestamps + sizes)
  - `chaingpt_strategy_grid_plan` — buy + sell limit ladder around a midpoint (HL / PM / DEX variants)
  - `chaingpt_strategy_funding_arb_plan` — Hyperliquid funding-rate carry suggester (side / leverage / hourly+daily carry)
  - `chaingpt_strategy_copy_plan` — mirror a target wallet's recent swaps (with mandatory per-token risk-check)
  - `chaingpt_backtest_dca` — replay DCA against CoinGecko historical data + B&H baseline
- New `skills/strategy/SKILL.md` codifies the execution discipline (plan → user confirms → execute step-by-step, never auto-loop).

### Deferred — ERC-4337 session keys + bounded autonomous mode
Mentioned in the Tier 4 roadmap but intentionally not in this release. Account-abstraction signing + key-revocation flows + spending-limit enforcement need a dedicated security-review pass; bundling them here would dilute review attention. Roadmap stub left in the strategy skill for a follow-up.

### Changed
- Plugin to v1.8.0; MCP server to v1.8.0.

## [1.7.0] - 2026-05-19
### Added — Signed-order placement for Hyperliquid + Polymarket
Closes out the deferred work from 1.6. Both markets can now build signed-order payloads end-to-end. Same custody-free pattern as the rest of the plugin — the plugin builds the EIP-712 typed data; the user's wallet signs externally; a separate `_submit_*` tool broadcasts the signed action.

- **5 new tools (3 Hyperliquid + 2 Polymarket)**:
  - `chaingpt_hl_place_order_payload` — build action + EIP-712 typed data for an HL limit order. Refuses without `acknowledgeMainnet`.
  - `chaingpt_hl_cancel_order_payload` — same for cancels (no ack required — cancels can only remove orders).
  - `chaingpt_hl_submit_signed_action` — POST signed action to HL `/exchange`. Normalizes 0x-hex sigs into `{r,s,v}`.
  - `chaingpt_pm_place_order_payload` — build Polymarket CTF Exchange order on Polygon mainnet (chainId 137). Supports Neg-Risk exchange too. Refuses without ack.
  - `chaingpt_pm_submit_signed_order` — POST signed order to Polymarket CLOB. HMAC-authenticated; requires `POLY_CLOB_API_KEY` / `POLY_CLOB_SECRET` / `POLY_CLOB_PASSPHRASE` env (returns friendly setup hint when unset).
- New helper modules:
  - `lib/hyperliquid-sign.ts` — msgpack-encoded action hash + phantom-Agent typed-data envelope (matches the py-clob-client reference implementation).
  - `lib/polymarket-sign.ts` — order builder with USDC.e ↔ outcome-token amount math, EIP-712 typed-data envelope (CTF + Neg-Risk variants), HMAC headers for CLOB auth.
- Adds `@msgpack/msgpack@^3.1` as runtime dep.

### Fixed — Production readiness pass (from 1.6 smoke tests)
A live-API smoke harness (`src/smoke-test.ts`) was run against every new tool; surfaced and fixed 4 production bugs that mocked unit tests had missed:

- **Jupiter v6 domain** (`quote-api.jup.ag`) no longer resolves — migrated to `lite-api.jup.ag/swap/v1`.
- **OpenOcean v4 now requires `gasPrice`** on every call — added an `eth_gasPrice` prefetch via the chain's public-RPC fallback chain when the user doesn't supply one.
- **Etherscan rejects `YourApiKeyToken` placeholder** — new `lib/etherscan.ts` helper detects the rejection and returns a friendly setup hint (with the get-a-key URL + rate limits) instead of the raw error.
- **Aave health timed out** on viem's default public RPC — switched to a viem `fallback` transport using our chain registry's primary + fallback RPC list.

### Added — Reliability infrastructure
- `publicRpcFallbacks: string[]` on every EVM chain in the registry.
- `rpcEndpoints(slug)` helper returns the ordered list.
- `jsonRpcFallback()` tries each endpoint in turn; used by wallet (native balance), onchain (gas oracle, block info), and dex (gas-price prefetch).
- Primary RPC URLs switched from llamarpc to publicnode.com (more stable).

### Added — Documentation
- `reference/web3-toolkit.md` — Tier 1: wallet / research / risk / on-chain / intel (16 tools)
- `reference/onchain-execution.md` — Tier 2 + 3a + 3d: deploy / DEX / DeFi (17 tools)
- `reference/markets-data.md` — Tier 3b + 3c: Hyperliquid + Polymarket (10 tools + signed-order pattern)
- `examples/js/research-token-and-audit.js` — full research → risk → audit funnel
- `examples/js/dex-swap-preflight.js` — honeypot check + quote + unsigned-tx build
- `examples/python/aave_health_monitor.py` — multi-wallet × multi-chain Aave V3 HF monitor

### Changed
- Plugin to v1.7.0; MCP server to v1.7.0.

## [1.6.0] - 2026-05-18
### Added — Tier 3b + 3c: Hyperliquid + Polymarket read-only data
Live mainnet data for the two highest-volume non-EVM-aggregator markets in crypto. Read-only in this release — signed order placement (Hyperliquid EIP-712 L1 actions; Polymarket CLOB signed orders) is deferred to a follow-up so each signing scheme can get its own dedicated review.

- **6 new Hyperliquid tools**:
  - `chaingpt_hl_markets` / `chaingpt_hl_mids` / `chaingpt_hl_orderbook`
  - `chaingpt_hl_account` (margin / positions / open orders) / `chaingpt_hl_fills` / `chaingpt_hl_funding`
  - All via `POST /info` against the public Hyperliquid API. No key required.
- **4 new Polymarket tools**:
  - `chaingpt_pm_markets` / `chaingpt_pm_market`
  - `chaingpt_pm_orderbook` / `chaingpt_pm_trades`
  - Uses Polymarket Gamma API for market discovery + CLOB API for orderbook and trades.
- New `skills/hyperliquid/SKILL.md` and `skills/polymarket/SKILL.md`. Both clearly flag the read-only scope and outline the custody-free pattern that signed-orders will use in the follow-up.
- Ties Polymarket into ChainGPT's existing PredictFi / Foresight AI surface.

### Changed
- Plugin to v1.6.0; MCP server to v1.6.0.

## [1.5.0] - 2026-05-18
### Added — Tier 3d: MAINNET DeFi protocols
Custody-free DeFi for the three highest-volume primitives. Same mainnet-first design — plugin builds unsigned tx, user signs externally, `acknowledgeMainnet: true` required for state-changing tools.

- **7 new DeFi tools**:
  - `chaingpt_defi_aave_health` — read account health factor + collateral/debt/LTV on Aave V3 (7 chains). 0 ack required.
  - `chaingpt_defi_aave_supply_tx` / `_borrow_tx` / `_repay_tx` / `_withdraw_tx` — Aave V3 position management. Mainnet ack required.
  - `chaingpt_defi_lido_stake_tx` — stake native ETH for stETH on Ethereum mainnet. Mainnet ack required.
  - `chaingpt_defi_eigenlayer_deposit_tx` — restake LSTs (stETH / rETH / cbETH / …) into EigenLayer strategies on Ethereum mainnet. Mainnet ack required.
- Aave V3 supported on: ethereum, base, arbitrum, optimism, polygon, bsc, avalanche.
- New `skills/defi/SKILL.md` codifies the pipelines (supply / borrow / stake / restake) and the mandatory pre-flight: **always check health factor before borrowing or withdrawing**.

### Changed
- Plugin to v1.5.0; MCP server to v1.5.0.

## [1.4.0] - 2026-05-18
### Added — Tier 3a: MAINNET DEX trading
First execution tier. Custody-free pattern preserved (plugin builds unsigned tx, user signs externally). Mainnet swaps default; the build-tx tool refuses without explicit `acknowledgeMainnet: true` acknowledgement.

- **5 new DEX tools**:
  - `chaingpt_dex_quote` — live EVM swap quote via OpenOcean v4 aggregator (no API key)
  - `chaingpt_dex_build_swap_tx` — build unsigned swap tx; refuses mainnet without ack
  - `chaingpt_dex_approve_tx` — ERC-20 approval helper (auto-resolves OpenOcean router)
  - `chaingpt_dex_jupiter_quote` — Solana quote via Jupiter v6
  - `chaingpt_dex_jupiter_build_swap_tx` — Solana serialized swap tx; refuses without ack
- 10 EVM mainnets supported: ethereum, base, arbitrum, optimism, polygon, bsc, avalanche, blast, linea, scroll. Plus Solana mainnet.
- New `skills/trade/SKILL.md` codifies the mandatory pre-flight (`chaingpt_risk_token` + `chaingpt_dex_quote` before build-tx) and the refusal protocol for honeypot-flagged tokens.

### Changed
- Plugin to v1.4.0; MCP server to v1.4.0.

## [1.3.0] - 2026-05-18
### Added — Tier 2 expansion: MAINNET-FIRST contract deployment lifecycle

The plugin can now deploy contracts to real EVM mainnets with a mandatory audit-before-deploy gate. **Custody-free**: the plugin builds an unsigned transaction; the user signs externally via MetaMask, Rabby, hardware wallet, ERC-4337 smart account, or WalletConnect.

- **5 new deploy tools**:
  - `chaingpt_deploy_compile` — solc 0.8.x compile, returns bytecode + ABI + warnings
  - `chaingpt_deploy_estimate` — gas + USD-equivalent cost preview on the target network
  - `chaingpt_deploy_build_tx` — build unsigned tx; **refuses mainnet deploy unless `acknowledgeMainnet: true`**
  - `chaingpt_deploy_verify` — submit source to Etherscan v2 (works across all major EVM mainnets + testnets via one endpoint)
  - `chaingpt_deploy_verify_status` — poll verification GUID
- **10 mainnets** + **6 testnets** supported: mainnets default, testnets opt-in.
- New `skills/deploy/SKILL.md` codifies the mandatory pipeline: generate → audit → compile → estimate → confirm → build-tx → user-signs → verify.
- New `mcp-server/src/lib/solc.ts` thin wrapper.
- Adds `viem@^2.49` for chain registry, fee estimation, and tx encoding.

### Mainnet safety design
- `chaingpt_deploy_build_tx` returns a refusal with a 4-step checklist instead of a tx when `network` is a mainnet and `acknowledgeMainnet` is absent.
- 10% safety buffer added to gas-limit estimate.
- The skill enforces that an audit must be surfaced to the user before any mainnet build-tx call.

### Changed
- Plugin to v1.3.0; MCP server to v1.3.0.

## [1.2.0] - 2026-05-18
### Added — Tier 1 expansion: generic Web3 toolkit
The plugin is no longer just a ChainGPT-API wrapper. Adds 16 new read-only Web3 tools that work alongside the existing ChainGPT AI tools to make this the default Web3 surface for Claude Code.

- **Wallet & portfolio (3 tools)** — `chaingpt_wallet_balances`, `chaingpt_wallet_positions`, `chaingpt_wallet_pnl`. Multi-chain via Moralis (optional key) with public-RPC fallback for native balances.
- **Token research (3 tools)** — `chaingpt_research_token`, `chaingpt_research_pairs`, `chaingpt_research_trending`. DexScreener-backed, no key required.
- **Risk & security (4 tools)** — `chaingpt_risk_token` (GoPlus), `chaingpt_risk_honeypot` (Honeypot.is), `chaingpt_risk_address` (GoPlus address risk), `chaingpt_risk_contract_source` (Etherscan v2 verified-source fetch).
- **On-chain analytics (4 tools)** — `chaingpt_onchain_tx`, `chaingpt_onchain_address`, `chaingpt_onchain_gas`, `chaingpt_onchain_block`. Etherscan v2 multichain + RPC fallback.
- **AI-enriched intel (2 tools)** — `chaingpt_intel_token` composes DexScreener + GoPlus + ChainGPT news + AI signals into a single research call. `chaingpt_intel_wallet` portfolio + per-holding risk-rating.
- 11-chain registry: ethereum, base, arbitrum, optimism, polygon, bsc, avalanche, blast, linea, scroll, solana.
- Optional env vars (graceful degradation when absent): `MORALIS_API_KEY`, `ETHERSCAN_API_KEY`.
- New `skills/research/` and `skills/security/` skill files for "AI-enriched token research" and "audit before action" workflows.

### Changed
- Plugin description rewritten to reflect dual identity (ChainGPT AI products + generic Web3 toolkit).
- MCP server bumped to v1.2.0; dispatcher updated with new prefixes.

## [1.1.0] - 2026-04-24
### Added
- API response examples in all reference files
- Wallet integration guide
- Product selection decision matrix
- Streaming & rate limiting patterns
- Deployment guides (Vercel, Railway, Docker, AWS Lambda)
- Cost optimization guide
- TypeScript type definitions
- Multi-product composition patterns (5 new)
- Validation scripts
- CONTRIBUTING.md
- MCP server and mock server tests

## [1.0.0] - 2025-01-15
### Added
- Initial release
- 7 product API/SDK references
- 10 project scaffolding templates
- 45+ smart contract patterns
- 3 migration guides
- 4 interactive sub-skills
- MCP server with 12 tools
- Mock server for testing
- 8 working code examples (JS + Python)
