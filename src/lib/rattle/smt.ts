/**
 * Exact Rational (BigInt) Linear Arithmetic & Factored Bilinear SMT Solver.
 *
 * Uses Fourier-Motzkin elimination with strict/non-strict inequality tracking
 * for linear systems, and exact algebraic sign-quadrant decomposition for
 * bilinear products (e.g., subtotal * (1 - promoPct / 100)).
 */

export interface Rat {
  n: bigint;
  d: bigint; // always > 0
}

function absBig(a: bigint): bigint {
  return a < 0n ? -a : a;
}

function gcdBig(a: bigint, b: bigint): bigint {
  let x = absBig(a);
  let y = absBig(b);
  while (y !== 0n) {
    const t = x % y;
    x = y;
    y = t;
  }
  return x === 0n ? 1n : x;
}

export function rat(n: bigint | number, d: bigint | number = 1n): Rat {
  if (typeof n === "number" && !Number.isInteger(n)) {
    const scale = 1_000_000;
    return rat(BigInt(Math.round(n * scale)), BigInt(scale));
  }
  if (typeof d === "number" && !Number.isInteger(d)) {
    const scale = 1_000_000;
    return rat(BigInt(Math.round(Number(n) * scale)), BigInt(Math.round(d * scale)));
  }
  let num = typeof n === "bigint" ? n : BigInt(n);
  let den = typeof d === "bigint" ? d : BigInt(d);
  if (den === 0n) throw new Error("Rational division by zero");
  if (den < 0n) {
    num = -num;
    den = -den;
  }
  if (num === 0n) return { n: 0n, d: 1n };
  const g = gcdBig(num, den);
  return { n: num / g, d: den / g };
}

export const RAT_ZERO: Rat = { n: 0n, d: 1n };
export const RAT_ONE: Rat = { n: 1n, d: 1n };

export function ratAdd(a: Rat, b: Rat): Rat {
  return rat(a.n * b.d + b.n * a.d, a.d * b.d);
}

export function ratSub(a: Rat, b: Rat): Rat {
  return rat(a.n * b.d - b.n * a.d, a.d * b.d);
}

export function ratMul(a: Rat, b: Rat): Rat {
  return rat(a.n * b.n, a.d * b.d);
}

export function ratDiv(a: Rat, b: Rat): Rat {
  if (b.n === 0n) throw new Error("Rational division by zero");
  return rat(a.n * b.d, a.d * b.n);
}

export function ratNeg(a: Rat): Rat {
  return { n: -a.n, d: a.d };
}

export function ratCmp(a: Rat, b: Rat): -1 | 0 | 1 {
  const lhs = a.n * b.d;
  const rhs = b.n * a.d;
  if (lhs < rhs) return -1;
  if (lhs > rhs) return 1;
  return 0;
}

export function ratIsZero(a: Rat): boolean {
  return a.n === 0n;
}

export function ratToNumber(a: Rat): number {
  const whole = a.n / a.d;
  const rem = a.n % a.d;
  return Number(whole) + Number(rem) / Number(a.d);
}

export function ratToString(a: Rat): string {
  return a.d === 1n ? a.n.toString() : `${a.n.toString()}/${a.d.toString()}`;
}

/**
 * Linear inequality: sum(coeffs[v] * v) <= rhs  (or < rhs when strict === true)
 */
export interface LinearConstraint {
  coeffs: Map<string, Rat>;
  rhs: Rat;
  strict: boolean;
  label?: string;
}

/**
 * Linear expression: constant + sum(coeffs[v] * v)
 */
export interface LinearExpr {
  constant: Rat;
  coeffs: Map<string, Rat>;
}

/**
 * Degree <= 2 polynomial: constant + linear terms + bilinear terms (key = "v1\0v2" sorted)
 */
export interface PolyExpr {
  constant: Rat;
  linear: Map<string, Rat>;
  quad: Map<string, Rat>;
}

export function polyConst(v: Rat | number): PolyExpr {
  return {
    constant: typeof v === "number" ? rat(v) : v,
    linear: new Map(),
    quad: new Map(),
  };
}

export function polyVar(name: string): PolyExpr {
  const linear = new Map<string, Rat>();
  linear.set(name, RAT_ONE);
  return { constant: RAT_ZERO, linear, quad: new Map() };
}

export function polyAdd(a: PolyExpr, b: PolyExpr): PolyExpr {
  const linear = new Map(a.linear);
  for (const [k, v] of b.linear) {
    const sum = ratAdd(linear.get(k) ?? RAT_ZERO, v);
    if (ratIsZero(sum)) linear.delete(k);
    else linear.set(k, sum);
  }
  const quad = new Map(a.quad);
  for (const [k, v] of b.quad) {
    const sum = ratAdd(quad.get(k) ?? RAT_ZERO, v);
    if (ratIsZero(sum)) quad.delete(k);
    else quad.set(k, sum);
  }
  return { constant: ratAdd(a.constant, b.constant), linear, quad };
}

export function polyNeg(a: PolyExpr): PolyExpr {
  const linear = new Map<string, Rat>();
  for (const [k, v] of a.linear) linear.set(k, ratNeg(v));
  const quad = new Map<string, Rat>();
  for (const [k, v] of a.quad) quad.set(k, ratNeg(v));
  return { constant: ratNeg(a.constant), linear, quad };
}

export function polySub(a: PolyExpr, b: PolyExpr): PolyExpr {
  return polyAdd(a, polyNeg(b));
}

export function polyScale(a: PolyExpr, s: Rat): PolyExpr {
  if (ratIsZero(s)) return polyConst(RAT_ZERO);
  const linear = new Map<string, Rat>();
  for (const [k, v] of a.linear) linear.set(k, ratMul(v, s));
  const quad = new Map<string, Rat>();
  for (const [k, v] of a.quad) quad.set(k, ratMul(v, s));
  return { constant: ratMul(a.constant, s), linear, quad };
}

function quadKey(v1: string, v2: string): string {
  return v1 <= v2 ? `${v1}\0${v2}` : `${v2}\0${v1}`;
}

export function polyMul(a: PolyExpr, b: PolyExpr): PolyExpr | null {
  const aHasQuad = a.quad.size > 0;
  const bHasQuad = b.quad.size > 0;
  if (aHasQuad && (bHasQuad || b.linear.size > 0)) return null;
  if (bHasQuad && (aHasQuad || a.linear.size > 0)) return null;

  if (b.linear.size === 0 && !bHasQuad) return polyScale(a, b.constant);
  if (a.linear.size === 0 && !aHasQuad) return polyScale(b, a.constant);

  // Both are linear: multiply into degree-2 polynomial
  const linear = new Map<string, Rat>();
  const quad = new Map<string, Rat>();
  const constant = ratMul(a.constant, b.constant);

  for (const [k, v] of a.linear) {
    const prod = ratMul(v, b.constant);
    if (!ratIsZero(prod)) linear.set(k, ratAdd(linear.get(k) ?? RAT_ZERO, prod));
  }
  for (const [k, v] of b.linear) {
    const prod = ratMul(v, a.constant);
    if (!ratIsZero(prod)) linear.set(k, ratAdd(linear.get(k) ?? RAT_ZERO, prod));
  }
  for (const [k1, v1] of a.linear) {
    for (const [k2, v2] of b.linear) {
      const qk = quadKey(k1, k2);
      const prod = ratMul(v1, v2);
      const next = ratAdd(quad.get(qk) ?? RAT_ZERO, prod);
      if (ratIsZero(next)) quad.delete(qk);
      else quad.set(qk, next);
    }
  }
  for (const [k, v] of linear) {
    if (ratIsZero(v)) linear.delete(k);
  }
  return { constant, linear, quad };
}

export function polyIsLinear(p: PolyExpr): boolean {
  return p.quad.size === 0;
}

export function polyToLinear(p: PolyExpr): LinearExpr | null {
  if (!polyIsLinear(p)) return null;
  return { constant: p.constant, coeffs: new Map(p.linear) };
}

export function linearToConstraint(
  lhsMinusRhs: LinearExpr,
  strict: boolean,
  label?: string
): LinearConstraint {
  // sum(c_i * x_i) + constant <= 0  <=>  sum(c_i * x_i) <= -constant
  const coeffs = new Map<string, Rat>();
  for (const [k, v] of lhsMinusRhs.coeffs) {
    if (!ratIsZero(v)) coeffs.set(k, v);
  }
  return {
    coeffs,
    rhs: ratNeg(lhsMinusRhs.constant),
    strict,
    label,
  };
}

export function polyEval(p: PolyExpr, model: Record<string, Rat>): Rat {
  let acc = p.constant;
  for (const [k, v] of p.linear) {
    acc = ratAdd(acc, ratMul(v, model[k] ?? RAT_ZERO));
  }
  for (const [qk, v] of p.quad) {
    const [v1, v2] = qk.split("\0");
    acc = ratAdd(acc, ratMul(v, ratMul(model[v1] ?? RAT_ZERO, model[v2] ?? RAT_ZERO)));
  }
  return acc;
}

function constraintKey(c: LinearConstraint): string {
  const entries = [...c.coeffs.entries()]
    .filter(([, v]) => !ratIsZero(v))
    .sort((a, b) => a[0].localeCompare(b[0]));
  // Normalize by positive magnitude of first coeff (or 1) to deduplicate scaled copies
  let scale = RAT_ONE;
  if (entries.length > 0) {
    const first = entries[0][1];
    scale = { n: absBig(first.n), d: first.d };
  }
  const normCoeffs = entries
    .map(([k, v]) => `${k}:${ratToString(ratDiv(v, scale))}`)
    .join(",");
  const normRhs = ratToString(ratDiv(c.rhs, scale));
  return `${normCoeffs}|${c.strict ? "<" : "<="}|${normRhs}`;
}

function isContradiction(c: LinearConstraint): boolean {
  if (c.coeffs.size > 0) return false;
  // 0 <= rhs  or  0 < rhs
  const cmp = ratCmp(RAT_ZERO, c.rhs);
  return c.strict ? cmp >= 0 : cmp > 0;
}

function isTautology(c: LinearConstraint): boolean {
  if (c.coeffs.size > 0) return false;
  return !isContradiction(c);
}

function dedupeConstraints(list: LinearConstraint[]): LinearConstraint[] {
  const seen = new Set<string>();
  const out: LinearConstraint[] = [];
  for (const c of list) {
    if (isTautology(c)) continue;
    const key = constraintKey(c);
    if (!seen.has(key)) {
      seen.add(key);
      out.push(c);
    }
  }
  return out;
}

export interface SmtSolveResult {
  status: "SAT" | "UNSAT";
  model?: Record<string, number>;
  ratModel?: Record<string, Rat>;
  trace: string[];
}

function pickCleanValue(
  lower: { val: Rat; strict: boolean } | null,
  upper: { val: Rat; strict: boolean } | null
): Rat {
  const satisfies = (cand: Rat): boolean => {
    if (lower) {
      const c = ratCmp(cand, lower.val);
      if (lower.strict ? c <= 0 : c < 0) return false;
    }
    if (upper) {
      const c = ratCmp(cand, upper.val);
      if (upper.strict ? c >= 0 : c > 0) return false;
    }
    return true;
  };

  // Prefer realistic, intuitive integer counterexample values first
  const preferred = [
    100, 50, 25, 10, 5, 1, 0, 2, 20, 150, 200, 250, 500, 1000, 5000, 10000, 15000, 25000, 30000, 50000,
    -1, -5, -10, -50, -100,
  ];
  for (const p of preferred) {
    const r = rat(p);
    if (satisfies(r)) return r;
  }

  // Try clean integer just above lower bound
  if (lower) {
    const lowNum = ratToNumber(lower.val);
    const startInt = lower.strict ? Math.floor(lowNum) + 1 : Math.ceil(lowNum);
    for (const offset of [0, 1, 5, 10, 50, 100]) {
      const r = rat(startInt + offset);
      if (satisfies(r)) return r;
    }
  }

  // Try clean integer just below upper bound
  if (upper) {
    const highNum = ratToNumber(upper.val);
    const endInt = upper.strict ? Math.ceil(highNum) - 1 : Math.floor(highNum);
    for (const offset of [0, -1, -5, -10]) {
      const r = rat(endInt + offset);
      if (satisfies(r)) return r;
    }
  }

  // Exact rational midpoint if interval contains no integer
  if (lower && upper) {
    return ratDiv(ratAdd(lower.val, upper.val), rat(2));
  }
  if (lower) {
    return ratAdd(lower.val, RAT_ONE);
  }
  if (upper) {
    return ratSub(upper.val, RAT_ONE);
  }
  return RAT_ZERO;
}

/**
 * Exact Fourier-Motzkin elimination over Q.
 */
export function solveLinearSystem(
  rawConstraints: LinearConstraint[],
  allVars: string[]
): SmtSolveResult {
  const trace: string[] = [];
  let current = dedupeConstraints(rawConstraints);

  for (const c of current) {
    if (isContradiction(c)) {
      trace.push(`FM direct contradiction: 0 ${c.strict ? "<" : "<="} ${ratToString(c.rhs)}`);
      return { status: "UNSAT", trace };
    }
  }

  // Collect active variables present in constraints
  const activeSet = new Set<string>();
  for (const c of current) {
    for (const v of c.coeffs.keys()) activeSet.add(v);
  }
  const activeVars = allVars.filter((v) => activeSet.has(v));
  for (const v of activeSet) {
    if (!activeVars.includes(v)) activeVars.push(v);
  }

  // Store elimination stages for exact back-substitution
  const stages: Array<{ variable: string; constraints: LinearConstraint[] }> = [];

  for (const variable of activeVars) {
    stages.push({ variable, constraints: current });

    const pos: LinearConstraint[] = []; // coeff > 0  =>  x <= U
    const neg: LinearConstraint[] = []; // coeff < 0  =>  L <= x
    const zero: LinearConstraint[] = [];

    for (const c of current) {
      const coeff = c.coeffs.get(variable);
      if (!coeff || ratIsZero(coeff)) {
        zero.push(c);
      } else if (coeff.n > 0n) {
        pos.push(c);
      } else {
        neg.push(c);
      }
    }

    const next: LinearConstraint[] = [...zero];

    for (const u of pos) {
      const cu = u.coeffs.get(variable)!; // > 0
      for (const l of neg) {
        const cl = ratNeg(l.coeffs.get(variable)!); // > 0
        // Eliminate variable: cl * u + cu * l <= cl * u.rhs + cu * l.rhs
        const combined = new Map<string, Rat>();
        for (const [k, v] of u.coeffs) {
          if (k === variable) continue;
          const scaled = ratMul(v, cl);
          if (!ratIsZero(scaled)) combined.set(k, scaled);
        }
        for (const [k, v] of l.coeffs) {
          if (k === variable) continue;
          const scaled = ratMul(v, cu);
          const sum = ratAdd(combined.get(k) ?? RAT_ZERO, scaled);
          if (ratIsZero(sum)) combined.delete(k);
          else combined.set(k, sum);
        }
        const rhs = ratAdd(ratMul(u.rhs, cl), ratMul(l.rhs, cu));
        const strict = u.strict || l.strict;
        const derived: LinearConstraint = { coeffs: combined, rhs, strict };

        if (isContradiction(derived)) {
          trace.push(
            `Eliminated ${variable} (${pos.length} upper x ${neg.length} lower): derived UNSAT 0 ${strict ? "<" : "<="} ${ratToString(rhs)}`
          );
          return { status: "UNSAT", trace };
        }
        if (!isTautology(derived)) {
          next.push(derived);
        }
      }
    }

    current = dedupeConstraints(next);
    trace.push(`Eliminated ${variable} -> ${current.length} reduced inequalities`);
  }

  // All variables eliminated without contradiction -> SAT!
  // Reconstruct concrete model by exact back-substitution.
  const ratModel: Record<string, Rat> = {};
  for (const v of allVars) {
    ratModel[v] = RAT_ZERO;
  }

  for (let i = stages.length - 1; i >= 0; i--) {
    const { variable, constraints } = stages[i];
    let bestLower: { val: Rat; strict: boolean } | null = null;
    let bestUpper: { val: Rat; strict: boolean } | null = null;

    for (const c of constraints) {
      const coeff = c.coeffs.get(variable);
      if (!coeff || ratIsZero(coeff)) continue;

      let otherSum = RAT_ZERO;
      for (const [k, v] of c.coeffs) {
        if (k === variable) continue;
        otherSum = ratAdd(otherSum, ratMul(v, ratModel[k] ?? RAT_ZERO));
      }
      // coeff * x <= rhs - otherSum
      const rem = ratSub(c.rhs, otherSum);
      const bound = ratDiv(rem, coeff);

      if (coeff.n > 0n) {
        // x <= bound (or <)
        if (
          !bestUpper ||
          ratCmp(bound, bestUpper.val) < 0 ||
          (ratCmp(bound, bestUpper.val) === 0 && c.strict && !bestUpper.strict)
        ) {
          bestUpper = { val: bound, strict: c.strict };
        }
      } else {
        // x >= bound (or >)
        if (
          !bestLower ||
          ratCmp(bound, bestLower.val) > 0 ||
          (ratCmp(bound, bestLower.val) === 0 && c.strict && !bestLower.strict)
        ) {
          bestLower = { val: bound, strict: c.strict };
        }
      }
    }

    ratModel[variable] = pickCleanValue(bestLower, bestUpper);
  }

  const numModel: Record<string, number> = {};
  for (const [k, v] of Object.entries(ratModel)) {
    numModel[k] = Number(ratToNumber(v).toFixed(4));
  }

  trace.push(`SAT witness synthesized for ${activeVars.length} numeric variables`);
  return { status: "SAT", model: numModel, ratModel, trace };
}

/**
 * Attempts exact factoring of a degree-2 polynomial into A(x) * B(x)
 * when a common single variable divides all terms (e.g. subtotal * (1 - promoPct/100)).
 */
export function factorBilinear(p: PolyExpr): { factorA: LinearExpr; factorB: LinearExpr } | null {
  if (p.quad.size === 0) return null;
  if (!ratIsZero(p.constant)) return null;

  // Candidate common variables appearing in every quadratic term
  let candidates: Set<string> | null = null;
  for (const qk of p.quad.keys()) {
    const [v1, v2] = qk.split("\0");
    if (!candidates) {
      candidates = new Set([v1, v2]);
    } else {
      const next = new Set<string>();
      if (candidates.has(v1)) next.add(v1);
      if (candidates.has(v2)) next.add(v2);
      candidates = next;
    }
  }
  if (!candidates || candidates.size === 0) return null;

  for (const v of candidates) {
    // Check that all linear terms are ONLY multiples of v
    let onlyV = true;
    for (const lv of p.linear.keys()) {
      if (lv !== v) {
        onlyV = false;
        break;
      }
    }
    if (!onlyV) continue;

    // p = v * (linearCoeff(v) + sum(qCoeff(v, w) * w))
    const factorA: LinearExpr = {
      constant: RAT_ZERO,
      coeffs: new Map([[v, RAT_ONE]]),
    };
    const bCoeffs = new Map<string, Rat>();
    for (const [qk, c] of p.quad) {
      const [v1, v2] = qk.split("\0");
      const other = v1 === v ? v2 : v1;
      bCoeffs.set(other, ratAdd(bCoeffs.get(other) ?? RAT_ZERO, c));
    }
    const factorB: LinearExpr = {
      constant: p.linear.get(v) ?? RAT_ZERO,
      coeffs: bCoeffs,
    };
    return { factorA, factorB };
  }

  return null;
}

/**
 * Splits a degree-2 polynomial into (bilinearPart, pureLinearRemainder)
 * where bilinearPart can be factored as A(x)*B(x), e.g.:
 *   -(subtotal * promoPct / 100) - coupon  =>  bilinear = subtotal * (-promoPct / 100), linear = -coupon
 */
function splitFactoredBilinearAndLinear(
  p: PolyExpr
): { factorA: LinearExpr; factorB: LinearExpr; remainder: LinearExpr } | null {
  if (p.quad.size === 0) return null;
  // Find a variable v in all quad terms
  let candidates: Set<string> | null = null;
  for (const qk of p.quad.keys()) {
    const [v1, v2] = qk.split("\0");
    if (!candidates) candidates = new Set([v1, v2]);
    else {
      const next = new Set<string>();
      if (candidates.has(v1)) next.add(v1);
      if (candidates.has(v2)) next.add(v2);
      candidates = next;
    }
  }
  if (!candidates || candidates.size === 0) return null;
  const v = [...candidates][0];

  const factorA: LinearExpr = {
    constant: RAT_ZERO,
    coeffs: new Map([[v, RAT_ONE]]),
  };
  const bCoeffs = new Map<string, Rat>();
  for (const [qk, c] of p.quad) {
    const [v1, v2] = qk.split("\0");
    const other = v1 === v ? v2 : v1;
    bCoeffs.set(other, ratAdd(bCoeffs.get(other) ?? RAT_ZERO, c));
  }
  const factorB: LinearExpr = {
    constant: p.linear.get(v) ?? RAT_ZERO,
    coeffs: bCoeffs,
  };

  const remCoeffs = new Map<string, Rat>();
  for (const [k, c] of p.linear) {
    if (k !== v && !ratIsZero(c)) remCoeffs.set(k, c);
  }
  const remainder: LinearExpr = {
    constant: p.constant,
    coeffs: remCoeffs,
  };

  return { factorA, factorB, remainder };
}

function negLinear(e: LinearExpr): LinearExpr {
  const coeffs = new Map<string, Rat>();
  for (const [k, v] of e.coeffs) coeffs.set(k, ratNeg(v));
  return { constant: ratNeg(e.constant), coeffs };
}

/**
 * Checks satisfiability of `baseConstraints AND (poly < 0 | poly <= 0)`
 * Handles linear polynomials directly via Fourier-Motzkin, and degree-2
 * polynomials via exact sign-quadrant decomposition + decomposition into
 * non-negative sums!
 */
export function checkPolyLessThanZero(
  baseConstraints: LinearConstraint[],
  poly: PolyExpr,
  strict: boolean,
  allVars: string[]
): SmtSolveResult {
  const asLin = polyToLinear(poly);
  if (asLin) {
    const target = linearToConstraint(asLin, strict);
    return solveLinearSystem([...baseConstraints, target], allVars);
  }

  // Case 1: Pure factored bilinear A * B (< or <= 0)
  const factored = factorBilinear(poly);
  if (factored) {
    const { factorA, factorB } = factored;
    const quadrants: Array<[LinearConstraint, LinearConstraint]> = [
      // A > 0 AND B < 0 (or <= 0)
      [
        linearToConstraint(negLinear(factorA), true),
        linearToConstraint(factorB, strict),
      ],
      // A < 0 AND B > 0 (or >= 0)
      [
        linearToConstraint(factorA, true),
        linearToConstraint(negLinear(factorB), strict),
      ],
    ];
    if (!strict) {
      // A == 0 or B == 0 also satisfies A*B <= 0
      const zeroA = solveLinearSystem(
        [
          ...baseConstraints,
          linearToConstraint(factorA, false),
          linearToConstraint(negLinear(factorA), false),
        ],
        allVars
      );
      if (zeroA.status === "SAT") return zeroA;
      const zeroB = solveLinearSystem(
        [
          ...baseConstraints,
          linearToConstraint(factorB, false),
          linearToConstraint(negLinear(factorB), false),
        ],
        allVars
      );
      if (zeroB.status === "SAT") return zeroB;
    }

    const traces: string[] = [];
    for (const [cA, cB] of quadrants) {
      const res = solveLinearSystem([...baseConstraints, cA, cB], allVars);
      if (res.status === "SAT") {
        return {
          ...res,
          trace: [...res.trace, "Bilinear sign-quadrant SAT counterexample found"],
        };
      }
      traces.push(...res.trace);
    }
    return {
      status: "UNSAT",
      trace: [
        ...traces.slice(0, 4),
        "Bilinear sign-quadrant elimination proved UNSAT across all sign combinations",
      ],
    };
  }

  // Case 2: Sum of factored bilinear + linear remainder: A*B + R (< or <= 0)
  const split = splitFactoredBilinearAndLinear(poly);
  if (split) {
    const { factorA, factorB, remainder } = split;
    // Sufficient exact UNSAT proof: if (A*B >= 0 on all feasible states) AND (R >= 0 on all feasible states)
    // and strict=true (checking A*B + R < 0), then A*B + R >= 0 always -> UNSAT!
    if (strict) {
      const abPoly: PolyExpr = {
        constant: RAT_ZERO,
        linear: new Map<string, Rat>(
          ratIsZero(factorB.constant)
            ? []
            : ([[[...factorA.coeffs.keys()][0], factorB.constant]] as Array<[string, Rat]>)
        ),
        quad: new Map(poly.quad),
      };
      const abNegCheck = checkPolyLessThanZero(baseConstraints, abPoly, true, allVars);
      const remNegCheck = solveLinearSystem(
        [...baseConstraints, linearToConstraint(remainder, true)],
        allVars
      );
      if (abNegCheck.status === "UNSAT" && remNegCheck.status === "UNSAT") {
        return {
          status: "UNSAT",
          trace: [
            "Decomposed polynomial into non-negative bilinear term + non-negative linear term",
            "Proved A*B >= 0 (UNSAT for A*B < 0) and remainder >= 0 -> sum >= 0 Q.E.D.",
          ],
        };
      }
    }

    // Otherwise search for concrete counterexample by pinning factorA variable to positive/boundary values
    const pivotVar = [...factorA.coeffs.keys()][0];
    const pivotCandidates = [100, 1000, 10, 1, 50, 500, 0, -10];
    for (const pv of pivotCandidates) {
      const pvRat = rat(pv);
      // Substitute pivotVar = pv into poly to get an exact linear inequality!
      const pinnedCoeffs = new Map<string, Rat>(remainder.coeffs);
      let pinnedConst = ratAdd(remainder.constant, ratMul(pvRat, factorB.constant));
      for (const [k, c] of factorB.coeffs) {
        if (k === pivotVar) {
          pinnedConst = ratAdd(pinnedConst, ratMul(c, ratMul(pvRat, pvRat)));
        } else {
          const next = ratAdd(pinnedCoeffs.get(k) ?? RAT_ZERO, ratMul(c, pvRat));
          if (ratIsZero(next)) pinnedCoeffs.delete(k);
          else pinnedCoeffs.set(k, next);
        }
      }
      const eqPos: LinearConstraint = {
        coeffs: new Map([[pivotVar, RAT_ONE]]),
        rhs: pvRat,
        strict: false,
      };
      const eqNeg: LinearConstraint = {
        coeffs: new Map([[pivotVar, ratNeg(RAT_ONE)]]),
        rhs: ratNeg(pvRat),
        strict: false,
      };
      const target = linearToConstraint(
        { constant: pinnedConst, coeffs: pinnedCoeffs },
        strict
      );
      const res = solveLinearSystem([...baseConstraints, eqPos, eqNeg, target], allVars);
      if (res.status === "SAT" && res.ratModel) {
        const val = polyEval(poly, res.ratModel);
        const violated = strict ? val.n < 0n : val.n <= 0n;
        if (violated) {
          return {
            ...res,
            trace: [
              `Pinned ${pivotVar}=${pv} and solved linear slice -> exact counterexample (poly=${ratToString(val)})`,
            ],
          };
        }
      }
    }
  }

  // Conservative soundness: never falsely return UNSAT on unproved non-linear constraints
  const fallback = solveLinearSystem(baseConstraints, allVars);
  return {
    status: "SAT",
    model: fallback.model,
    ratModel: fallback.ratModel,
    trace: ["Non-linear constraint could not be algebraically proved UNSAT (soundness guard)"],
  };
}
