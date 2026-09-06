## Countersign

Countersign is a preflight safety gate for Coinbase tokenized stocks on Base. It checks the token, transfer policy, pause state, multiplier, Chainlink reference, executable DEX price, and liquidity before a transaction can be signed.

Live app: https://countersign.midelabs.xyz

## Evidence capture

The Phase 0 capture records all 13 canonical stock addresses, Chainlink answers, feed age, B20 multipliers, and Aerodrome Slipstream pool state at one Base block.

```bash
npm install
npm run capture:evidence
```

The resulting block-anchored artifact is written to `evidence/freeze-window.json`.

The repository also contains the disclosed zero-supply decoy used for the registry refusal proof. Build and deploy it only from a funded burner configured through `.env`:

```bash
npm run deploy:decoy
```

The command requires `DECOY_DEPLOYER_PRIVATE_KEY` and `CONFIRM_MAINNET_WRITE=I_UNDERSTAND_MAINNET_WRITE`. It refuses every other chain and proves the deployed token has zero supply before writing `evidence/decoy-deployment.json`.

## Development

```bash
npm run dev
```

Set the server-only values in `.env.local` from `.env.example`. Receipts use private Vercel Blob storage when `BLOB_READ_WRITE_TOKEN` is set and local append-only files otherwise.

Run the checks used by the project before opening a pull request:

```bash
npm run lint
npx tsc --noEmit
npm run build
```

## Sources

- [Tokenized Stocks on Base](https://docs.base.org/specifications/b20/tokenized-stocks-on-base)
- [B20 Specification](https://docs.base.org/specifications/b20/specification-overview)
- [Aerodrome Slipstream contracts](https://github.com/aerodrome-finance/slipstream)
