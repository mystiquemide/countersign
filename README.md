## Countersign

Countersign is a preflight safety gate for Coinbase tokenized stocks on Base. It checks the token, transfer policy, pause state, multiplier, Chainlink reference, executable DEX price, and liquidity before a transaction can be signed.

## Evidence capture

The Phase 0 capture records all 13 canonical stock addresses, Chainlink answers, feed age, B20 multipliers, and Aerodrome Slipstream pool state at one Base block.

```bash
npm install
npm run capture:evidence
```

The resulting block-anchored artifact is written to `evidence/freeze-window.json`.

## Development

```bash
npm run dev
```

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
