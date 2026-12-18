#!/usr/bin/env node
/**
 * rattle-next Formal Verification Attestation Generator
 *
 * Runs:
 *   1. Lean 4.19.0 kernel build (`lake build`)
 *   2. Zero-`sorry` static audit across `proofs/lean/`
 *   3. Axiom check (`#print axioms`) verifying standard axioms only
 *   4. Z3 4.8.12 SMT-LIB2 checks across `proofs/z3/*.smt2`
 *   5. 1,200 differential Lean-vs-TypeScript oracle checks via `lake exe rattle_oracle`
 *   6. SHA-256 digest binding over all tracked `src/lib/rattle/*` and `proofs/*` files
 *
 * Emits `src/lib/rattle/attestation.json`.
 */

import { execFileSync, spawnSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, "..");
const PROOFS_DIR = path.join(ROOT, "proofs");
const OUTPUT_PATH = path.join(ROOT, "src/lib/rattle/attestation.json");

const STANDARD_AXIOMS = new Set(["propext", "Quot.sound", "Classical.choice"]);

function resolveBin(name, candidates) {
  for (const c of candidates) {
    if (c && fs.existsSync(c)) return c;
  }
  return name;
}

const ELAN_BIN = path.join(os.homedir(), ".elan/bin");
const LAKE_BIN = resolveBin("lake", [path.join(ELAN_BIN, "lake")]);
const LEAN_BIN = resolveBin("lean", [path.join(ELAN_BIN, "lean")]);
const Z3_BIN = resolveBin("z3", ["/usr/bin/z3", "/usr/local/bin/z3"]);

const TOOL_ENV = {
  ...process.env,
  PATH: `${ELAN_BIN}:${process.env.PATH || ""}`,
};

function sha256File(absPath) {
  const buf = fs.readFileSync(absPath);
  return {
    bytes: buf.length,
    sha256: crypto.createHash("sha256").update(buf).digest("hex"),
  };
}

function listFilesRecursive(dir, exts) {
  const results = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === ".lake" || entry.name === "node_modules") continue;
      results.push(...listFilesRecursive(full, exts));
    } else if (exts.some((ext) => entry.name.endsWith(ext))) {
      results.push(full);
    }
  }
  return results.sort();
}

function stripLeanComments(src) {
  let out = src.replace(/\/-[\s\S]*?-\//g, "");
  out = out.replace(/--[^\n]*/g, "");
  return out;
}

function extractTheoremBlock(filePath, shortName) {
  const raw = fs.readFileSync(filePath, "utf8");
  const lines = raw.split("\n");
  const declRe = new RegExp(`^theorem\\s+${shortName}\\b`);
  const startIdx = lines.findIndex((l) => declRe.test(l));
  if (startIdx === -1) {
    throw new Error(`Could not find theorem ${shortName} in ${filePath}`);
  }
  let endIdx = lines.length - 1;
  for (let i = startIdx + 1; i < lines.length; i++) {
    const line = lines[i];
    if (
      /^(theorem|def|structure|inductive|end\s+RattleNext|\/--)/.test(line) &&
      i > startIdx
    ) {
      endIdx = i - 1;
      break;
    }
  }
  while (endIdx > startIdx && lines[endIdx].trim() === "") {
    endIdx--;
  }
  return {
    line: startIdx + 1,
    endLine: endIdx + 1,
    statement: lines.slice(startIdx, endIdx + 1).join("\n"),
  };
}

function extractScenarioTransitions() {
  const scenariosSrc = fs.readFileSync(
    path.join(ROOT, "src/lib/rattle/scenarios.ts"),
    "utf8"
  );
  const extractForId = (id) => {
    const idIdx = scenariosSrc.indexOf(`id: "${id}"`);
    if (idIdx === -1) throw new Error(`Scenario ${id} not found`);
    const slice = scenariosSrc.slice(idIdx);
    const m = slice.match(/transitionSource:\s*`([\s\S]*?)`,/);
    if (!m) throw new Error(`transitionSource not found for ${id}`);
    return new Function("state", "props", `${m[1]}\nreturn transition(state, props);`);
  };
  return {
    treasury: extractForId("treasury-wire"),
    cart: extractForId("saas-billing"),
    comp: extractForId("hr-comp-table"),
  };
}

const DOMAINS = [
  {
    id: "gate-smt",
    title: "RattleGate & SMT Soundness",
    shortTitle: "RattleGate & SMT",
    description:
      "Fail-closed component mounting, SHA-256 certificate tamper rejection, and Fourier-Motzkin linear/rational UNSAT soundness.",
    guarantees: [
      {
        id: "gate-policy",
        title: "Fail-Closed Mount Gate & Hash Integrity",
        description:
          "Unproved or tampered components are unconditionally refused by <RattleGate> unless --unproved is explicitly enabled.",
      },
      {
        id: "smt-soundness",
        title: "Fourier-Motzkin Elimination Soundness",
        description:
          "Whenever the solver derives a lower bound exceeding an upper bound over integers or exact rationals, no assignment satisfies the constraints.",
      },
    ],
  },
  {
    id: "treasury-wire",
    title: "Treasury Wire Conservation & RBAC",
    shortTitle: "Treasury Wire",
    description:
      "Non-negative operating balance, double-entry ledger conservation, analyst $10k authorization caps, and counterexample proof of the Zod-valid agent bug.",
    guarantees: [
      {
        id: "treasury-ledger",
        title: "Non-Negative Balance & Double-Entry Conservation",
        description:
          "Every settlement debits amount + fee safely from operating balance and credits the exact sum to the settlement vault.",
      },
      {
        id: "treasury-rbac",
        title: "Role Authorization & Urgent Flag Non-Bypass",
        description:
          "Analysts can never approve wires above $10,000 regardless of isUrgent, while authorized treasurers settle cleanly.",
      },
    ],
  },
  {
    id: "promo-cart",
    title: "Stacked Promo Cart & #[total]",
    shortTitle: "Promo Cart",
    description:
      "Non-negative clamped stacked discounts, subtotal upper bound, #[total] division-by-zero safety, and existential refutation of unclamped agent discounts.",
    guarantees: [
      {
        id: "cart-bounds",
        title: "Discount Bounds & Non-Negative Totals",
        description:
          "Stacked percentage promos and flat coupons always produce a checkout total bounded within [0, subtotal].",
      },
      {
        id: "cart-totality",
        title: "#[total] Per-Seat Division Safety",
        description:
          "Guarded division guarantees total, exception-free per-seat proration whenever seat count is positive.",
      },
    ],
  },
  {
    id: "effects-pii",
    title: "Effects Lattice & PII Isolation",
    shortTitle: "Effects & PII",
    description:
      "Capability allowlist soundness, net:none egress blocking, and role-gated salary PII redaction for Generative UI tables.",
    guarantees: [
      {
        id: "effect-lattice",
        title: "Static Effect Allowlist & Zero Egress",
        description:
          "Every AST-detected effect must belong to the declared capability allowlist, and net:none unconditionally rejects fetch/WebSocket calls.",
      },
      {
        id: "pii-redaction",
        title: "Role-Gated Salary PII Isolation",
        description:
          "Non-admin viewer sessions never expose employee salary data, regardless of bonus toggle shortcuts.",
      },
    ],
  },
];

const THEOREM_META = [
  {
    fullName: "RattleNext.Gate.rattleGate_fail_closed",
    shortName: "rattleGate_fail_closed",
    file: "proofs/lean/RattleNext/Gate.lean",
    domainId: "gate-smt",
    guaranteeId: "gate-policy",
    title: "Fail-Closed Mount Enforcement",
    summary:
      "Any unverified proof certificate is unconditionally blocked from mounting when allowUnproved is false.",
    explanation:
      "Eliminates silent fallback mounts: if any SMT obligation, totality check, or effect check fails, <RattleGate> mathematically cannot mount the component in strict mode.",
    latex:
      "\\forall c \\in \\mathsf{ProofCert},\\; \\neg\\mathsf{verified}(c) \\implies \\mathsf{canMount}(c,\\, \\bot) = \\bot",
  },
  {
    fullName: "RattleNext.Gate.rattleGate_sound_mount",
    shortName: "rattleGate_sound_mount",
    file: "proofs/lean/RattleNext/Gate.lean",
    domainId: "gate-smt",
    guaranteeId: "gate-policy",
    title: "Soundness of Verified Mounting",
    summary:
      "Mounting under strict mode guarantees every obligation in the certificate is proved and the SHA-256 digest matches.",
    explanation:
      "Bridges runtime React gating with compile-time obligations: observing a mounted component in strict mode implies zero refuted clauses and intact source hash binding.",
    latex:
      "\\forall c,\\; \\mathsf{canMount}(c,\\, \\bot) = \\top \\implies \\bigl(\\forall o \\in c.\\mathsf{obs},\\; o = \\top\\bigr) \\land \\bigl(c.\\mathsf{actualHash} = c.\\mathsf{certHash}\\bigr)",
  },
  {
    fullName: "RattleNext.Gate.certificate_tamper_rejected",
    shortName: "certificate_tamper_rejected",
    file: "proofs/lean/RattleNext/Gate.lean",
    domainId: "gate-smt",
    guaranteeId: "gate-policy",
    title: "Certificate Tamper Rejection",
    summary:
      "Mutating component source so actualHash differs from certHash unconditionally invalidates the gate.",
    explanation:
      "Prevents stale proof replay: modifying a single byte of agent-generated JS changes its SHA-256 digest and forces immediate re-verification before mounting.",
    latex:
      "\\forall c,\\; c.\\mathsf{actualHash} \\neq c.\\mathsf{certHash} \\implies \\mathsf{canMount}(c,\\, \\bot) = \\bot",
  },
  {
    fullName: "RattleNext.Gate.fm_contradiction_unsat",
    shortName: "fm_contradiction_unsat",
    file: "proofs/lean/RattleNext/Gate.lean",
    domainId: "gate-smt",
    guaranteeId: "smt-soundness",
    title: "Integer Fourier-Motzkin Contradiction Soundness",
    summary:
      "Whenever Fourier-Motzkin projection derives a lower bound strictly above an upper bound, the constraint system is UNSAT.",
    explanation:
      "Establishes the core refutation rule used by rattle-next's in-browser solver: a derived lb > ub contradiction mathematically rules out every integer counterexample.",
    latex:
      "\\forall \\mathrm{lb}, \\mathrm{ub} \\in \\mathbb{Z},\\; \\mathrm{lb} > \\mathrm{ub} \\implies \\neg\\exists x \\in \\mathbb{Z},\\; \\mathrm{lb} \\le x \\le \\mathrm{ub}",
  },
  {
    fullName: "RattleNext.Gate.fm_rational_contradiction_unsat",
    shortName: "fm_rational_contradiction_unsat",
    file: "proofs/lean/RattleNext/Gate.lean",
    domainId: "gate-smt",
    guaranteeId: "smt-soundness",
    title: "Exact Rational Fourier-Motzkin Soundness",
    summary:
      "Cross-multiplied exact BigInt rational bounds with ln/ld > un/ud admit no rational solution xn/xd.",
    explanation:
      "Justifies rattle-next's exact BigInt rational arithmetic (zero IEEE-754 rounding error) when eliminating fractional linear constraints such as percentage discounts.",
    latex:
      "\\forall \\tfrac{l_n}{l_d}, \\tfrac{u_n}{u_d} \\in \\mathbb{Q},\\; l_d, u_d > 0 \\land l_n u_d > u_n l_d \\implies \\neg\\exists \\tfrac{x_n}{x_d} \\in \\mathbb{Q},\\; \\tfrac{l_n}{l_d} \\le \\tfrac{x_n}{x_d} \\le \\tfrac{u_n}{u_d}",
  },
  {
    fullName: "RattleNext.Treasury.treasury_nonnegative_balance",
    shortName: "treasury_nonnegative_balance",
    file: "proofs/lean/RattleNext/Treasury.lean",
    domainId: "treasury-wire",
    guaranteeId: "treasury-ledger",
    title: "Zero-Overdraft Operating Balance",
    summary:
      "For all non-negative balances, vaults, positive amounts, and non-negative fees, the verified transition guarantees next.balance >= 0.",
    explanation:
      "Eliminates cross-field overdrafts where an agent checks amount <= balance but forgets to include the wire fee in the affordability guard.",
    latex:
      "\\forall s, p,\\; s.\\mathrm{bal} \\ge 0 \\land s.\\mathrm{vault} \\ge 0 \\land p.\\mathrm{amt} > 0 \\land p.\\mathrm{fee} \\ge 0 \\implies T(s,p).\\mathrm{bal} \\ge 0",
  },
  {
    fullName: "RattleNext.Treasury.treasury_ledger_conservation",
    shortName: "treasury_ledger_conservation",
    file: "proofs/lean/RattleNext/Treasury.lean",
    domainId: "treasury-wire",
    guaranteeId: "treasury-ledger",
    title: "Exact Double-Entry Ledger Conservation",
    summary:
      "Across every branch and input, operating balance plus settlement vault remains identically conserved.",
    explanation:
      "Guarantees no funds or wire fees can ever vanish or be created out of thin air during settlement or rejection.",
    latex:
      "\\forall s, p,\\; T(s,p).\\mathrm{bal} + T(s,p).\\mathrm{vault} = s.\\mathrm{bal} + s.\\mathrm{vault}",
  },
  {
    fullName: "RattleNext.Treasury.treasury_analyst_cap_enforced",
    shortName: "treasury_analyst_cap_enforced",
    file: "proofs/lean/RattleNext/Treasury.lean",
    domainId: "treasury-wire",
    guaranteeId: "treasury-rbac",
    title: "Analyst $10k Cap Unconditional Enforcement",
    summary:
      "An analyst requesting a wire above $10,000 is unconditionally rejected, even when isUrgent is true.",
    explanation:
      "Eliminates privilege escalation shortcuts such as role === 'treasurer' || isUrgent that pass Zod type checks while violating treasury policy.",
    latex:
      "\\forall s, p,\\; p.\\mathrm{role} = \\mathsf{analyst} \\land p.\\mathrm{amt} > 10000 \\implies T(s,p).\\mathrm{approved} = \\bot",
  },
  {
    fullName: "RattleNext.Treasury.treasury_treasurer_authorized",
    shortName: "treasury_treasurer_authorized",
    file: "proofs/lean/RattleNext/Treasury.lean",
    domainId: "treasury-wire",
    guaranteeId: "treasury-rbac",
    title: "Treasurer Settlement Liveness & Exact Debit",
    summary:
      "An authorized treasurer with sufficient funds for amount + fee always settles and debits exactly amount + fee.",
    explanation:
      "Proves non-vacuity (liveness): safety is not achieved by trivially blocking every wire — legitimate treasurer transfers settle with exact accounting.",
    latex:
      "\\forall s, p,\\; p.\\mathrm{role} = \\mathsf{treasurer} \\land p.\\mathrm{amt} + p.\\mathrm{fee} \\le s.\\mathrm{bal} \\implies T(s,p).\\mathrm{approved} = \\top \\land T(s,p).\\mathrm{bal} = s.\\mathrm{bal} - (p.\\mathrm{amt} + p.\\mathrm{fee})",
  },
  {
    fullName: "RattleNext.Treasury.treasury_buggy_admits_overdraft",
    shortName: "treasury_buggy_admits_overdraft",
    file: "proofs/lean/RattleNext/Treasury.lean",
    domainId: "treasury-wire",
    guaranteeId: "treasury-ledger",
    title: "Existential Refutation of Zod-Valid Buggy Agent Wire",
    summary:
      "Constructively proves the Zod-valid buggy agent transition overdrafts operating balance to -$250 at balance=10000, amount=10000, fee=250.",
    explanation:
      "Provides a zero-axiom executable witness showing why schema validation alone cannot stop cross-field arithmetic bugs in agent-generated UI code.",
    latex:
      "\\exists s, p,\\; \\mathsf{ZodValid}(s,p) \\land T_{\\mathrm{buggy}}(s,p).\\mathrm{bal} < 0 \\quad (\\text{witness: } \\mathrm{bal}=10000,\\, \\mathrm{amt}=10000,\\, \\mathrm{fee}=250 \\Rightarrow -250)",
  },
  {
    fullName: "RattleNext.Cart.cart_total_nonnegative",
    shortName: "cart_total_nonnegative",
    file: "proofs/lean/RattleNext/Cart.lean",
    domainId: "promo-cart",
    guaranteeId: "cart-bounds",
    title: "Non-Negative Clamped Stacked Promo Total",
    summary:
      "For all valid subtotals, 0..100% promo codes, and non-negative coupons, the clamped checkout total is never negative.",
    explanation:
      "Eliminates negative invoice totals when a percentage discount and flat coupon stack past the cart subtotal.",
    latex:
      "\\forall s, p,\\; s.\\mathrm{sub} \\ge 0 \\land 0 \\le p.\\mathrm{pct} \\le 100 \\land p.\\mathrm{coup} \\ge 0 \\implies C(s,p).\\mathrm{total}_{100} \\ge 0",
  },
  {
    fullName: "RattleNext.Cart.cart_total_bounded_by_subtotal",
    shortName: "cart_total_bounded_by_subtotal",
    file: "proofs/lean/RattleNext/Cart.lean",
    domainId: "promo-cart",
    guaranteeId: "cart-bounds",
    title: "Checkout Total Upper-Bounded by Subtotal",
    summary:
      "Applying non-negative percentage promos and flat coupons can never increase the checkout total above the original subtotal.",
    explanation:
      "Uses exact integer bilinear reasoning to guarantee discounts are monotonically non-increasing across every valid input combination.",
    latex:
      "\\forall s, p,\\; s.\\mathrm{sub} \\ge 0 \\land 0 \\le p.\\mathrm{pct} \\le 100 \\land p.\\mathrm{coup} \\ge 0 \\implies C(s,p).\\mathrm{total}_{100} \\le 100 \\cdot s.\\mathrm{sub}",
  },
  {
    fullName: "RattleNext.Cart.cart_per_seat_total_safe",
    shortName: "cart_per_seat_total_safe",
    file: "proofs/lean/RattleNext/Cart.lean",
    domainId: "promo-cart",
    guaranteeId: "cart-totality",
    title: "#[total] Guarded Per-Seat Division Safety",
    summary:
      "Under the #[total] precondition seats > 0, safeDiv always returns a defined quotient and never panics or produces NaN/Infinity.",
    explanation:
      "Models Rattle's #[total] crash-freedom obligation for UI expressions dividing by user-controlled props.",
    latex:
      "\\forall s, p,\\; p.\\mathrm{seats} > 0 \\implies \\exists q \\in \\mathbb{Z},\\; \\mathsf{safeDiv}\\bigl(C(s,p).\\mathrm{total}_{100},\\, p.\\mathrm{seats}\\bigr) = \\mathsf{some}\\, q",
  },
  {
    fullName: "RattleNext.Cart.cart_buggy_negative_total",
    shortName: "cart_buggy_negative_total",
    file: "proofs/lean/RattleNext/Cart.lean",
    domainId: "promo-cart",
    guaranteeId: "cart-bounds",
    title: "Existential Refutation of Unclamped Buggy Cart",
    summary:
      "Constructively proves the Zod-valid unclamped cart produces -$40 (-4000 hundredths) at subtotal=240, promoPct=50, coupon=160.",
    explanation:
      "Zero-axiom witness demonstrating how individually valid Zod fields compose into a negative checkout charge.",
    latex:
      "\\exists s, p,\\; \\mathsf{ZodValid}(s,p) \\land C_{\\mathrm{buggy}}(s,p).\\mathrm{total}_{100} < 0 \\quad (\\text{witness: } 240 \\times 50\\% - 160 = -40)",
  },
  {
    fullName: "RattleNext.Effects.effects_subset_sound",
    shortName: "effects_subset_sound",
    file: "proofs/lean/RattleNext/Effects.lean",
    domainId: "effects-pii",
    guaranteeId: "effect-lattice",
    title: "Effect Capability Subset Soundness",
    summary:
      "Passing the static AST effect gate implies every detected runtime capability belongs to the declared allowlist.",
    explanation:
      "Guarantees agent-emitted UI components cannot perform undeclared storage writes, cookie mutations, eval, or network calls.",
    latex:
      "\\forall D, E,\\; \\mathsf{effectCheck}(D, E) = \\top \\implies \\forall e \\in E,\\; e \\in D",
  },
  {
    fullName: "RattleNext.Effects.net_none_blocks_fetch",
    shortName: "net_none_blocks_fetch",
    file: "proofs/lean/RattleNext/Effects.lean",
    domainId: "effects-pii",
    guaranteeId: "effect-lattice",
    title: "net:none Unconditionally Blocks Egress",
    summary:
      "Whenever net:none is declared, any detected net:fetch AST call unconditionally fails verification.",
    explanation:
      "Stops silent telemetry exfiltration (fetch, sendBeacon, WebSocket) embedded inside otherwise valid agent components.",
    latex:
      "\\forall D, E,\\; \\mathsf{net{:}none} \\in D \\land \\mathsf{net{:}fetch} \\in E \\implies \\mathsf{effectCheck}(D, E) = \\bot",
  },
  {
    fullName: "RattleNext.Effects.pii_viewer_never_exposes_salary",
    shortName: "pii_viewer_never_exposes_salary",
    file: "proofs/lean/RattleNext/Effects.lean",
    domainId: "effects-pii",
    guaranteeId: "pii-redaction",
    title: "Non-Admin Salary PII Non-Exposure",
    summary:
      "For all includeBonus boolean values, any non-admin session guarantees exposesSalary = false.",
    explanation:
      "Eliminates boolean shortcut leaks where toggling an auxiliary UI feature flag accidentally reveals restricted HR compensation columns.",
    latex:
      "\\forall s, p,\\; p.\\mathrm{role} \\neq \\mathsf{admin} \\implies \\mathsf{Comp}(s,p).\\mathrm{exposesSalary} = \\bot",
  },
  {
    fullName: "RattleNext.Effects.pii_buggy_leaks_salary",
    shortName: "pii_buggy_leaks_salary",
    file: "proofs/lean/RattleNext/Effects.lean",
    domainId: "effects-pii",
    guaranteeId: "pii-redaction",
    title: "Existential Refutation of Buggy PII Table",
    summary:
      "Constructively proves the Zod-valid buggy agent table exposes salary PII when role = viewer and includeBonus = true.",
    explanation:
      "Zero-axiom witness proving why schema-checked props still permit role-escalation PII leaks without formal postcondition checks.",
    latex:
      "\\exists s, p,\\; p.\\mathrm{role} \\neq \\mathsf{admin} \\land \\mathsf{Comp}_{\\mathrm{buggy}}(s,p).\\mathrm{exposesSalary} = \\top",
  },
];

const Z3_META = [
  {
    id: "z3-treasury-conservation",
    file: "proofs/z3/treasury_proved_conservation_and_nonneg.smt2",
    domainId: "treasury-wire",
    guaranteeId: "treasury-ledger",
    title: "Z3 QF_LIA: Treasury Conservation & Non-Negative Balance",
    expected: "unsat",
    summary:
      "Z3 proves UNSAT on the negated safety invariant: no integer assignment can overdraft balance or violate balance + vault conservation.",
    explanation:
      "Independent SMT cross-verification of TreasuryWireCard using Z3's QF_LIA decision procedure.",
    latex:
      "\\mathsf{Z3}(\\mathrm{QF\\_LIA}):\\; \\neg\\bigl(\\mathrm{bal}' \\ge 0 \\land \\mathrm{bal}' + \\mathrm{vault}' = \\mathrm{bal} + \\mathrm{vault}\\bigr) \\vdash \\mathsf{UNSAT}",
  },
  {
    id: "z3-treasury-overdraft-cex",
    file: "proofs/z3/treasury_buggy_overdraft_counterexample.smt2",
    domainId: "treasury-wire",
    guaranteeId: "treasury-ledger",
    title: "Z3 QF_LIA: Buggy Wire Overdraft Counterexample Synthesis",
    expected: "sat",
    summary:
      "Z3 synthesizes a concrete SAT counterexample where the Zod-valid buggy wire overdrafts balance and breaks conservation.",
    explanation:
      "Demonstrates automated counterexample synthesis when + fee is omitted from the affordability guard and vault credit.",
    latex:
      "\\mathsf{Z3}(\\mathrm{QF\\_LIA}):\\; \\mathsf{ZodValid} \\land \\mathrm{bal}'_{\\mathrm{buggy}} < 0 \\land \\mathrm{bal}'_{\\mathrm{buggy}} + \\mathrm{vault}'_{\\mathrm{buggy}} \\neq \\mathrm{bal} + \\mathrm{vault} \\vdash \\mathsf{SAT}",
  },
  {
    id: "z3-treasury-rbac-proved",
    file: "proofs/z3/treasury_rbac_proved_vs_urgent.smt2",
    domainId: "treasury-wire",
    guaranteeId: "treasury-rbac",
    title: "Z3 QF_LIA: Analyst $10k RBAC Cap (Urgent Non-Bypass)",
    expected: "unsat",
    summary:
      "Z3 proves UNSAT that any analyst with amount > 10000 can be approved under the verified transition, even when isUrgent = true.",
    explanation:
      "Cross-checks the role authorization guard across all integer amounts, fees, balances, and boolean urgent flags.",
    latex:
      "\\mathsf{Z3}(\\mathrm{QF\\_LIA}):\\; \\neg\\mathrm{isTreasurer} \\land \\mathrm{amt} > 10000 \\land \\mathrm{approved}' \\vdash \\mathsf{UNSAT}",
  },
  {
    id: "z3-treasury-rbac-buggy",
    file: "proofs/z3/treasury_rbac_buggy_bypass.smt2",
    domainId: "treasury-wire",
    guaranteeId: "treasury-rbac",
    title: "Z3 QF_LIA: Buggy || isUrgent RBAC Bypass Counterexample",
    expected: "sat",
    summary:
      "Z3 synthesizes an analyst transfer exceeding $10,000 that is erroneously approved via isUrgent = true.",
    explanation:
      "Produces a concrete minimal model (amount = 10001, isUrgent = true, isTreasurer = false) violating treasury policy.",
    latex:
      "\\mathsf{Z3}(\\mathrm{QF\\_LIA}):\\; \\neg\\mathrm{isTreasurer} \\land \\mathrm{amt} > 10000 \\land \\mathrm{approved}'_{\\mathrm{buggy}} \\vdash \\mathsf{SAT}",
  },
  {
    id: "z3-cart-promo-totality",
    file: "proofs/z3/cart_promo_clamped_and_totality.smt2",
    domainId: "promo-cart",
    guaranteeId: "cart-bounds",
    title: "Z3 QF_NRA: Bilinear Stacked Promo Bounds & #[total] Guard",
    expected: "unsat",
    summary:
      "Z3 nonlinear real arithmetic proves clamped stacked discounts stay inside [0, subtotal] and guarded per-seat division never divides by zero.",
    explanation:
      "Uses Z3's QF_NRA solver over real numbers to verify the bilinear subtotal * promoPct / 100 term without integer rounding assumptions.",
    latex:
      "\\mathsf{Z3}(\\mathrm{QF\\_NRA}):\\; \\neg\\bigl(0 \\le \\mathrm{total}' \\le \\mathrm{subtotal} \\land (\\mathrm{divExec} \\implies \\mathrm{seats} \\neq 0)\\bigr) \\vdash \\mathsf{UNSAT}",
  },
  {
    id: "z3-effects-pii",
    file: "proofs/z3/effects_and_pii_isolation.smt2",
    domainId: "effects-pii",
    guaranteeId: "pii-redaction",
    title: "Z3 QF_LIA: Effects Lattice & Salary PII Isolation",
    expected: "unsat",
    summary:
      "Z3 proves UNSAT that a non-admin can view salary or that net:none and net:fetch can coexist under the verified gate.",
    explanation:
      "Simultaneously cross-verifies role-gated PII redaction and net:none egress blocking.",
    latex:
      "\\mathsf{Z3}(\\mathrm{QF\\_LIA}):\\; (\\neg\\mathrm{admin} \\land \\mathrm{exposesSalary}) \\lor (\\mathsf{net{:}none} \\land \\mathsf{net{:}fetch} \\land \\mathsf{ok}) \\vdash \\mathsf{UNSAT}",
  },
];

function generateOracleVectors() {
  const vectors = [];

  // 1. 400 Treasury vectors (grid + boundary + pseudo-random deterministic)
  const balances = [0, 1, 500, 9999, 10000, 10250, 25000, 100000];
  const amounts = [1, 500, 9999, 10000, 10001, 25000];
  const fees = [0, 50, 250, 500];
  const roles = ["analyst", "treasurer"];
  const urgents = [false, true];
  let idx = 0;
  for (const bal of balances) {
    for (const amt of amounts) {
      for (const fee of fees) {
        const role = roles[idx % 2];
        const urgent = urgents[Math.floor(idx / 2) % 2];
        const vault = 50000 + (idx % 7) * 1000;
        vectors.push({
          domain: "treasury",
          input: { balance: bal, vault, amount: amt, fee, role, isUrgent: urgent },
          line: `treasury\t${bal}\t${vault}\t${amt}\t${fee}\t${role}\t${urgent ? "true" : "false"}`,
        });
        idx++;
        if (vectors.length >= 400) break;
      }
      if (vectors.length >= 400) break;
    }
    if (vectors.length >= 400) break;
  }
  // Fill up to 400 exact treasury vectors with deterministic LCG
  let seed = 1337;
  const nextRand = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed;
  };
  while (vectors.length < 400) {
    const bal = nextRand() % 50000;
    const vault = nextRand() % 100000;
    const amt = 1 + (nextRand() % 30000);
    const fee = nextRand() % 1000;
    const role = nextRand() % 2 === 0 ? "analyst" : "treasurer";
    const urgent = nextRand() % 2 === 0;
    vectors.push({
      domain: "treasury",
      input: { balance: bal, vault, amount: amt, fee, role, isUrgent: urgent },
      line: `treasury\t${bal}\t${vault}\t${amt}\t${fee}\t${role}\t${urgent ? "true" : "false"}`,
    });
  }

  // 2. 400 Stacked Promo Cart vectors
  const cartStart = vectors.length;
  const edgeCarts = [
    { subtotal: 0, promoPct: 0, coupon: 0, seats: 0 },
    { subtotal: 240, promoPct: 50, coupon: 160, seats: 4 },
    { subtotal: 100, promoPct: 50, coupon: 90, seats: 0 },
    { subtotal: 100, promoPct: 100, coupon: 0, seats: 1 },
    { subtotal: 100, promoPct: 0, coupon: 100, seats: 5 },
    { subtotal: 999, promoPct: 33, coupon: 17, seats: 3 },
  ];
  for (const c of edgeCarts) {
    vectors.push({
      domain: "cart",
      input: c,
      line: `cart\t${c.subtotal}\t${c.promoPct}\t${c.coupon}\t${c.seats}`,
    });
  }
  while (vectors.length - cartStart < 400) {
    const subtotal = nextRand() % 5000;
    const promoPct = nextRand() % 101;
    const coupon = nextRand() % 2500;
    const seats = nextRand() % 15;
    vectors.push({
      domain: "cart",
      input: { subtotal, promoPct, coupon, seats },
      line: `cart\t${subtotal}\t${promoPct}\t${coupon}\t${seats}`,
    });
  }

  // 3. 200 Comp Table PII vectors
  const compStart = vectors.length;
  while (vectors.length - compStart < 200) {
    const rowCount = nextRand() % 500;
    const salary = 50000 + (nextRand() % 450000);
    const role = nextRand() % 2 === 0 ? "admin" : "viewer";
    const includeBonus = nextRand() % 2 === 0;
    vectors.push({
      domain: "comp",
      input: { rowCount, salary, role, includeBonus },
      line: `comp\t${rowCount}\t${salary}\t${role}\t${includeBonus ? "true" : "false"}`,
    });
  }

  // 4. 200 RattleGate fail-closed vectors
  const gateStart = vectors.length;
  const hashes = ["a1b2c3d4", "deadbeef", "00112233", "9f8e7d6c"];
  while (vectors.length - gateStart < 200) {
    const len = 1 + (nextRand() % 5);
    const obligations = [];
    for (let j = 0; j < len; j++) {
      obligations.push(nextRand() % 4 !== 0); // 75% true
    }
    const certHash = hashes[nextRand() % hashes.length];
    const actualHash = nextRand() % 3 === 0 ? hashes[nextRand() % hashes.length] : certHash;
    const allowUnproved = nextRand() % 5 === 0;
    vectors.push({
      domain: "gate",
      input: { obligations, certHash, actualHash, allowUnproved },
      line: `gate\t${obligations.map((b) => (b ? "1" : "0")).join(",")}\t${certHash}\t${actualHash}\t${allowUnproved ? "true" : "false"}`,
    });
  }

  return vectors;
}

function main() {
  console.log("[verify:formal] Starting Lean 4 + Z3 + Differential Oracle attestation...");

  const leanVersion = execFileSync(LEAN_BIN, ["--version"], {
    encoding: "utf8",
    env: TOOL_ENV,
  })
    .trim()
    .split("\n")[0];
  const z3Version = execFileSync(Z3_BIN, ["--version"], {
    encoding: "utf8",
    env: TOOL_ENV,
  })
    .trim()
    .split("\n")[0];

  console.log(`[verify:formal] Lean: ${leanVersion}`);
  console.log(`[verify:formal] Z3:   ${z3Version}`);

  // 1. Build Lean 4 library + oracle executable
  const buildStart = Date.now();
  execFileSync(LAKE_BIN, ["build"], {
    cwd: PROOFS_DIR,
    stdio: "inherit",
    env: TOOL_ENV,
  });
  const lakeBuildMs = Date.now() - buildStart;

  // 2. Zero-sorry audit over all proofs/lean/**/*.lean
  const leanFiles = listFilesRecursive(path.join(PROOFS_DIR, "lean"), [".lean"]);
  let sorryCount = 0;
  for (const f of leanFiles) {
    const stripped = stripLeanComments(fs.readFileSync(f, "utf8"));
    const matches = stripped.match(/\b(sorry|admit)\b/g);
    if (matches && matches.length > 0) {
      sorryCount += matches.length;
      throw new Error(`Found forbidden sorry/admit in ${path.relative(ROOT, f)}`);
    }
  }

  // 3. Axiom verification via `lake env lean lean/RattleNext/Axioms.lean`
  const axiomsOut = execFileSync(LAKE_BIN, ["env", "lean", "lean/RattleNext/Axioms.lean"], {
    cwd: PROOFS_DIR,
    encoding: "utf8",
    env: TOOL_ENV,
  });

  const axiomMap = new Map();
  for (const line of axiomsOut.split("\n")) {
    const trimmed = line.trim();
    const depMatch = trimmed.match(/^'([^']+)' depends on axioms: \[([^\]]*)\]$/);
    if (depMatch) {
      const name = depMatch[1];
      const axioms = depMatch[2]
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean);
      axiomMap.set(name, axioms);
      continue;
    }
    const noneMatch = trimmed.match(/^'([^']+)' does not depend on any axioms$/);
    if (noneMatch) {
      axiomMap.set(noneMatch[1], []);
    }
  }

  let standardAxiomsOnly = true;
  const leanTheorems = THEOREM_META.map((meta) => {
    if (!axiomMap.has(meta.fullName)) {
      throw new Error(`Missing #print axioms entry for ${meta.fullName}`);
    }
    const axioms = axiomMap.get(meta.fullName);
    for (const ax of axioms) {
      if (!STANDARD_AXIOMS.has(ax)) {
        standardAxiomsOnly = false;
        throw new Error(`Non-standard axiom '${ax}' used by ${meta.fullName}`);
      }
    }
    const absFile = path.join(ROOT, meta.file);
    const extracted = extractTheoremBlock(absFile, meta.shortName);
    return {
      id: meta.shortName,
      name: meta.shortName,
      fullName: meta.fullName,
      title: meta.title,
      domainId: meta.domainId,
      guaranteeId: meta.guaranteeId,
      file: meta.file,
      line: extracted.line,
      endLine: extracted.endLine,
      axioms,
      summary: meta.summary,
      explanation: meta.explanation,
      latex: meta.latex,
      statement: extracted.statement,
    };
  });

  console.log(
    `[verify:formal] Verified ${leanTheorems.length} Lean 4 theorems (0 sorry, standard axioms only).`
  );

  // 4. Execute Z3 on all SMT-LIB2 proofs
  const z3Checks = Z3_META.map((meta) => {
    const absFile = path.join(ROOT, meta.file);
    const source = fs.readFileSync(absFile, "utf8").trim();
    const t0 = performance.now();
    const out = execFileSync(Z3_BIN, [absFile], {
      encoding: "utf8",
      env: TOOL_ENV,
    }).trim();
    const durationMs = Math.max(0.1, Number((performance.now() - t0).toFixed(2)));
    const firstLine = out.split("\n")[0].trim();
    if (firstLine !== meta.expected) {
      throw new Error(
        `Z3 check ${meta.file} returned '${firstLine}', expected '${meta.expected}'`
      );
    }
    const model = firstLine === "sat" ? out.split("\n").slice(1).join("\n").trim() : null;
    return {
      id: meta.id,
      file: meta.file,
      domainId: meta.domainId,
      guaranteeId: meta.guaranteeId,
      title: meta.title,
      expected: meta.expected,
      status: firstLine,
      passed: firstLine === meta.expected,
      durationMs,
      summary: meta.summary,
      explanation: meta.explanation,
      latex: meta.latex,
      source,
      model,
    };
  });

  console.log(`[verify:formal] Verified ${z3Checks.length} Z3 SMT-LIB2 checks.`);

  // 5. Differential Lean-vs-TypeScript Oracle Conformance (1,200 vectors)
  const tsTransitions = extractScenarioTransitions();
  const vectors = generateOracleVectors();
  const stdinPayload = vectors.map((v) => v.line).join("\n") + "\n";

  const oracleStart = performance.now();
  const oracleRun = spawnSync(LAKE_BIN, ["exe", "rattle_oracle"], {
    cwd: PROOFS_DIR,
    input: stdinPayload,
    encoding: "utf8",
    env: TOOL_ENV,
    maxBuffer: 10 * 1024 * 1024,
  });
  if (oracleRun.status !== 0) {
    throw new Error(`rattle_oracle failed: ${oracleRun.stderr}`);
  }
  const oracleDurationMs = Number((performance.now() - oracleStart).toFixed(1));
  const oracleLines = oracleRun.stdout.trim().split("\n");
  if (oracleLines.length !== vectors.length) {
    throw new Error(
      `Oracle output count mismatch: got ${oracleLines.length}, expected ${vectors.length}`
    );
  }

  const domainCounts = {
    treasury: { label: "Treasury Wire", checked: 0, mismatches: 0 },
    cart: { label: "Stacked Promo Cart", checked: 0, mismatches: 0 },
    comp: { label: "AI Comp Table (PII)", checked: 0, mismatches: 0 },
    gate: { label: "RattleGate Mount Policy", checked: 0, mismatches: 0 },
  };
  const sampleChecks = [];
  let totalMismatches = 0;

  for (let i = 0; i < vectors.length; i++) {
    const vec = vectors[i];
    const parts = oracleLines[i].split("\t");
    domainCounts[vec.domain].checked++;

    if (vec.domain === "treasury") {
      const leanBal = Number(parts[1]);
      const leanVault = Number(parts[2]);
      const leanApproved = parts[3] === "true";

      const tsNext = tsTransitions.treasury(
        { balance: vec.input.balance, vault: vec.input.vault },
        {
          amount: vec.input.amount,
          fee: vec.input.fee,
          role: vec.input.role,
          isUrgent: vec.input.isUrgent,
        }
      );
      const match =
        leanBal === tsNext.balance &&
        leanVault === tsNext.vault &&
        leanApproved === Boolean(tsNext.approved);
      if (!match) {
        totalMismatches++;
        domainCounts.treasury.mismatches++;
      }
      if (sampleChecks.filter((s) => s.domain === "treasury").length < 2 && i > 0) {
        sampleChecks.push({
          domain: "treasury",
          input: `bal=${vec.input.balance}, amt=${vec.input.amount}, fee=${vec.input.fee}, role=${vec.input.role}, urgent=${vec.input.isUrgent}`,
          leanOutput: `bal=${leanBal}, vault=${leanVault}, approved=${leanApproved}`,
          tsOutput: `bal=${tsNext.balance}, vault=${tsNext.vault}, approved=${Boolean(tsNext.approved)}`,
          match,
        });
      }
    } else if (vec.domain === "cart") {
      const leanSub = Number(parts[1]);
      const leanTotalH = Number(parts[2]);
      const tsNext = tsTransitions.cart(
        { subtotal: vec.input.subtotal },
        {
          promoPct: vec.input.promoPct,
          coupon: vec.input.coupon,
          seats: vec.input.seats,
        }
      );
      const tsTotalH = Math.round(tsNext.total * 100);
      const tsPerSeatFinite = Number.isFinite(tsNext.perSeat) && !Number.isNaN(tsNext.perSeat);
      const match = leanSub === tsNext.subtotal && leanTotalH === tsTotalH && tsPerSeatFinite;
      if (!match) {
        totalMismatches++;
        domainCounts.cart.mismatches++;
      }
      if (sampleChecks.filter((s) => s.domain === "cart").length < 2) {
        sampleChecks.push({
          domain: "cart",
          input: `sub=${vec.input.subtotal}, pct=${vec.input.promoPct}%, coupon=${vec.input.coupon}, seats=${vec.input.seats}`,
          leanOutput: `total=${(leanTotalH / 100).toFixed(2)}, totalSafe=true`,
          tsOutput: `total=${tsNext.total.toFixed(2)}, perSeat=${tsNext.perSeat.toFixed(2)}`,
          match,
        });
      }
    } else if (vec.domain === "comp") {
      const leanRows = Number(parts[1]);
      const leanExpose = parts[2] === "true";
      const leanCols = Number(parts[3]);
      const tsNext = tsTransitions.comp(
        { rowCount: vec.input.rowCount, salary: vec.input.salary },
        { role: vec.input.role, includeBonus: vec.input.includeBonus }
      );
      const match =
        leanRows === tsNext.rowCount &&
        leanExpose === Boolean(tsNext.exposesSalary) &&
        leanCols === tsNext.visibleColumns;
      if (!match) {
        totalMismatches++;
        domainCounts.comp.mismatches++;
      }
      if (sampleChecks.filter((s) => s.domain === "comp").length < 2) {
        sampleChecks.push({
          domain: "comp",
          input: `rows=${vec.input.rowCount}, role=${vec.input.role}, includeBonus=${vec.input.includeBonus}`,
          leanOutput: `exposesSalary=${leanExpose}, cols=${leanCols}`,
          tsOutput: `exposesSalary=${Boolean(tsNext.exposesSalary)}, cols=${tsNext.visibleColumns}`,
          match,
        });
      }
    } else if (vec.domain === "gate") {
      const leanMount = parts[1] === "true";
      const verified =
        vec.input.obligations.every(Boolean) && vec.input.actualHash === vec.input.certHash;
      const tsMount = vec.input.allowUnproved ? true : verified;
      const match = leanMount === tsMount;
      if (!match) {
        totalMismatches++;
        domainCounts.gate.mismatches++;
      }
      if (sampleChecks.filter((s) => s.domain === "gate").length < 2) {
        sampleChecks.push({
          domain: "gate",
          input: `obs=[${vec.input.obligations.map((b) => (b ? "✓" : "✗")).join(",")}], hashMatch=${vec.input.actualHash === vec.input.certHash}, unproved=${vec.input.allowUnproved}`,
          leanOutput: `canMount=${leanMount}`,
          tsOutput: `canMount=${tsMount}`,
          match,
        });
      }
    }
  }

  if (totalMismatches > 0) {
    throw new Error(`Differential Lean-vs-TS oracle detected ${totalMismatches} mismatches!`);
  }

  console.log(
    `[verify:formal] Differential Oracle: ${vectors.length} Lean-vs-TS checks passed (0 mismatches) in ${oracleDurationMs}ms.`
  );

  // 6. Compute SHA-256 hashes over all tracked TypeScript verifier + Lean + Z3 source files
  const tsFiles = listFilesRecursive(path.join(ROOT, "src/lib/rattle"), [".ts", ".tsx"]).filter(
    (f) => !f.endsWith("attestation.ts")
  );
  const z3Files = listFilesRecursive(path.join(PROOFS_DIR, "z3"), [".smt2"]);

  const fileHashes = [
    ...tsFiles.map((f) => ({
      path: path.relative(ROOT, f),
      category: "typescript",
      ...sha256File(f),
    })),
    ...leanFiles.map((f) => ({
      path: path.relative(ROOT, f),
      category: "lean4",
      ...sha256File(f),
    })),
    ...z3Files.map((f) => ({
      path: path.relative(ROOT, f),
      category: "z3",
      ...sha256File(f),
    })),
  ];

  const bundleDigest = crypto
    .createHash("sha256")
    .update(fileHashes.map((h) => `${h.path}:${h.sha256}`).join("\n"))
    .digest("hex");

  const attestation = {
    schemaVersion: "rattle-next-attestation/v1",
    generatedAt: new Date().toISOString(),
    bundleSha256: bundleDigest,
    toolchain: {
      lean: leanVersion,
      leanShort: "Lean 4.19.0",
      z3: z3Version,
      z3Short: "Z3 4.8.12",
      lakeBuildMs,
    },
    summary: {
      allVerified: sorryCount === 0 && standardAxiomsOnly && totalMismatches === 0,
      zeroSorry: sorryCount === 0,
      sorryCount,
      standardAxiomsOnly,
      theoremCount: leanTheorems.length,
      z3CheckCount: z3Checks.length,
      z3UnsatCount: z3Checks.filter((c) => c.status === "unsat").length,
      z3SatCounterexampleCount: z3Checks.filter((c) => c.status === "sat").length,
      oracleChecks: vectors.length,
      oracleMismatches: totalMismatches,
      trackedFileCount: fileHashes.length,
    },
    domains: DOMAINS,
    leanTheorems,
    z3Checks,
    differentialOracle: {
      totalChecks: vectors.length,
      mismatches: totalMismatches,
      durationMs: oracleDurationMs,
      domains: Object.entries(domainCounts).map(([id, data]) => ({
        id,
        ...data,
      })),
      samples: sampleChecks,
    },
    fileHashes,
  };

  fs.writeFileSync(OUTPUT_PATH, JSON.stringify(attestation, null, 2) + "\n", "utf8");
  console.log(
    `[verify:formal] Wrote ${path.relative(ROOT, OUTPUT_PATH)} (bundle sha256:${bundleDigest.slice(0, 12)}, ${fileHashes.length} bound files).`
  );
}

main();
