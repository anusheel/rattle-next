import * as acorn from "acorn";
import type {
  EffectCapability,
  MirBinOp,
  MirExpr,
  MirFunction,
  MirInstruction,
  MirProgram,
} from "./types";

interface AcornNode {
  type: string;
  loc?: { start: { line: number; column: number } };
  [key: string]: unknown;
}

const PII_FIELDS = new Set([
  "salary",
  "ssn",
  "apikey",
  "api_key",
  "secret",
  "password",
  "taxid",
  "tax_id",
  "bankaccount",
  "compensation",
]);

interface LowerContext {
  detectedEffects: MirFunction["detectedEffects"];
  detectedDivs: MirFunction["detectedDivs"];
  detectedPiiReads: MirFunction["detectedPiiReads"];
  effectBuffer: MirInstruction[];
}

function getLine(node: AcornNode): number {
  return node.loc?.start?.line ?? 1;
}

function memberPath(node: AcornNode): string | null {
  if (node.type === "Identifier") return String(node.name);
  if (node.type === "MemberExpression" && !node.computed) {
    const obj = memberPath(node.object as AcornNode);
    const prop = memberPath(node.property as AcornNode);
    if (obj && prop) return `${obj}.${prop}`;
  }
  return null;
}

function normalizeBinOp(op: string): MirBinOp {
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
  return "+";
}

function classifyEffectCallee(calleePath: string): EffectCapability | null {
  const lower = calleePath.toLowerCase();
  if (
    lower === "fetch" ||
    lower === "window.fetch" ||
    lower === "globalthis.fetch" ||
    lower === "navigator.sendbeacon" ||
    lower === "xmlhttprequest" ||
    lower === "websocket"
  ) {
    return "net:fetch";
  }
  if (
    lower.startsWith("localstorage.") ||
    lower.startsWith("sessionstorage.") ||
    lower === "localstorage" ||
    lower === "sessionstorage"
  ) {
    return "storage:write";
  }
  if (lower === "document.cookie" || lower.includes("document.cookie")) {
    return "dom:cookie";
  }
  if (
    lower === "eval" ||
    lower === "function" ||
    lower === "window.open" ||
    lower.includes("dangerouslysetinnerhtml") ||
    lower.includes("innerhtml")
  ) {
    return "eval:unsafe";
  }
  return null;
}

function exprToText(expr: MirExpr): string {
  switch (expr.kind) {
    case "Literal":
      return typeof expr.value === "string" ? JSON.stringify(expr.value) : String(expr.value);
    case "Var":
      return expr.name;
    case "Unary":
      return `${expr.op}(${exprToText(expr.arg)})`;
    case "Binary":
      return `(${exprToText(expr.left)} ${expr.op} ${exprToText(expr.right)})`;
    case "Ternary":
      return `(${exprToText(expr.test)} ? ${exprToText(expr.consequent)} : ${exprToText(expr.alternate)})`;
    case "DivOp":
      return `(${exprToText(expr.numerator)} / ${exprToText(expr.denominator)})`;
    case "IndexOp":
      return `${expr.object}[${exprToText(expr.index)}]`;
    case "FieldRead":
      return `${expr.object}.${expr.field}`;
  }
}

function recordEffect(
  ctx: LowerContext,
  capability: EffectCapability,
  callee: string,
  line: number,
  target?: string
): void {
  ctx.detectedEffects.push({ capability, callee, target, line });
  ctx.effectBuffer.push({
    kind: "EffectCall",
    capability,
    callee,
    target,
    line,
  });
}

function lowerExpr(node: AcornNode, ctx: LowerContext): MirExpr {
  const line = getLine(node);

  switch (node.type) {
    case "Literal": {
      const v = node.value;
      if (typeof v === "number" || typeof v === "boolean" || typeof v === "string") {
        return { kind: "Literal", value: v };
      }
      return { kind: "Literal", value: 0 };
    }

    case "Identifier": {
      const name = String(node.name);
      if (name === "NaN") {
        return { kind: "DivOp", numerator: { kind: "Literal", value: 0 }, denominator: { kind: "Literal", value: 0 }, line };
      }
      return { kind: "Var", name };
    }

    case "MemberExpression": {
      const path = memberPath(node);
      if (path) {
        const eff = classifyEffectCallee(path);
        if (eff) {
          recordEffect(ctx, eff, path, line);
        }
        const dotIdx = path.lastIndexOf(".");
        if (dotIdx > 0) {
          const obj = path.slice(0, dotIdx);
          const field = path.slice(dotIdx + 1);
          const isPii = PII_FIELDS.has(field.toLowerCase());
          if (isPii) {
            ctx.detectedPiiReads.push({ object: obj, field, line });
            return { kind: "FieldRead", object: obj, field, isPii: true, line };
          }
        }
        return { kind: "Var", name: path };
      }
      const objName = memberPath(node.object as AcornNode) ?? "expr";
      const idx = lowerExpr(node.property as AcornNode, ctx);
      return { kind: "IndexOp", object: objName, index: idx, line };
    }

    case "UnaryExpression": {
      const op = String(node.operator);
      const arg = lowerExpr(node.argument as AcornNode, ctx);
      if (op === "+") return arg;
      if (op === "-" || op === "!") {
        return { kind: "Unary", op, arg };
      }
      return arg;
    }

    case "BinaryExpression":
    case "LogicalExpression": {
      const op = normalizeBinOp(String(node.operator));
      const left = lowerExpr(node.left as AcornNode, ctx);
      const right = lowerExpr(node.right as AcornNode, ctx);
      if (op === "/") {
        const divNode: MirExpr = { kind: "DivOp", numerator: left, denominator: right, line };
        ctx.detectedDivs.push({ exprText: exprToText(divNode), line });
        return divNode;
      }
      return { kind: "Binary", op, left, right };
    }

    case "ConditionalExpression": {
      return {
        kind: "Ternary",
        test: lowerExpr(node.test as AcornNode, ctx),
        consequent: lowerExpr(node.consequent as AcornNode, ctx),
        alternate: lowerExpr(node.alternate as AcornNode, ctx),
      };
    }

    case "CallExpression": {
      const callee = node.callee as AcornNode;
      const calleePath = memberPath(callee) ?? "call";
      const args = (node.arguments as AcornNode[]) ?? [];

      const eff = classifyEffectCallee(calleePath);
      if (eff) {
        const firstArg = args[0];
        const target =
          firstArg && firstArg.type === "Literal" && typeof firstArg.value === "string"
            ? firstArg.value
            : undefined;
        recordEffect(ctx, eff, calleePath, line, target);
        return { kind: "Literal", value: 0 };
      }

      // Lower Math.min(a, b) / Math.max(a, b) / Math.abs(x) directly into exact conditional MIR
      if (calleePath === "Math.min" && args.length >= 2) {
        let acc = lowerExpr(args[0], ctx);
        for (let i = 1; i < args.length; i++) {
          const nextArg = lowerExpr(args[i], ctx);
          acc = {
            kind: "Ternary",
            test: { kind: "Binary", op: "<=", left: acc, right: nextArg },
            consequent: acc,
            alternate: nextArg,
          };
        }
        return acc;
      }

      if (calleePath === "Math.max" && args.length >= 2) {
        let acc = lowerExpr(args[0], ctx);
        for (let i = 1; i < args.length; i++) {
          const nextArg = lowerExpr(args[i], ctx);
          acc = {
            kind: "Ternary",
            test: { kind: "Binary", op: ">=", left: acc, right: nextArg },
            consequent: acc,
            alternate: nextArg,
          };
        }
        return acc;
      }

      if (calleePath === "Math.abs" && args.length === 1) {
        const inner = lowerExpr(args[0], ctx);
        return {
          kind: "Ternary",
          test: { kind: "Binary", op: ">=", left: inner, right: { kind: "Literal", value: 0 } },
          consequent: inner,
          alternate: { kind: "Unary", op: "-", arg: inner },
        };
      }

      if (
        (calleePath === "Number" ||
          calleePath === "Math.round" ||
          calleePath === "Math.floor" ||
          calleePath === "Math.ceil") &&
        args.length === 1
      ) {
        return lowerExpr(args[0], ctx);
      }

      // Inspect arguments for hidden effects or PII reads
      for (const arg of args) {
        lowerExpr(arg, ctx);
      }
      return { kind: "Literal", value: 0 };
    }

    case "NewExpression": {
      const calleePath = memberPath(node.callee as AcornNode) ?? "new";
      const eff = classifyEffectCallee(calleePath);
      if (eff) {
        recordEffect(ctx, eff, `new ${calleePath}`, line);
      }
      return { kind: "Literal", value: 0 };
    }

    case "AssignmentExpression": {
      const leftPath = memberPath(node.left as AcornNode) ?? "";
      const eff = classifyEffectCallee(leftPath);
      if (eff) {
        recordEffect(ctx, eff, leftPath, line);
      }
      return lowerExpr(node.right as AcornNode, ctx);
    }

    case "ObjectExpression": {
      // Scan properties for hidden effects or PII reads when nested inside an expression
      const props = (node.properties as AcornNode[]) ?? [];
      for (const p of props) {
        if (p.type === "Property") {
          const keyName =
            (p.key as AcornNode).type === "Identifier"
              ? String((p.key as AcornNode).name)
              : String((p.key as AcornNode).value ?? "");
          if (keyName === "dangerouslySetInnerHTML") {
            recordEffect(ctx, "eval:unsafe", "dangerouslySetInnerHTML", getLine(p));
          }
          lowerExpr(p.value as AcornNode, ctx);
        } else if (p.type === "SpreadElement") {
          lowerExpr(p.argument as AcornNode, ctx);
        }
      }
      return { kind: "Literal", value: 0 };
    }

    case "TemplateLiteral": {
      const exprs = (node.expressions as AcornNode[]) ?? [];
      for (const e of exprs) {
        lowerExpr(e, ctx);
      }
      return { kind: "Literal", value: "" };
    }

    default:
      return { kind: "Literal", value: 0 };
  }
}

function flushEffects(ctx: LowerContext, out: MirInstruction[]): void {
  if (ctx.effectBuffer.length > 0) {
    out.push(...ctx.effectBuffer);
    ctx.effectBuffer.length = 0;
  }
}

function lowerStatements(stmts: AcornNode[], ctx: LowerContext): MirInstruction[] {
  const out: MirInstruction[] = [];

  for (let idx = 0; idx < stmts.length; idx++) {
    const stmt = stmts[idx];
    const line = getLine(stmt);

    if (stmt.type === "VariableDeclaration") {
      const decls = (stmt.declarations as AcornNode[]) ?? [];
      for (const decl of decls) {
        const id = decl.id as AcornNode;
        if (id.type === "Identifier" && decl.init) {
          const expr = lowerExpr(decl.init as AcornNode, ctx);
          flushEffects(ctx, out);
          out.push({
            kind: "Assign",
            target: String(id.name),
            expr,
            line: getLine(decl),
          });
        }
      }
      continue;
    }

    if (stmt.type === "ExpressionStatement") {
      const exprNode = stmt.expression as AcornNode;
      if (exprNode.type === "AssignmentExpression") {
        const leftPath = memberPath(exprNode.left as AcornNode);
        if (leftPath) {
          const eff = classifyEffectCallee(leftPath);
          if (eff) {
            recordEffect(ctx, eff, leftPath, line);
            flushEffects(ctx, out);
            continue;
          }
          const rhs = lowerExpr(exprNode.right as AcornNode, ctx);
          flushEffects(ctx, out);
          out.push({ kind: "Assign", target: leftPath, expr: rhs, line });
          continue;
        }
      }
      lowerExpr(exprNode, ctx);
      flushEffects(ctx, out);
      continue;
    }

    if (stmt.type === "IfStatement") {
      const cond = lowerExpr(stmt.test as AcornNode, ctx);
      flushEffects(ctx, out);
      const consequent = stmt.consequent as AcornNode;
      const thenStmts =
        consequent.type === "BlockStatement"
          ? ((consequent.body as AcornNode[]) ?? [])
          : [consequent];
      const alternate = stmt.alternate as AcornNode | null;
      const elseStmts = alternate
        ? alternate.type === "BlockStatement"
          ? ((alternate.body as AcornNode[]) ?? [])
          : [alternate]
        : [];

      const thenBody = lowerStatements(thenStmts, ctx);
      const elseBody = lowerStatements(elseStmts, ctx);

      // If there are trailing statements after an early-return `if`, attach them to the fallthrough branch
      const remaining = stmts.slice(idx + 1);
      const thenAlwaysReturns = endsWithTerminator(thenBody);
      const elseAlwaysReturns = endsWithTerminator(elseBody);

      if (remaining.length > 0) {
        const tailMir = lowerStatements(remaining, ctx);
        out.push({
          kind: "Branch",
          condition: cond,
          thenBody: thenAlwaysReturns ? thenBody : [...thenBody, ...tailMir],
          elseBody: elseAlwaysReturns ? elseBody : [...elseBody, ...tailMir],
          line,
        });
        break;
      }

      out.push({
        kind: "Branch",
        condition: cond,
        thenBody,
        elseBody,
        line,
      });
      continue;
    }

    if (stmt.type === "ReturnStatement") {
      const arg = stmt.argument as AcornNode | null;
      if (arg && arg.type === "ObjectExpression") {
        let spreadSource: string | undefined;
        const fields: Record<string, MirExpr> = {};
        const props = (arg.properties as AcornNode[]) ?? [];
        for (const prop of props) {
          if (prop.type === "SpreadElement") {
            spreadSource = memberPath(prop.argument as AcornNode) ?? undefined;
          } else if (prop.type === "Property") {
            const keyNode = prop.key as AcornNode;
            const key =
              keyNode.type === "Identifier"
                ? String(keyNode.name)
                : String(keyNode.value ?? "");
            if (key === "dangerouslySetInnerHTML") {
              recordEffect(ctx, "eval:unsafe", "dangerouslySetInnerHTML", getLine(prop));
            }
            fields[key] = lowerExpr(prop.value as AcornNode, ctx);
          }
        }
        flushEffects(ctx, out);
        out.push({ kind: "ReturnObj", spreadSource, fields, line });
      } else if (arg) {
        const val = lowerExpr(arg, ctx);
        flushEffects(ctx, out);
        out.push({ kind: "ReturnObj", fields: { value: val }, line });
      } else {
        out.push({ kind: "ReturnObj", fields: {}, line });
      }
      break;
    }

    if (stmt.type === "ThrowStatement") {
      const arg = stmt.argument as AcornNode | null;
      let msg = "Runtime exception";
      if (arg && arg.type === "NewExpression") {
        const first = ((arg.arguments as AcornNode[]) ?? [])[0];
        if (first && first.type === "Literal" && typeof first.value === "string") {
          msg = first.value;
        }
      } else if (arg && arg.type === "Literal" && typeof arg.value === "string") {
        msg = arg.value;
      }
      out.push({ kind: "ThrowOp", message: msg, line });
      break;
    }

    if (stmt.type === "BlockStatement") {
      const inner = lowerStatements((stmt.body as AcornNode[]) ?? [], ctx);
      out.push(...inner);
      continue;
    }
  }

  return out;
}

function endsWithTerminator(body: MirInstruction[]): boolean {
  if (body.length === 0) return false;
  const last = body[body.length - 1];
  if (last.kind === "ReturnObj" || last.kind === "ThrowOp") return true;
  if (last.kind === "Branch") {
    return endsWithTerminator(last.thenBody) && endsWithTerminator(last.elseBody);
  }
  return false;
}

function lowerSingleFunction(
  source: string,
  fallbackName: string,
  parseErrors: string[]
): MirFunction {
  const ctx: LowerContext = {
    detectedEffects: [],
    detectedDivs: [],
    detectedPiiReads: [],
    effectBuffer: [],
  };

  if (!source.trim()) {
    return {
      name: fallbackName,
      params: ["state", "props"],
      instructions: [],
      detectedEffects: [],
      detectedDivs: [],
      detectedPiiReads: [],
    };
  }

  let ast: AcornNode;
  try {
    ast = acorn.parse(source, {
      ecmaVersion: 2022,
      sourceType: "script",
      locations: true,
    }) as unknown as AcornNode;
  } catch (err) {
    parseErrors.push(
      `${fallbackName}: ${err instanceof Error ? err.message : "Syntax error"}`
    );
    return {
      name: fallbackName,
      params: ["state", "props"],
      instructions: [],
      detectedEffects: [],
      detectedDivs: [],
      detectedPiiReads: [],
    };
  }

  const body = (ast.body as AcornNode[]) ?? [];
  const fnNode = body.find((n) => n.type === "FunctionDeclaration");
  if (fnNode) {
    const fnName =
      fnNode.id && (fnNode.id as AcornNode).type === "Identifier"
        ? String((fnNode.id as AcornNode).name)
        : fallbackName;
    const params = ((fnNode.params as AcornNode[]) ?? [])
      .filter((p) => p.type === "Identifier")
      .map((p) => String(p.name));
    const fnBody = ((fnNode.body as AcornNode)?.body as AcornNode[]) ?? [];
    const instructions = lowerStatements(fnBody, ctx);
    return {
      name: fnName,
      params: params.length > 0 ? params : ["state", "props"],
      instructions,
      detectedEffects: ctx.detectedEffects,
      detectedDivs: ctx.detectedDivs,
      detectedPiiReads: ctx.detectedPiiReads,
    };
  }

  const instructions = lowerStatements(body, ctx);
  return {
    name: fallbackName,
    params: ["state", "props"],
    instructions,
    detectedEffects: ctx.detectedEffects,
    detectedDivs: ctx.detectedDivs,
    detectedPiiReads: ctx.detectedPiiReads,
  };
}

function formatInstructions(insts: MirInstruction[], indent: string, lines: string[]): void {
  for (const inst of insts) {
    switch (inst.kind) {
      case "Assign":
        lines.push(`${indent}%${inst.target} = ${exprToText(inst.expr)}  ; L${inst.line}`);
        break;
      case "EffectCall":
        lines.push(
          `${indent}EFFECT[${inst.capability}] ${inst.callee}${inst.target ? `(${JSON.stringify(inst.target)})` : "()"}  ; L${inst.line}`
        );
        break;
      case "ThrowOp":
        lines.push(`${indent}THROW ${JSON.stringify(inst.message)}  ; L${inst.line}`);
        break;
      case "ReturnObj": {
        const parts: string[] = [];
        if (inst.spreadSource) parts.push(`...${inst.spreadSource}`);
        for (const [k, v] of Object.entries(inst.fields)) {
          parts.push(`${k}: ${exprToText(v)}`);
        }
        lines.push(`${indent}RETURN { ${parts.join(", ")} }  ; L${inst.line}`);
        break;
      }
      case "Branch":
        lines.push(`${indent}BR ${exprToText(inst.condition)} ? then : else  ; L${inst.line}`);
        lines.push(`${indent}  then:`);
        formatInstructions(inst.thenBody, `${indent}    `, lines);
        if (inst.elseBody.length > 0) {
          lines.push(`${indent}  else:`);
          formatInstructions(inst.elseBody, `${indent}    `, lines);
        }
        break;
    }
  }
}

export function formatMirProgram(transition: MirFunction, render: MirFunction): string {
  const lines: string[] = [];
  lines.push(`fn @${transition.name}(${transition.params.join(", ")}) -> NextState {`);
  formatInstructions(transition.instructions, "  ", lines);
  lines.push("}");
  if (render.instructions.length > 0) {
    lines.push("");
    lines.push(`fn @${render.name}(${render.params.join(", ")}) -> ViewProps {`);
    formatInstructions(render.instructions, "  ", lines);
    lines.push("}");
  }
  return lines.join("\n");
}

export function compileToMir(transitionSource: string, renderSource: string): MirProgram {
  const parseErrors: string[] = [];
  const transition = lowerSingleFunction(transitionSource, "transition", parseErrors);
  const render = lowerSingleFunction(renderSource, "render", parseErrors);
  const disassembly = formatMirProgram(transition, render);
  return {
    transition,
    render,
    disassembly,
    parseErrors,
  };
}
