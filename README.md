# rattle-next

Formally verified Next.js 15 + ShadCN Generative UI SDK, inspired by Anthropic's [Rattle](https://github.com/anthropics/rattle).

Zod validates prop types. It does not catch cross-field arithmetic bugs, RBAC shortcuts, division by zero, PII leaks, or undeclared network egress in agent-generated UI components. `rattle-next` lowers JavaScript component handlers through an AST to `UI-MIR` compiler and discharges contracts with an in-browser exact rational SMT solver before `<RattleGate>` mounts the component. Core invariants are machine-checked in Lean 4.19.0 and Z3 4.8.12 and published inside the app at `/proofs`.

## Architecture

| Layer | Implementation | Guarantee |
| :--- | :--- | :--- |
| Contract SDK | `src/lib/rattle/contract.ts` | Declares `requires`, `ensures`, `effects`, and `#[total]` on components. |
| AST to UI-MIR | `src/lib/rattle/mir.ts` | Parses JS with `acorn` into branches, assignments, divisions, reads, and effects. |
| In-Browser Prover | `src/lib/rattle/smt.ts`, `prover.ts` | Exact `BigInt` rational Fourier-Motzkin elimination + DPLL branch splitting. Emits `Q.E.D.` or a concrete witness. |
| Runtime Gate | `src/lib/rattle/runtime.tsx` | `<RattleGate>` blocks unproved components fail-closed; supports explicit `--unproved` preview. |
| Kernel Proofs | `proofs/lean/RattleNext/*.lean` | 18 Lean 4.19.0 theorems (`0 sorry`, standard axioms only) across gate soundness, ledger conservation, RBAC, totality, and PII/egress. |
| SMT Cross-Check | `proofs/z3/*.smt2` | 6 Z3 4.8.12 proofs (`4 unsat` safety checks, `2 sat` bug witnesses). |
| Conformance Oracle | `proofs/lean/Oracle.lean` | 1,200 Lean-vs-TypeScript differential vectors (`0` mismatches). |
| Attestation | `src/lib/rattle/attestation.json` | SHA-256 digests over all 23 verifier, Lean, and Z3 files checked in tests. |

## Usage

```bash
npm install
npm run dev
```

Verify contracts from the CLI:

```bash
npm run rattle:check            # proves valid contracts Q.E.D. (exit 0)
npm run rattle:check -- --bug   # injects agent bugs and prints witnesses (exit 1)
```

Re-run the Lean 4.19.0, Z3 4.8.12, and differential oracle pipeline (requires `elan` + `z3`):

```bash
npm run verify:formal
```

Run tests, typecheck, lint, and build:

```bash
npm test
npm run typecheck
npm run lint
npm run build
```

## Optional Live AI Repair Endpoint

Copy `.env.example` to `.env.local` and set any OpenAI-compatible inference endpoint (`LLM_BASE_URL`, `LLM_MODEL`, `LLM_API_KEY`). API routes enforce same-origin checks (`HTTP 403` on external origins in production) and per-IP rate limits (`15 req/min`).

## License

MIT. See [LICENSE](./LICENSE).
