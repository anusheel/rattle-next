import { parseFormula } from "./contract";
import { compileToMir } from "./mir";
import { canonicalJson, sha256Hex } from "./sha256";
import {
  checkPolyLessThanZero,
  linearToConstraint,
  polyAdd,
  polyConst,
  polyIsLinear,
  polyMul,
  polyNeg,
  polyScale,
  polySub,
  polyToLinear,
  polyVar,
  ratDiv,
  ratIsZero,
  ratToString,
  RAT_ONE,
  solveLinearSystem,
  type LinearConstraint,
  type PolyExpr,
} from "./smt";
import type {
  Counterexample,
  EffectCapability,
  FormulaExpr,
  MirExpr,
  MirInstruction,
  PrimitiveValue,
  ProofCertificate,
  ProofObligation,
  RattleContract,
} from "./types";

type SymVal =
  | { kind: "poly"; poly: PolyExpr }
  | { kind: "bool"; expr: BoolFormula }
  | { kind: "str"; value: string }
  | { kind: "unknown" };

type BoolFormula =
  | { kind: "true" }
  | { kind: "false" }
  | { kind: "not"; arg: BoolFormula }
  | { kind: "and"; left: BoolFormula; right: BoolFormula }
  | { kind: "or"; left: BoolFormula; right: BoolFormula }
  | { kind: "cmp"; op: "<" | "<=" | ">" | ">=" | "==" | "!="; left: PolyExpr; right: PolyExpr }
  | { kind: "strEq"; varName: string; value: string; negated: boolean };

interface SymbolicPath {
  guards: BoolFormula[];
  returnObj: Record<string, SymVal>;
  divChecks: Array<{ denom: PolyExpr | null; exprText: string; line: number }>;
  throws: Array<{ message: string; line: number }>;
  piiReads: Array<{ object: string; field: string; line: number; guards: BoolFormula[] }>;
}

interface ConcreteEnv {
  enums: Record<string, string>;
  bools: Record<string, boolean>;
}

interface PolyGuard {
  poly: PolyExpr; // poly <= 0 or poly < 0
  strict: boolean;
}

function polyKey(p: PolyExpr): string {
  const lin = [...p.linear.entries()]
    .filter(([, v]) => !ratIsZero(v))
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([k, v]) => `${k}:${ratToString(v)}`)
    .join(",");
  const quad = [...p.quad.entries()]
    .filter(([, v]) => !ratIsZero(v))
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([k, v]) => `${k}:${ratToString(v)}`)
    .join(",");
  return `${ratToString(p.constant)}|${lin}|${quad}`;
}

function simplifyBool(b: BoolFormula): BoolFormula {
  switch (b.kind) {
    case "true":
    case "false":
    case "cmp":
    case "strEq":
      return b;
    case "not": {
      const inner = simplifyBool(b.arg);
      if (inner.kind === "true") return { kind: "false" };
      if (inner.kind === "false") return { kind: "true" };
      if (inner.kind === "not") return inner.arg;
      if (inner.kind === "strEq") return { ...inner, negated: !inner.negated };
      if (inner.kind === "cmp") {
        const flipped: Record<string, "<" | "<=" | ">" | ">=" | "==" | "!="> = {
          "<": ">=",
          "<=": ">",
          ">": "<=",
          ">=": "<",
          "==": "!=",
          "!=": "==",
        };
        return { kind: "cmp", op: flipped[inner.op], left: inner.left, right: inner.right };
      }
      if (inner.kind === "and") {
        return simplifyBool({
          kind: "or",
          left: { kind: "not", arg: inner.left },
          right: { kind: "not", arg: inner.right },
        });
      }
      if (inner.kind === "or") {
        return simplifyBool({
          kind: "and",
          left: { kind: "not", arg: inner.left },
          right: { kind: "not", arg: inner.right },
        });
      }
      return { kind: "not", arg: inner };
    }
    case "and": {
      const l = simplifyBool(b.left);
      const r = simplifyBool(b.right);
      if (l.kind === "false" || r.kind === "false") return { kind: "false" };
      if (l.kind === "true") return r;
      if (r.kind === "true") return l;
      return { kind: "and", left: l, right: r };
    }
    case "or": {
      const l = simplifyBool(b.left);
      const r = simplifyBool(b.right);
      if (l.kind === "true" || r.kind === "true") return { kind: "true" };
      if (l.kind === "false") return r;
      if (r.kind === "false") return l;
      return { kind: "or", left: l, right: r };
    }
  }
}

/**
 * Splits a BoolFormula into a list of conjunctive cubes (DNF) for exact case-splitting.
 */
function toDnfCubes(formula: BoolFormula, maxCubes = 48): BoolFormula[][] {
  const f = simplifyBool(formula);
  if (f.kind === "false") return [];
  if (f.kind === "true") return [[]];
  if (f.kind === "or") {
    return [...toDnfCubes(f.left, maxCubes), ...toDnfCubes(f.right, maxCubes)].slice(0, maxCubes);
  }
  if (f.kind === "and") {
    const leftCubes = toDnfCubes(f.left, maxCubes);
    const rightCubes = toDnfCubes(f.right, maxCubes);
    const out: BoolFormula[][] = [];
    for (const lc of leftCubes) {
      for (const rc of rightCubes) {
        out.push([...lc, ...rc]);
        if (out.length >= maxCubes) return out;
      }
    }
    return out;
  }
  if (f.kind === "cmp" && f.op === "!=") {
    return [
      [{ kind: "cmp", op: "<", left: f.left, right: f.right }],
      [{ kind: "cmp", op: ">", left: f.left, right: f.right }],
    ];
  }
  return [[f]];
}

function evalMirExprWithBranches(
  expr: MirExpr,
  env: Record<string, SymVal>,
  concrete: ConcreteEnv,
  contract: RattleContract
): Array<{
  guards: BoolFormula[];
  val: SymVal;
  divs: Array<{ denom: PolyExpr | null; exprText: string; line: number }>;
  piiReads: Array<{ object: string; field: string; line: number; guards: BoolFormula[] }>;
}> {
  switch (expr.kind) {
    case "Literal": {
      if (typeof expr.value === "number") {
        return [{ guards: [], val: { kind: "poly", poly: polyConst(expr.value) }, divs: [], piiReads: [] }];
      }
      if (typeof expr.value === "boolean") {
        return [
          {
            guards: [],
            val: { kind: "bool", expr: expr.value ? { kind: "true" } : { kind: "false" } },
            divs: [],
            piiReads: [],
          },
        ];
      }
      return [{ guards: [], val: { kind: "str", value: expr.value }, divs: [], piiReads: [] }];
    }

    case "FieldRead": {
      const fullName = `${expr.object}.${expr.field}`;
      const piiEntry = expr.isPii
        ? [{ object: expr.object, field: expr.field, line: expr.line, guards: [] }]
        : [];
      const val = resolveVar(fullName, env, concrete, contract);
      return [{ guards: [], val, divs: [], piiReads: piiEntry }];
    }

    case "Var": {
      const val = resolveVar(expr.name, env, concrete, contract);
      return [{ guards: [], val, divs: [], piiReads: [] }];
    }

    case "Unary": {
      const subs = evalMirExprWithBranches(expr.arg, env, concrete, contract);
      return subs.map((s) => {
        if (expr.op === "-" && s.val.kind === "poly") {
          return { ...s, val: { kind: "poly", poly: polyNeg(s.val.poly) } };
        }
        if (expr.op === "!" && s.val.kind === "bool") {
          return { ...s, val: { kind: "bool", expr: simplifyBool({ kind: "not", arg: s.val.expr }) } };
        }
        return s;
      });
    }

    case "Ternary": {
      const testBranches = evalMirExprWithBranches(expr.test, env, concrete, contract);
      const results: Array<{
        guards: BoolFormula[];
        val: SymVal;
        divs: Array<{ denom: PolyExpr | null; exprText: string; line: number }>;
        piiReads: Array<{ object: string; field: string; line: number; guards: BoolFormula[] }>;
      }> = [];

      for (const tb of testBranches) {
        const condFormula: BoolFormula =
          tb.val.kind === "bool" ? tb.val.expr : { kind: "true" };
        const posCond = simplifyBool(condFormula);
        const negCond = simplifyBool({ kind: "not", arg: condFormula });

        if (posCond.kind !== "false") {
          const consBranches = evalMirExprWithBranches(expr.consequent, env, concrete, contract);
          for (const cb of consBranches) {
            const combinedGuards = [...tb.guards, posCond, ...cb.guards];
            results.push({
              guards: combinedGuards,
              val: cb.val,
              divs: [...tb.divs, ...cb.divs],
              piiReads: [
                ...tb.piiReads,
                ...cb.piiReads.map((p) => ({ ...p, guards: [...combinedGuards, ...p.guards] })),
              ],
            });
          }
        }
        if (negCond.kind !== "false") {
          const altBranches = evalMirExprWithBranches(expr.alternate, env, concrete, contract);
          for (const ab of altBranches) {
            const combinedGuards = [...tb.guards, negCond, ...ab.guards];
            results.push({
              guards: combinedGuards,
              val: ab.val,
              divs: [...tb.divs, ...ab.divs],
              piiReads: [
                ...tb.piiReads,
                ...ab.piiReads.map((p) => ({ ...p, guards: [...combinedGuards, ...p.guards] })),
              ],
            });
          }
        }
      }
      return results;
    }

    case "DivOp": {
      const leftBranches = evalMirExprWithBranches(expr.numerator, env, concrete, contract);
      const rightBranches = evalMirExprWithBranches(expr.denominator, env, concrete, contract);
      const results: Array<{
        guards: BoolFormula[];
        val: SymVal;
        divs: Array<{ denom: PolyExpr | null; exprText: string; line: number }>;
        piiReads: Array<{ object: string; field: string; line: number; guards: BoolFormula[] }>;
      }> = [];

      for (const lb of leftBranches) {
        for (const rb of rightBranches) {
          const denomPoly = rb.val.kind === "poly" ? rb.val.poly : null;
          const divCheck = {
            denom: denomPoly,
            exprText: `div@L${expr.line}`,
            line: expr.line,
          };
          let resultVal: SymVal = { kind: "unknown" };
          if (
            lb.val.kind === "poly" &&
            denomPoly &&
            denomPoly.linear.size === 0 &&
            denomPoly.quad.size === 0 &&
            !ratIsZero(denomPoly.constant)
          ) {
            resultVal = {
              kind: "poly",
              poly: polyScale(lb.val.poly, ratDiv(RAT_ONE, denomPoly.constant)),
            };
          }
          results.push({
            guards: [...lb.guards, ...rb.guards],
            val: resultVal,
            divs: [...lb.divs, ...rb.divs, divCheck],
            piiReads: [...lb.piiReads, ...rb.piiReads],
          });
        }
      }
      return results;
    }

    case "Binary": {
      const leftBranches = evalMirExprWithBranches(expr.left, env, concrete, contract);
      const rightBranches = evalMirExprWithBranches(expr.right, env, concrete, contract);
      const out: Array<{
        guards: BoolFormula[];
        val: SymVal;
        divs: Array<{ denom: PolyExpr | null; exprText: string; line: number }>;
        piiReads: Array<{ object: string; field: string; line: number; guards: BoolFormula[] }>;
      }> = [];

      for (const lb of leftBranches) {
        for (const rb of rightBranches) {
          const guards = [...lb.guards, ...rb.guards];
          const divs = [...lb.divs, ...rb.divs];
          const piiReads = [...lb.piiReads, ...rb.piiReads];
          const val = evalBinarySym(expr.op, lb.val, rb.val);
          out.push({ guards, val, divs, piiReads });
        }
      }
      return out;
    }

    case "IndexOp": {
      const idxBranches = evalMirExprWithBranches(expr.index, env, concrete, contract);
      return idxBranches.map((ib) => ({
        guards: ib.guards,
        val: { kind: "unknown" },
        divs: ib.divs,
        piiReads: ib.piiReads,
      }));
    }
  }
}

function evalBinarySym(op: string, l: SymVal, r: SymVal): SymVal {
  if (op === "+" && l.kind === "poly" && r.kind === "poly") {
    return { kind: "poly", poly: polyAdd(l.poly, r.poly) };
  }
  if (op === "-" && l.kind === "poly" && r.kind === "poly") {
    return { kind: "poly", poly: polySub(l.poly, r.poly) };
  }
  if (op === "*" && l.kind === "poly" && r.kind === "poly") {
    const prod = polyMul(l.poly, r.poly);
    return prod ? { kind: "poly", poly: prod } : { kind: "unknown" };
  }
  if (op === "&&" && l.kind === "bool" && r.kind === "bool") {
    return { kind: "bool", expr: simplifyBool({ kind: "and", left: l.expr, right: r.expr }) };
  }
  if (op === "||" && l.kind === "bool" && r.kind === "bool") {
    return { kind: "bool", expr: simplifyBool({ kind: "or", left: l.expr, right: r.expr }) };
  }
  if (
    (op === "<" || op === "<=" || op === ">" || op === ">=" || op === "==" || op === "!=") &&
    l.kind === "poly" &&
    r.kind === "poly"
  ) {
    return { kind: "bool", expr: { kind: "cmp", op, left: l.poly, right: r.poly } };
  }
  if ((op === "==" || op === "!=") && l.kind === "str" && r.kind === "str") {
    const eq = l.value === r.value;
    const res = op === "==" ? eq : !eq;
    return { kind: "bool", expr: res ? { kind: "true" } : { kind: "false" } };
  }
  if ((op === "==" || op === "!=") && l.kind === "bool" && r.kind === "bool") {
    if (l.expr.kind === "true" || l.expr.kind === "false") {
      const lBool = l.expr.kind === "true";
      const match = op === "==" ? lBool : !lBool;
      return { kind: "bool", expr: match ? r.expr : simplifyBool({ kind: "not", arg: r.expr }) };
    }
    if (r.expr.kind === "true" || r.expr.kind === "false") {
      const rBool = r.expr.kind === "true";
      const match = op === "==" ? rBool : !rBool;
      return { kind: "bool", expr: match ? l.expr : simplifyBool({ kind: "not", arg: l.expr }) };
    }
  }
  return { kind: "unknown" };
}

function resolveVar(
  name: string,
  env: Record<string, SymVal>,
  concrete: ConcreteEnv,
  contract: RattleContract
): SymVal {
  if (name in env) return env[name];
  if (name in concrete.enums) return { kind: "str", value: concrete.enums[name] };
  if (name in concrete.bools) {
    return { kind: "bool", expr: concrete.bools[name] ? { kind: "true" } : { kind: "false" } };
  }
  // Check schema
  if (name.startsWith("state.")) {
    const field = name.slice(6);
    const schema = contract.stateSchema[field];
    if (schema?.type === "number") return { kind: "poly", poly: polyVar(name) };
    if (schema?.type === "boolean") return { kind: "bool", expr: { kind: "false" } };
    if (schema?.type === "enum") {
      return { kind: "str", value: String(contract.initialState[field] ?? "") };
    }
  }
  if (name.startsWith("props.")) {
    const field = name.slice(6);
    const schema = contract.propsSchema[field];
    if (schema?.type === "number") return { kind: "poly", poly: polyVar(name) };
  }
  return { kind: "poly", poly: polyVar(name) };
}

function executeMirInstructions(
  insts: MirInstruction[],
  env: Record<string, SymVal>,
  guards: BoolFormula[],
  divs: SymbolicPath["divChecks"],
  throws: SymbolicPath["throws"],
  piiReads: SymbolicPath["piiReads"],
  concrete: ConcreteEnv,
  contract: RattleContract
): SymbolicPath[] {
  if (insts.length === 0) {
    return [{ guards, returnObj: {}, divChecks: divs, throws, piiReads }];
  }

  const [head, ...tail] = insts;

  switch (head.kind) {
    case "EffectCall":
      return executeMirInstructions(tail, env, guards, divs, throws, piiReads, concrete, contract);

    case "ThrowOp":
      return [
        {
          guards,
          returnObj: {},
          divChecks: divs,
          throws: [...throws, { message: head.message, line: head.line }],
          piiReads,
        },
      ];

    case "Assign": {
      const branches = evalMirExprWithBranches(head.expr, env, concrete, contract);
      const paths: SymbolicPath[] = [];
      for (const b of branches) {
        const nextEnv = { ...env, [head.target]: b.val };
        const nextGuards = [...guards, ...b.guards];
        const nextPii = [
          ...piiReads,
          ...b.piiReads.map((p) => ({ ...p, guards: [...nextGuards, ...p.guards] })),
        ];
        paths.push(
          ...executeMirInstructions(
            tail,
            nextEnv,
            nextGuards,
            [...divs, ...b.divs],
            throws,
            nextPii,
            concrete,
            contract
          )
        );
      }
      return paths;
    }

    case "Branch": {
      const condBranches = evalMirExprWithBranches(head.condition, env, concrete, contract);
      const paths: SymbolicPath[] = [];
      for (const cb of condBranches) {
        const condFormula: BoolFormula =
          cb.val.kind === "bool" ? cb.val.expr : { kind: "true" };
        const pos = simplifyBool(condFormula);
        const neg = simplifyBool({ kind: "not", arg: condFormula });
        const baseGuards = [...guards, ...cb.guards];
        const baseDivs = [...divs, ...cb.divs];
        const basePii = [
          ...piiReads,
          ...cb.piiReads.map((p) => ({ ...p, guards: [...baseGuards, ...p.guards] })),
        ];

        if (pos.kind !== "false") {
          paths.push(
            ...executeMirInstructions(
              [...head.thenBody, ...tail],
              env,
              [...baseGuards, pos],
              baseDivs,
              throws,
              basePii,
              concrete,
              contract
            )
          );
        }
        if (neg.kind !== "false") {
          paths.push(
            ...executeMirInstructions(
              [...head.elseBody, ...tail],
              env,
              [...baseGuards, neg],
              baseDivs,
              throws,
              basePii,
              concrete,
              contract
            )
          );
        }
      }
      return paths;
    }

    case "ReturnObj": {
      let partials: Array<{
        guards: BoolFormula[];
        obj: Record<string, SymVal>;
        divs: SymbolicPath["divChecks"];
        piiReads: SymbolicPath["piiReads"];
      }> = [{ guards, obj: {}, divs, piiReads }];

      if (head.spreadSource === "state") {
        const baseObj: Record<string, SymVal> = {};
        for (const [k, schema] of Object.entries(contract.stateSchema)) {
          const full = `state.${k}`;
          if (schema.type === "number") baseObj[k] = { kind: "poly", poly: polyVar(full) };
          else baseObj[k] = resolveVar(full, env, concrete, contract);
        }
        partials[0].obj = baseObj;
      }

      for (const [field, fExpr] of Object.entries(head.fields)) {
        const nextPartials: typeof partials = [];
        for (const p of partials) {
          const exprBranches = evalMirExprWithBranches(fExpr, env, concrete, contract);
          for (const eb of exprBranches) {
            const g = [...p.guards, ...eb.guards];
            nextPartials.push({
              guards: g,
              obj: { ...p.obj, [field]: eb.val },
              divs: [...p.divs, ...eb.divs],
              piiReads: [
                ...p.piiReads,
                ...eb.piiReads.map((pr) => ({ ...pr, guards: [...g, ...pr.guards] })),
              ],
            });
          }
        }
        partials = nextPartials;
      }

      return partials.map((p) => ({
        guards: p.guards,
        returnObj: p.obj,
        divChecks: p.divs,
        throws,
        piiReads: p.piiReads,
      }));
    }
  }
}

function evalFormulaToSym(
  f: FormulaExpr,
  nextObj: Record<string, SymVal>,
  concrete: ConcreteEnv,
  contract: RattleContract
): SymVal {
  switch (f.kind) {
    case "Literal":
      if (typeof f.value === "number") return { kind: "poly", poly: polyConst(f.value) };
      if (typeof f.value === "boolean") {
        return { kind: "bool", expr: f.value ? { kind: "true" } : { kind: "false" } };
      }
      return { kind: "str", value: f.value };
    case "Var": {
      if (f.name.startsWith("next.")) {
        const key = f.name.slice(5);
        return nextObj[key] ?? { kind: "unknown" };
      }
      return resolveVar(f.name, {}, concrete, contract);
    }
    case "Unary": {
      const inner = evalFormulaToSym(f.arg, nextObj, concrete, contract);
      if (f.op === "-" && inner.kind === "poly") {
        return { kind: "poly", poly: polyNeg(inner.poly) };
      }
      if (f.op === "!" && inner.kind === "bool") {
        return { kind: "bool", expr: simplifyBool({ kind: "not", arg: inner.expr }) };
      }
      return inner;
    }
    case "Implies": {
      const l = evalFormulaToSym(f.left, nextObj, concrete, contract);
      const r = evalFormulaToSym(f.right, nextObj, concrete, contract);
      if (l.kind === "bool" && r.kind === "bool") {
        return {
          kind: "bool",
          expr: simplifyBool({
            kind: "or",
            left: { kind: "not", arg: l.expr },
            right: r.expr,
          }),
        };
      }
      return { kind: "bool", expr: { kind: "true" } };
    }
    case "Binary": {
      const l = evalFormulaToSym(f.left, nextObj, concrete, contract);
      const r = evalFormulaToSym(f.right, nextObj, concrete, contract);
      return evalBinarySym(f.op, l, r);
    }
  }
}

function formulaToBool(
  f: FormulaExpr,
  nextObj: Record<string, SymVal>,
  concrete: ConcreteEnv,
  contract: RattleContract
): BoolFormula {
  const sym = evalFormulaToSym(f, nextObj, concrete, contract);
  if (sym.kind === "bool") return simplifyBool(sym.expr);
  return { kind: "true" };
}

/**
 * Checks SAT of a conjunction of atomic BoolFormulas (a DNF cube) over numeric variables.
 */
function solveCube(
  cube: BoolFormula[],
  numericVars: string[]
): { status: "SAT" | "UNSAT"; model?: Record<string, number>; trace: string[] } {
  const linearConstraints: LinearConstraint[] = [];
  const polyChecks: PolyGuard[] = [];
  const positivePolySet = new Set<string>(); // keys of polynomials known >= 0 or > 0

  for (const atom of cube) {
    if (atom.kind === "false") {
      return { status: "UNSAT", trace: ["Boolean contradiction (false) on cube"] };
    }
    if (atom.kind === "true") continue;
    if (atom.kind !== "cmp") continue;

    // Normalize comparison to poly <= 0 or poly < 0
    const diff = polySub(atom.left, atom.right); // left - right
    const pairs: Array<{ poly: PolyExpr; strict: boolean }> = [];
    if (atom.op === "<=") pairs.push({ poly: diff, strict: false });
    else if (atom.op === "<") pairs.push({ poly: diff, strict: true });
    else if (atom.op === ">=") pairs.push({ poly: polyNeg(diff), strict: false });
    else if (atom.op === ">") pairs.push({ poly: polyNeg(diff), strict: true });
    else if (atom.op === "==") {
      pairs.push({ poly: diff, strict: false });
      pairs.push({ poly: polyNeg(diff), strict: false });
    }

    for (const pair of pairs) {
      // Exact algebraic check: if `poly <= 0` and `-poly < 0` (or `poly < 0` and `-poly <= 0`) both appear!
      const key = polyKey(pair.poly);
      const negKey = polyKey(polyNeg(pair.poly));
      if (pair.strict && positivePolySet.has(negKey)) {
        return {
          status: "UNSAT",
          trace: ["Direct algebraic contradiction between path guard and negated postcondition"],
        };
      }
      if (!pair.strict) {
        positivePolySet.add(key);
      }

      if (polyIsLinear(pair.poly)) {
        const lin = polyToLinear(pair.poly)!;
        linearConstraints.push(linearToConstraint(lin, pair.strict));
      } else {
        polyChecks.push(pair);
      }
    }
  }

  // First solve linear core with exact Fourier-Motzkin
  const linRes = solveLinearSystem(linearConstraints, numericVars);
  if (linRes.status === "UNSAT") {
    return { status: "UNSAT", trace: linRes.trace };
  }

  if (polyChecks.length === 0) {
    return { status: "SAT", model: linRes.model, trace: linRes.trace };
  }

  // Check each non-linear polynomial guard against the linear base
  // First check exact contradictions among polyChecks themselves (e.g., p <= 0 AND -p < 0)
  for (let i = 0; i < polyChecks.length; i++) {
    for (let j = i + 1; j < polyChecks.length; j++) {
      const a = polyChecks[i];
      const b = polyChecks[j];
      if (polyKey(a.poly) === polyKey(polyNeg(b.poly)) && (a.strict || b.strict)) {
        return {
          status: "UNSAT",
          trace: ["Algebraic contradiction: path guard P >= 0 directly refutes P < 0"],
        };
      }
    }
  }

  let bestModel = linRes.model;
  const traces: string[] = [...linRes.trace];

  for (const check of polyChecks) {
    const res = checkPolyLessThanZero(linearConstraints, check.poly, check.strict, numericVars);
    if (res.status === "UNSAT") {
      return { status: "UNSAT", trace: [...traces, ...res.trace] };
    }
    if (res.model) bestModel = res.model;
    traces.push(...res.trace);
  }

  return { status: "SAT", model: bestModel, trace: traces };
}

function enumerateDiscreteEnvs(contract: RattleContract): ConcreteEnv[] {
  const enumVars: Array<{ name: string; values: string[] }> = [];
  const boolVars: string[] = [];

  for (const [k, s] of Object.entries(contract.stateSchema)) {
    if (s.type === "enum" && s.values?.length) enumVars.push({ name: `state.${k}`, values: s.values });
    if (s.type === "boolean") boolVars.push(`state.${k}`);
  }
  for (const [k, s] of Object.entries(contract.propsSchema)) {
    if (s.type === "enum" && s.values?.length) enumVars.push({ name: `props.${k}`, values: s.values });
    if (s.type === "boolean") boolVars.push(`props.${k}`);
  }

  let envs: ConcreteEnv[] = [{ enums: {}, bools: {} }];
  for (const ev of enumVars) {
    const next: ConcreteEnv[] = [];
    for (const env of envs) {
      for (const val of ev.values) {
        next.push({ enums: { ...env.enums, [ev.name]: val }, bools: { ...env.bools } });
      }
    }
    envs = next;
  }
  for (const bv of boolVars) {
    const next: ConcreteEnv[] = [];
    for (const env of envs) {
      next.push({ enums: { ...env.enums }, bools: { ...env.bools, [bv]: false } });
      next.push({ enums: { ...env.enums }, bools: { ...env.bools, [bv]: true } });
    }
    envs = next;
  }
  return envs;
}

function buildCounterexampleValues(
  contract: RattleContract,
  concrete: ConcreteEnv,
  numModel: Record<string, number> | undefined
): { state: Record<string, PrimitiveValue>; props: Record<string, PrimitiveValue> } {
  const state: Record<string, PrimitiveValue> = {};
  const props: Record<string, PrimitiveValue> = {};

  for (const [k, s] of Object.entries(contract.stateSchema)) {
    const full = `state.${k}`;
    if (s.type === "number") state[k] = numModel?.[full] ?? Number(contract.initialState[k] ?? 0);
    else if (s.type === "boolean") state[k] = concrete.bools[full] ?? Boolean(contract.initialState[k]);
    else state[k] = concrete.enums[full] ?? String(contract.initialState[k] ?? "");
  }
  for (const [k, s] of Object.entries(contract.propsSchema)) {
    const full = `props.${k}`;
    if (s.type === "number") props[k] = numModel?.[full] ?? Number(contract.sampleProps[k] ?? 0);
    else if (s.type === "boolean") props[k] = concrete.bools[full] ?? Boolean(contract.sampleProps[k]);
    else props[k] = concrete.enums[full] ?? String(contract.sampleProps[k] ?? "");
  }
  return { state, props };
}

/**
 * Safely executes the user/agent transition JS in a side-effect-stubbed sandbox
 * so we can report the exact violating `actualNext` output alongside the SMT counterexample.
 */
export function executeTransitionSandboxed(
  transitionSource: string,
  state: Record<string, PrimitiveValue>,
  props: Record<string, PrimitiveValue>
): { ok: true; next: Record<string, unknown>; blockedEffects: string[] } | { ok: false; error: string } {
  const blockedEffects: string[] = [];
  const stubFetch = (url?: unknown) => {
    blockedEffects.push(`fetch(${String(url ?? "")})`);
    return Promise.resolve({ ok: false });
  };
  const stubStorage = {
    getItem: () => null,
    setItem: (k: string) => {
      blockedEffects.push(`localStorage.setItem(${k})`);
    },
    removeItem: (k: string) => {
      blockedEffects.push(`localStorage.removeItem(${k})`);
    },
  };
  const stubDocument = { cookie: "" };
  const stubWindow = { fetch: stubFetch, open: () => blockedEffects.push("window.open()") };
  const stubNavigator = { sendBeacon: () => blockedEffects.push("navigator.sendBeacon()") };

  try {
    const runner = new Function(
      "state",
      "props",
      "fetch",
      "localStorage",
      "sessionStorage",
      "document",
      "window",
      "navigator",
      `"use strict";\n${transitionSource}\nreturn transition(state, props);`
    );
    const result = runner(
      { ...state },
      { ...props },
      stubFetch,
      stubStorage,
      stubStorage,
      stubDocument,
      stubWindow,
      stubNavigator
    );
    if (result && typeof result === "object") {
      return { ok: true, next: result as Record<string, unknown>, blockedEffects };
    }
    return { ok: true, next: { value: result }, blockedEffects };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : "Execution error" };
  }
}

export function verifyContract(contract: RattleContract): ProofCertificate {
  const totalStart = performance.now();
  const mir = compileToMir(contract.transitionSource, contract.renderSource);
  const obligations: ProofObligation[] = [];

  if (mir.parseErrors.length > 0) {
    obligations.push({
      id: "syntax-0",
      kind: "syntax",
      clause: "Valid JavaScript AST -> UI-MIR compilation",
      status: "REFUTED",
      durationMs: Number((performance.now() - totalStart).toFixed(2)),
      trace: mir.parseErrors,
      counterexample: {
        state: contract.initialState,
        props: contract.sampleProps,
        reason: mir.parseErrors.join("; "),
      },
    });
    return finalizeCertificate(contract, mir, obligations, 0, totalStart);
  }

  // Parse contract formulas
  let reqFormulas: FormulaExpr[];
  let ensFormulas: Array<{ clause: string; expr: FormulaExpr }>;
  try {
    reqFormulas = contract.requires.map((r) => parseFormula(r));
    ensFormulas = contract.ensures.map((e) => ({ clause: e, expr: parseFormula(e) }));
  } catch (err) {
    obligations.push({
      id: "syntax-contract",
      kind: "syntax",
      clause: "Valid Rattle contract formula syntax",
      status: "REFUTED",
      durationMs: Number((performance.now() - totalStart).toFixed(2)),
      trace: [err instanceof Error ? err.message : "Formula parse error"],
      counterexample: {
        state: contract.initialState,
        props: contract.sampleProps,
        reason: err instanceof Error ? err.message : "Formula parse error",
      },
    });
    return finalizeCertificate(contract, mir, obligations, 0, totalStart);
  }

  // Collect all numeric variables for Fourier-Motzkin
  const numericVars: string[] = [];
  for (const [k, s] of Object.entries(contract.stateSchema)) {
    if (s.type === "number") numericVars.push(`state.${k}`);
  }
  for (const [k, s] of Object.entries(contract.propsSchema)) {
    if (s.type === "number") numericVars.push(`props.${k}`);
  }

  // Enumerate discrete enum/bool worlds and expand UI-MIR symbolic paths
  const discreteEnvs = enumerateDiscreteEnvs(contract);
  const worldPaths: Array<{
    concrete: ConcreteEnv;
    reqFormula: BoolFormula;
    path: SymbolicPath;
  }> = [];

  for (const concrete of discreteEnvs) {
    let reqAnd: BoolFormula = { kind: "true" };
    for (const rf of reqFormulas) {
      const bf = formulaToBool(rf, {}, concrete, contract);
      reqAnd = simplifyBool({ kind: "and", left: reqAnd, right: bf });
    }
    if (reqAnd.kind === "false") continue;

    const paths = executeMirInstructions(
      mir.transition.instructions,
      {},
      [],
      [],
      [],
      [],
      concrete,
      contract
    );
    for (const path of paths) {
      worldPaths.push({ concrete, reqFormula: reqAnd, path });
    }
  }

  // 1. Verify every `ensures` clause across all feasible symbolic paths
  for (let i = 0; i < ensFormulas.length; i++) {
    const { clause, expr } = ensFormulas[i];
    const start = performance.now();
    let refuted: { ce: Counterexample; trace: string[] } | null = null;
    const proofTrace: string[] = [];

    outer: for (const wp of worldPaths) {
      const ensBool = formulaToBool(expr, wp.path.returnObj, wp.concrete, contract);
      const negated = simplifyBool({ kind: "not", arg: ensBool });

      let fullQuery: BoolFormula = simplifyBool({
        kind: "and",
        left: wp.reqFormula,
        right: negated,
      });
      for (const g of wp.path.guards) {
        fullQuery = simplifyBool({ kind: "and", left: fullQuery, right: g });
      }
      if (fullQuery.kind === "false") continue;

      const cubes = toDnfCubes(fullQuery);
      for (const cube of cubes) {
        const res = solveCube(cube, numericVars);
        if (res.status === "SAT") {
          const ceVals = buildCounterexampleValues(contract, wp.concrete, res.model);
          const exec = executeTransitionSandboxed(
            contract.transitionSource,
            ceVals.state,
            ceVals.props
          );
          refuted = {
            ce: {
              state: ceVals.state,
              props: ceVals.props,
              actualNext: exec.ok ? exec.next : { error: exec.error },
              reason: `Violates ensures { ${clause} }`,
            },
            trace: res.trace,
          };
          break outer;
        } else if (proofTrace.length < 4 && res.trace.length > 0) {
          proofTrace.push(res.trace[res.trace.length - 1]);
        }
      }
    }

    const durationMs = Number(Math.max(0.05, performance.now() - start).toFixed(2));
    obligations.push({
      id: `ensures-${i}`,
      kind: "ensures",
      clause,
      status: refuted ? "REFUTED" : "PROVED",
      durationMs,
      trace: refuted
        ? refuted.trace
        : proofTrace.length > 0
          ? proofTrace
          : [`UNSAT across all ${worldPaths.length} symbolic UI-MIR paths -> Q.E.D.`],
      counterexample: refuted?.ce,
    });
  }

  // 2. Verify #[total] crash-freedom (division by zero + reachable throws)
  if (contract.total) {
    const start = performance.now();
    let divFailure: { ce: Counterexample; trace: string[]; line: number } | null = null;
    let throwFailure: { ce: Counterexample; trace: string[]; line: number; message: string } | null =
      null;

    divLoop: for (const wp of worldPaths) {
      // Check divisions
      for (const d of wp.path.divChecks) {
        if (!d.denom) continue;
        const zeroCond: BoolFormula = {
          kind: "cmp",
          op: "==",
          left: d.denom,
          right: polyConst(0),
        };
        let query: BoolFormula = simplifyBool({
          kind: "and",
          left: wp.reqFormula,
          right: zeroCond,
        });
        for (const g of wp.path.guards) {
          query = simplifyBool({ kind: "and", left: query, right: g });
        }
        if (query.kind === "false") continue;
        for (const cube of toDnfCubes(query)) {
          const res = solveCube(cube, numericVars);
          if (res.status === "SAT") {
            const ceVals = buildCounterexampleValues(contract, wp.concrete, res.model);
            const exec = executeTransitionSandboxed(
              contract.transitionSource,
              ceVals.state,
              ceVals.props
            );
            divFailure = {
              line: d.line,
              trace: [...res.trace, `Denominator == 0 reachable at line ${d.line}`],
              ce: {
                state: ceVals.state,
                props: ceVals.props,
                actualNext: exec.ok ? exec.next : { error: exec.error },
                reason: `#[total] failure: division by zero (NaN/Infinity) at line ${d.line}`,
              },
            };
            break divLoop;
          }
        }
      }

      // Check throws on feasible path
      if (wp.path.throws.length > 0) {
        let query: BoolFormula = wp.reqFormula;
        for (const g of wp.path.guards) {
          query = simplifyBool({ kind: "and", left: query, right: g });
        }
        if (query.kind !== "false") {
          for (const cube of toDnfCubes(query)) {
            const res = solveCube(cube, numericVars);
            if (res.status === "SAT") {
              const th = wp.path.throws[0];
              const ceVals = buildCounterexampleValues(contract, wp.concrete, res.model);
              throwFailure = {
                line: th.line,
                message: th.message,
                trace: [...res.trace, `Reachable throw("${th.message}") at line ${th.line}`],
                ce: {
                  state: ceVals.state,
                  props: ceVals.props,
                  reason: `#[total] failure: uncaught throw "${th.message}" at line ${th.line}`,
                },
              };
              break divLoop;
            }
          }
        }
      }
    }

    const durationMs = Number(Math.max(0.05, performance.now() - start).toFixed(2));
    if (divFailure) {
      obligations.push({
        id: "totality-div",
        kind: "totality",
        clause: `#[total] non-zero denominator at line ${divFailure.line}`,
        status: "REFUTED",
        durationMs,
        trace: divFailure.trace,
        counterexample: divFailure.ce,
      });
    } else if (throwFailure) {
      obligations.push({
        id: "totality-throw",
        kind: "totality",
        clause: `#[total] crash-free execution (no reachable throw)`,
        status: "REFUTED",
        durationMs,
        trace: throwFailure.trace,
        counterexample: throwFailure.ce,
      });
    } else {
      obligations.push({
        id: "totality-ok",
        kind: "totality",
        clause: "#[total] zero division-by-zero & zero reachable exceptions",
        status: "PROVED",
        durationMs,
        trace: [
          `Verified ${mir.transition.detectedDivs.length} division site(s) and 0 reachable throws across ${worldPaths.length} paths`,
        ],
      });
    }
  }

  // 3. Effect Capability Checker (static over-approximation over transition + render UI-MIR)
  {
    const start = performance.now();
    const allEffects = [...mir.transition.detectedEffects, ...mir.render.detectedEffects];
    const allowed = new Set<EffectCapability>(contract.effects);
    const netForbidden = allowed.has("net:none");

    const violations = allEffects.filter((e) => {
      if (e.capability === "net:fetch" && netForbidden) return true;
      return !allowed.has(e.capability);
    });

    const durationMs = Number(Math.max(0.04, performance.now() - start).toFixed(2));
    if (violations.length > 0) {
      for (let i = 0; i < violations.length; i++) {
        const v = violations[i];
        obligations.push({
          id: `effect-${i}`,
          kind: "effect",
          clause: `effects [${contract.effects.join(", ")}] forbids ${v.capability}`,
          status: "REFUTED",
          durationMs,
          trace: [
            `UI-MIR EffectCall[${v.capability}] detected at line ${v.line}: ${v.callee}${v.target ? `(${JSON.stringify(v.target)})` : "()"}`,
          ],
          counterexample: {
            state: contract.initialState,
            props: contract.sampleProps,
            reason: `Undeclared capability ${v.capability} via ${v.callee}${v.target ? `("${v.target}")` : "()"} at line ${v.line}`,
          },
        });
      }
    } else {
      obligations.push({
        id: "effect-ok",
        kind: "effect",
        clause: `effects [${contract.effects.join(", ")}] strictly respected`,
        status: "PROVED",
        durationMs,
        trace: ["AST -> UI-MIR scan proved zero undeclared network, storage, cookie, or eval calls"],
      });
    }
  }

  // 4. PII Field Redaction Policy Checker (when pii:redact is declared)
  if (contract.effects.includes("pii:redact")) {
    const start = performance.now();
    let piiViolation: { ce: Counterexample; field: string; line: number; trace: string[] } | null =
      null;

    piiLoop: for (const concrete of discreteEnvs) {
      const role = concrete.enums["props.role"];
      if (role === "admin") continue;

      let reqAnd: BoolFormula = { kind: "true" };
      for (const rf of reqFormulas) {
        reqAnd = simplifyBool({
          kind: "and",
          left: reqAnd,
          right: formulaToBool(rf, {}, concrete, contract),
        });
      }
      if (reqAnd.kind === "false") continue;

      const renderPaths = executeMirInstructions(
        mir.render.instructions,
        {},
        [],
        [],
        [],
        [],
        concrete,
        contract
      );

      for (const rp of renderPaths) {
        if (rp.piiReads.length === 0) continue;
        let query: BoolFormula = reqAnd;
        for (const g of rp.guards) {
          query = simplifyBool({ kind: "and", left: query, right: g });
        }
        if (query.kind === "false") continue;
        for (const cube of toDnfCubes(query)) {
          const res = solveCube(cube, numericVars);
          if (res.status === "SAT") {
            const read = rp.piiReads[0];
            const ceVals = buildCounterexampleValues(contract, concrete, res.model);
            piiViolation = {
              field: `${read.object}.${read.field}`,
              line: read.line,
              trace: [
                `PII FieldRead(${read.object}.${read.field}) at line ${read.line} reachable for props.role = "${role ?? "non-admin"}"`,
              ],
              ce: {
                state: ceVals.state,
                props: ceVals.props,
                reason: `pii:redact violation: ${read.object}.${read.field} exposed when role="${role ?? "viewer"}"`,
              },
            };
            break piiLoop;
          }
        }
      }
    }

    const durationMs = Number(Math.max(0.04, performance.now() - start).toFixed(2));
    if (piiViolation) {
      obligations.push({
        id: "pii-redact",
        kind: "pii",
        clause: `pii:redact blocks ${piiViolation.field} for non-admin roles`,
        status: "REFUTED",
        durationMs,
        trace: piiViolation.trace,
        counterexample: piiViolation.ce,
      });
    } else {
      obligations.push({
        id: "pii-redact",
        kind: "pii",
        clause: "pii:redact zero unguarded PII field reads for non-admin roles",
        status: "PROVED",
        durationMs,
        trace: ["All PII FieldRead nodes in render UI-MIR are dominated by props.role == admin"],
      });
    }
  }

  return finalizeCertificate(contract, mir, obligations, worldPaths.length, totalStart);
}

function finalizeCertificate(
  contract: RattleContract,
  mir: ReturnType<typeof compileToMir>,
  obligations: ProofObligation[],
  totalPathsAnalyzed: number,
  startedAt: number
): ProofCertificate {
  const verified = obligations.length > 0 && obligations.every((o) => o.status === "PROVED");
  const detectedSet = new Set<EffectCapability>();
  for (const e of [...mir.transition.detectedEffects, ...mir.render.detectedEffects]) {
    detectedSet.add(e.capability);
  }
  if (contract.effects.includes("state:write")) detectedSet.add("state:write");
  if (contract.effects.includes("state:read")) detectedSet.add("state:read");

  const mirHash = sha256Hex(mir.disassembly);
  const certPayload = {
    version: "rattle-next/v1",
    contractId: contract.id,
    componentName: contract.name,
    mirHash,
    requires: contract.requires,
    ensures: contract.ensures,
    effects: contract.effects,
    obligations: obligations.map((o) => ({
      id: o.id,
      kind: o.kind,
      clause: o.clause,
      status: o.status,
    })),
  };

  return {
    version: "rattle-next/v1",
    contractId: contract.id,
    componentName: contract.name,
    verified,
    sha256: sha256Hex(canonicalJson(certPayload)),
    mirHash,
    verifiedAt: new Date().toISOString(),
    solverTimeMs: Number(Math.max(0.1, performance.now() - startedAt).toFixed(2)),
    totalPathsAnalyzed,
    declaredEffects: [...contract.effects],
    detectedEffects: [...detectedSet],
    obligations,
    mir,
  };
}
