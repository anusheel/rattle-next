import * as acorn from "acorn";
import type { FormulaExpr, MirBinOp, RattleContract } from "./types";

export function defineRattleComponent(spec: RattleContract): RattleContract {
  return {
    ...spec,
    effects: [...spec.effects],
    requires: [...spec.requires],
    ensures: [...spec.ensures],
  };
}

function splitTopLevelImplication(clause: string): [string, string] | null {
  let depth = 0;
  let inSingle = false;
  let inDouble = false;
  for (let i = 0; i < clause.length - 1; i++) {
    const ch = clause[i];
    if (ch === "\x27" && !inDouble) {
      inSingle = !inSingle;
      continue;
    }
    if (ch === "\"" && !inSingle) {
      inDouble = !inDouble;
      continue;
    }
    if (inSingle || inDouble) continue;
    if (ch === "(") depth++;
    else if (ch === ")") depth--;
    else if (depth === 0 && ch === "=" && clause[i + 1] === ">") {
      return [clause.slice(0, i).trim(), clause.slice(i + 2).trim()];
    }
  }
  return null;
}

interface AcornNode {
  type: string;
  [key: string]: unknown;
}

function memberToPath(node: AcornNode): string {
  if (node.type === "Identifier") {
    return String(node.name);
  }
  if (node.type === "MemberExpression" && !node.computed) {
    const obj = memberToPath(node.object as AcornNode);
    const prop = memberToPath(node.property as AcornNode);
    return `${obj}.${prop}`;
  }
  throw new Error(`Unsupported contract identifier node: ${node.type}`);
}

function normalizeOp(op: string): MirBinOp {
  if (op === "===") return "==";
  if (op === "!==") return "!=";
  if (
    op === "+" ||
    op === "-" ||
    op === "*" ||
    op === "/" ||
    op === "==" ||
    op === "!=" ||
    op === "<" ||
    op === "<=" ||
    op === ">" ||
    op === ">=" ||
    op === "&&" ||
    op === "||"
  ) {
    return op;
  }
  throw new Error(`Unsupported operator in contract formula: ${op}`);
}

function convertEstreeToFormula(node: AcornNode): FormulaExpr {
  switch (node.type) {
    case "Literal": {
      const val = node.value;
      if (typeof val === "number" || typeof val === "boolean" || typeof val === "string") {
        return { kind: "Literal", value: val };
      }
      throw new Error(`Unsupported literal value in contract: ${String(val)}`);
    }
    case "Identifier":
    case "MemberExpression":
      return { kind: "Var", name: memberToPath(node) };
    case "UnaryExpression": {
      const op = String(node.operator);
      if (op === "+" ) {
        return convertEstreeToFormula(node.argument as AcornNode);
      }
      if (op === "-" || op === "!") {
        return {
          kind: "Unary",
          op,
          arg: convertEstreeToFormula(node.argument as AcornNode),
        };
      }
      throw new Error(`Unsupported unary operator in contract: ${op}`);
    }
    case "BinaryExpression":
    case "LogicalExpression": {
      return {
        kind: "Binary",
        op: normalizeOp(String(node.operator)),
        left: convertEstreeToFormula(node.left as AcornNode),
        right: convertEstreeToFormula(node.right as AcornNode),
      };
    }
    default:
      throw new Error(`Unsupported AST node in contract formula: ${node.type}`);
  }
}

export function parseFormula(clause: string): FormulaExpr {
  const trimmed = clause.trim();
  const imp = splitTopLevelImplication(trimmed);
  if (imp) {
    return {
      kind: "Implies",
      left: parseFormula(imp[0]),
      right: parseFormula(imp[1]),
    };
  }
  const ast = acorn.parseExpressionAt(trimmed, 0, {
    ecmaVersion: 2022,
  }) as unknown as AcornNode;
  return convertEstreeToFormula(ast);
}

export function formatContractSummary(contract: RattleContract): string {
  const lines: string[] = [];
  if (contract.total) lines.push("#[total]");
  lines.push(`effects [${contract.effects.join(", ")}]`);
  lines.push(`component ${contract.name} {`);
  if (contract.requires.length > 0) {
    lines.push("  requires {");
    for (const r of contract.requires) lines.push(`    ${r};`);
    lines.push("  }");
  }
  if (contract.ensures.length > 0) {
    lines.push("  ensures {");
    for (const e of contract.ensures) lines.push(`    ${e};`);
    lines.push("  }");
  }
  lines.push("}");
  return lines.join("\n");
}
