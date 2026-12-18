import { execFileSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { POST as generatePost } from "@/app/api/generate/route";
import { POST as provePost } from "@/app/api/prove/route";
import { isAllowedOrigin, RATE_LIMIT_MAX, resetRateLimiterForTests } from "@/lib/api-guard";
import { FORMAL_ATTESTATION } from "@/lib/rattle/attestation";
import { defineRattleComponent } from "@/lib/rattle/contract";
import { compileToMir } from "@/lib/rattle/mir";
import { verifyContract } from "@/lib/rattle/prover";
import { RATTLE_SCENARIOS } from "@/lib/rattle/scenarios";
import {
  linearToConstraint,
  polyConst,
  polySub,
  polyVar,
  rat,
  solveLinearSystem,
} from "@/lib/rattle/smt";
import { runNormalUiSdkZodCheck } from "@/lib/rattle/zod-check";

const originalVercel = process.env.VERCEL;

afterEach(() => {
  process.env.VERCEL = originalVercel;
  resetRateLimiterForTests();
});

describe("Exact Rational Fourier-Motzkin SMT Solver", () => {
  it("proves UNSAT on contradictory linear inequalities", () => {
    const c1 = linearToConstraint(
      { constant: rat(10), coeffs: new Map([["x", rat(-1)]]) },
      false
    );
    const c2 = linearToConstraint(
      { constant: rat(5), coeffs: new Map([["y", rat(-1)]]) },
      false
    );
    const c3 = linearToConstraint(
      { constant: rat(-14), coeffs: new Map([["x", rat(1)], ["y", rat(1)]]) },
      false
    );

    const res = solveLinearSystem([c1, c2, c3], ["x", "y"]);
    expect(res.status).toBe("UNSAT");
  });

  it("synthesizes an exact concrete counterexample model on SAT with strict inequality", () => {
    const res = solveLinearSystem(
      [
        linearToConstraint({ constant: rat(0), coeffs: new Map([["b", rat(-1)]]) }, false),
        linearToConstraint({ constant: rat(0), coeffs: new Map([["a", rat(-1)]]) }, true),
        linearToConstraint({ constant: rat(0), coeffs: new Map([["f", rat(-1)]]) }, false),
        linearToConstraint(
          { constant: rat(0), coeffs: new Map([["a", rat(1)], ["b", rat(-1)]]) },
          false
        ),
        linearToConstraint(
          { constant: rat(0), coeffs: new Map([["b", rat(1)], ["a", rat(-1)], ["f", rat(-1)]]) },
          true
        ),
      ],
      ["b", "a", "f"]
    );

    expect(res.status).toBe("SAT");
    expect(res.model).toBeDefined();
    const m = res.model!;
    expect(m.b).toBeGreaterThanOrEqual(0);
    expect(m.a).toBeGreaterThan(0);
    expect(m.f).toBeGreaterThanOrEqual(0);
    expect(m.a).toBeLessThanOrEqual(m.b);
    expect(m.b - m.a - m.f).toBeLessThan(0);
  });

  it("handles polynomial subtraction cleanly", () => {
    const p = polySub(polyVar("x"), polyConst(5));
    expect(p.constant.n).toBe(-5n);
    expect(p.linear.get("x")?.n).toBe(1n);
  });
});

describe("Built-In Scenarios: Normal UI SDK (Zod) vs Rattle-Next Prover", () => {
  it("Scenario 1 (TreasuryWireCard): proves verified code Q.E.D.", () => {
    const scenario = RATTLE_SCENARIOS[0];
    const cert = verifyContract(scenario.verified);
    expect(cert.verified).toBe(true);
    expect(cert.obligations.every((o) => o.status === "PROVED")).toBe(true);
    expect(cert.totalPathsAnalyzed).toBeGreaterThanOrEqual(4);
  });

  it("Scenario 1 (TreasuryWireCard): Zod PASSES while Rattle-Next catches all 4 agent bugs", () => {
    const scenario = RATTLE_SCENARIOS[0];
    const buggyContract = {
      ...scenario.verified,
      transitionSource: scenario.buggyTransitionSource,
      renderSource: scenario.buggyRenderSource,
    };

    const zod = runNormalUiSdkZodCheck(
      buggyContract,
      scenario.demoCounterexamplePayload.state,
      scenario.demoCounterexamplePayload.props
    );
    expect(zod.passed).toBe(true);

    const cert = verifyContract(buggyContract);
    expect(cert.verified).toBe(false);
    const failed = cert.obligations.filter((o) => o.status === "REFUTED");
    expect(failed.length).toBe(4);
    expect(failed.some((o) => o.clause.includes("next.balance >= 0"))).toBe(true);
    expect(failed.some((o) => o.clause.includes("next.balance + next.vault"))).toBe(true);
    expect(failed.some((o) => o.clause.includes("!next.approved"))).toBe(true);
    expect(failed.some((o) => o.kind === "effect" && o.clause.includes("net:fetch"))).toBe(true);

    const overdraftOb = failed.find((o) => o.clause.includes("next.balance >= 0"))!;
    expect(Number(overdraftOb.counterexample?.actualNext?.balance)).toBeLessThan(0);
  });

  it("Scenario 2 (ProratedCheckoutCard): proves verified bilinear discount Q.E.D. and refutes buggy version", () => {
    const scenario = RATTLE_SCENARIOS[1];
    const okCert = verifyContract(scenario.verified);
    expect(okCert.verified).toBe(true);

    const buggy = {
      ...scenario.verified,
      transitionSource: scenario.buggyTransitionSource,
      renderSource: scenario.buggyRenderSource,
    };
    const zod = runNormalUiSdkZodCheck(
      buggy,
      scenario.demoCounterexamplePayload.state,
      scenario.demoCounterexamplePayload.props
    );
    expect(zod.passed).toBe(true);

    const badCert = verifyContract(buggy);
    expect(badCert.verified).toBe(false);
    const failed = badCert.obligations.filter((o) => o.status === "REFUTED");
    expect(failed.some((o) => o.clause.includes("next.total >= 0"))).toBe(true);
    expect(failed.some((o) => o.kind === "totality")).toBe(true);
    expect(failed.some((o) => o.kind === "effect")).toBe(true);
  });

  it("Scenario 3 (CompensationTable): proves PII redaction Q.E.D. and catches viewer leak + storage write", () => {
    const scenario = RATTLE_SCENARIOS[2];
    const okCert = verifyContract(scenario.verified);
    expect(okCert.verified).toBe(true);

    const buggy = {
      ...scenario.verified,
      transitionSource: scenario.buggyTransitionSource,
      renderSource: scenario.buggyRenderSource,
    };
    const badCert = verifyContract(buggy);
    expect(badCert.verified).toBe(false);
    const failed = badCert.obligations.filter((o) => o.status === "REFUTED");
    expect(failed.some((o) => o.clause.includes("!next.exposesSalary"))).toBe(true);
    expect(failed.some((o) => o.kind === "pii")).toBe(true);
    expect(failed.some((o) => o.kind === "effect" && o.clause.includes("storage:write"))).toBe(
      true
    );
  });
});

describe("AST -> UI-MIR Lowering, Totality, Effects & Certificates", () => {
  it("lowers Math.max / Math.min into exact MIR branches and proves Q.E.D.", () => {
    const contract = defineRattleComponent({
      id: "math-clamp",
      name: "ClampDemo",
      tagline: "Math.max clamp test",
      total: true,
      effects: ["state:write", "net:none"],
      stateSchema: { balance: { type: "number", min: 0 } },
      propsSchema: { debit: { type: "number", min: 0 } },
      initialState: { balance: 100 },
      sampleProps: { debit: 150 },
      requires: ["state.balance >= 0", "props.debit >= 0"],
      ensures: ["next.balance >= 0", "next.balance <= state.balance"],
      transitionSource: `function transition(state, props) {
        const nextBal = Math.max(0, state.balance - props.debit);
        return { balance: nextBal };
      }`,
      renderSource: `function render(state) { return { balance: state.balance }; }`,
    });

    const cert = verifyContract(contract);
    expect(cert.verified).toBe(true);
  });

  it("catches reachable throw under #[total]", () => {
    const contract = defineRattleComponent({
      id: "throw-test",
      name: "ThrowDemo",
      tagline: "Totality throw check",
      total: true,
      effects: ["state:write", "net:none"],
      stateSchema: { balance: { type: "number", min: 0 } },
      propsSchema: { amount: { type: "number", min: 0 } },
      initialState: { balance: 50 },
      sampleProps: { amount: 100 },
      requires: ["state.balance >= 0", "props.amount >= 0"],
      ensures: ["next.balance >= 0"],
      transitionSource: `function transition(state, props) {
        if (props.amount > state.balance) {
          throw new Error("Insufficient funds");
        }
        return { balance: state.balance - props.amount };
      }`,
      renderSource: `function render(state) { return { balance: state.balance }; }`,
    });

    const cert = verifyContract(contract);
    expect(cert.verified).toBe(false);
    expect(cert.obligations.some((o) => o.kind === "totality" && o.status === "REFUTED")).toBe(
      true
    );
  });

  it("detects sneaky document.cookie, eval, and WebSocket side effects in AST", () => {
    const mir = compileToMir(
      `function transition(state, props) {
        document.cookie = "sid=123";
        eval("1+1");
        new WebSocket("wss://leak.ext");
        return { x: state.x };
      }`,
      ""
    );
    const caps = mir.transition.detectedEffects.map((e) => e.capability);
    expect(caps).toContain("dom:cookie");
    expect(caps).toContain("eval:unsafe");
    expect(caps).toContain("net:fetch");
  });

  it("produces deterministic SHA-256 certificates that change on source mutation", () => {
    const scenario = RATTLE_SCENARIOS[0];
    const c1 = verifyContract(scenario.verified);
    const c2 = verifyContract(scenario.verified);
    const c3 = verifyContract({
      ...scenario.verified,
      transitionSource: scenario.buggyTransitionSource,
    });
    expect(c1.sha256).toHaveLength(64);
    expect(c1.sha256).toBe(c2.sha256);
    expect(c1.sha256).not.toBe(c3.sha256);
  });

  it("CLI rattle-check exits 0 on verified contracts and 1 on --bug", () => {
    const root = path.resolve(__dirname, "..");
    const tsxBin = path.join(root, "node_modules/.bin/tsx");
    const cliFile = path.join(root, "cli/rattle-check.ts");

    const okOut = execFileSync(tsxBin, [cliFile], { cwd: root, encoding: "utf8" });
    expect(okOut).toContain("ALL COMPONENTS Q.E.D. VERIFIED");

    let exitCode = 0;
    try {
      execFileSync(tsxBin, [cliFile, "--bug"], { cwd: root, encoding: "utf8" });
    } catch (err) {
      exitCode = (err as { status?: number }).status ?? 1;
    }
    expect(exitCode).toBe(1);
  });
});

describe("API Hardening (/api/prove & /api/generate)", () => {
  it("returns HTTP 403 on external Origin and missing Origin when VERCEL=1", async () => {
    process.env.VERCEL = "1";

    const extReq = new Request("https://rattle-next.vercel.app/api/prove", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: "https://evil-attacker.example",
      },
      body: JSON.stringify({ transitionSource: "function transition(s){return s;}" }),
    });
    const extRes = await provePost(extReq);
    expect(extRes.status).toBe(403);

    const noOriginReq = new Request("https://rattle-next.vercel.app/api/prove", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ transitionSource: "function transition(s){return s;}" }),
    });
    const noOriginRes = await provePost(noOriginReq);
    expect(noOriginRes.status).toBe(403);

    const noOriginGen = new Request("https://rattle-next.vercel.app/api/generate", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ prompt: "Escrow widget" }),
    });
    expect((await generatePost(noOriginGen)).status).toBe(403);
  });

  it("allows same-origin rattle-next*.vercel.app when VERCEL=1", () => {
    process.env.VERCEL = "1";
    const prodReq = new Request("https://rattle-next.vercel.app/api/prove", {
      method: "POST",
      headers: { Origin: "https://rattle-next.vercel.app" },
    });
    const previewReq = new Request("https://rattle-next-git-main.vercel.app/api/prove", {
      method: "POST",
      headers: { Origin: "https://rattle-next-git-main.vercel.app" },
    });
    expect(isAllowedOrigin(prodReq)).toBe(true);
    expect(isAllowedOrigin(previewReq)).toBe(true);
  });

  it("enforces per-IP 15 req/min sliding-window rate limit with HTTP 429", async () => {
    process.env.VERCEL = "0";
    resetRateLimiterForTests();

    let lastStatus = 200;
    for (let i = 0; i < RATE_LIMIT_MAX + 1; i++) {
      const req = new Request("http://localhost:3000/api/prove", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-forwarded-for": "203.0.113.42",
        },
        body: JSON.stringify({
          contractId: "treasury-wire",
          transitionSource: "function transition(s){return s;}",
        }),
      });
      const res = await provePost(req);
      lastStatus = res.status;
      if (i < RATE_LIMIT_MAX) {
        expect(res.status).toBe(200);
      }
    }
    expect(lastStatus).toBe(429);
  });
});

describe("Machine-Checked Lean 4.19.0 + Z3 4.8.12 Formal Attestation Integrity", () => {
  const ALLOWED_AXIOMS = new Set(["propext", "Quot.sound", "Classical.choice"]);
  const root = path.resolve(__dirname, "..");

  it("attests zero sorry, standard axioms only, and >= 16 Lean 4 theorems", () => {
    expect(FORMAL_ATTESTATION.summary.allVerified).toBe(true);
    expect(FORMAL_ATTESTATION.summary.zeroSorry).toBe(true);
    expect(FORMAL_ATTESTATION.summary.sorryCount).toBe(0);
    expect(FORMAL_ATTESTATION.summary.standardAxiomsOnly).toBe(true);
    expect(FORMAL_ATTESTATION.leanTheorems.length).toBeGreaterThanOrEqual(16);

    for (const thm of FORMAL_ATTESTATION.leanTheorems) {
      expect(thm.latex.length).toBeGreaterThan(5);
      expect(thm.statement).toContain(`theorem ${thm.name}`);
      expect(thm.line).toBeGreaterThan(0);
      for (const ax of thm.axioms) {
        expect(ALLOWED_AXIOMS.has(ax)).toBe(true);
      }
    }
  });

  it("attests >= 4 passing Z3 SMT-LIB2 checks with both UNSAT proofs and SAT witnesses", () => {
    expect(FORMAL_ATTESTATION.z3Checks.length).toBeGreaterThanOrEqual(4);
    expect(FORMAL_ATTESTATION.z3Checks.every((c) => c.passed && c.status === c.expected)).toBe(
      true
    );
    expect(FORMAL_ATTESTATION.summary.z3UnsatCount).toBeGreaterThanOrEqual(4);
    expect(FORMAL_ATTESTATION.summary.z3SatCounterexampleCount).toBeGreaterThanOrEqual(2);
  });

  it("attests >= 1,000 differential Lean-vs-TypeScript oracle checks with 0 mismatches", () => {
    expect(FORMAL_ATTESTATION.differentialOracle.totalChecks).toBeGreaterThanOrEqual(1000);
    expect(FORMAL_ATTESTATION.differentialOracle.mismatches).toBe(0);
    expect(FORMAL_ATTESTATION.differentialOracle.domains.length).toBe(4);
    for (const d of FORMAL_ATTESTATION.differentialOracle.domains) {
      expect(d.checked).toBeGreaterThan(0);
      expect(d.mismatches).toBe(0);
    }
  });

  it("matches live SHA-256 hashes on disk for every bound TS, Lean 4, and Z3 file", () => {
    expect(FORMAL_ATTESTATION.fileHashes.length).toBeGreaterThanOrEqual(15);
    for (const entry of FORMAL_ATTESTATION.fileHashes) {
      const absPath = path.join(root, entry.path);
      expect(fs.existsSync(absPath)).toBe(true);
      const buf = fs.readFileSync(absPath);
      const actualSha = crypto.createHash("sha256").update(buf).digest("hex");
      expect(actualSha).toBe(entry.sha256);
    }
  });

  it("contains zero sorry/admit tokens across all Lean 4 source files on disk", () => {
    const leanEntries = FORMAL_ATTESTATION.fileHashes.filter((h) => h.category === "lean4");
    expect(leanEntries.length).toBeGreaterThanOrEqual(4);
    for (const entry of leanEntries) {
      const src = fs.readFileSync(path.join(root, entry.path), "utf8");
      const stripped = src.replace(/\/-[\s\S]*?-\//g, "").replace(/--[^\n]*/g, "");
      expect(stripped).not.toMatch(/\b(sorry|admit)\b/);
    }
  });
});
