export type EffectCapability =
  | "state:read"
  | "state:write"
  | "ui:render"
  | "net:none"
  | "net:fetch"
  | "storage:write"
  | "dom:cookie"
  | "eval:unsafe"
  | "pii:redact"
  | "pii:expose";

export type PrimitiveValue = number | boolean | string;

export interface SchemaField {
  type: "number" | "boolean" | "enum";
  values?: string[];
  min?: number;
  max?: number;
  label?: string;
  pii?: boolean;
}

export interface RattleContract {
  id: string;
  name: string;
  tagline: string;
  total: boolean;
  effects: EffectCapability[];
  stateSchema: Record<string, SchemaField>;
  propsSchema: Record<string, SchemaField>;
  initialState: Record<string, PrimitiveValue>;
  sampleProps: Record<string, PrimitiveValue>;
  requires: string[];
  ensures: string[];
  transitionSource: string;
  renderSource: string;
}

export type MirBinOp =
  | "+"
  | "-"
  | "*"
  | "/"
  | "=="
  | "!="
  | "<"
  | "<="
  | ">"
  | ">="
  | "&&"
  | "||";

export type MirExpr =
  | { kind: "Literal"; value: PrimitiveValue }
  | { kind: "Var"; name: string }
  | { kind: "Unary"; op: "-" | "!"; arg: MirExpr }
  | { kind: "Binary"; op: MirBinOp; left: MirExpr; right: MirExpr }
  | { kind: "Ternary"; test: MirExpr; consequent: MirExpr; alternate: MirExpr }
  | { kind: "DivOp"; numerator: MirExpr; denominator: MirExpr; line: number }
  | { kind: "IndexOp"; object: string; index: MirExpr; line: number }
  | { kind: "FieldRead"; object: string; field: string; isPii: boolean; line: number };

export type MirInstruction =
  | { kind: "Assign"; target: string; expr: MirExpr; line: number }
  | {
      kind: "Branch";
      condition: MirExpr;
      thenBody: MirInstruction[];
      elseBody: MirInstruction[];
      line: number;
    }
  | {
      kind: "ReturnObj";
      spreadSource?: string;
      fields: Record<string, MirExpr>;
      line: number;
    }
  | {
      kind: "EffectCall";
      capability: EffectCapability;
      callee: string;
      target?: string;
      line: number;
    }
  | { kind: "ThrowOp"; message: string; line: number };

export interface MirFunction {
  name: string;
  params: string[];
  instructions: MirInstruction[];
  detectedEffects: Array<{
    capability: EffectCapability;
    callee: string;
    target?: string;
    line: number;
  }>;
  detectedDivs: Array<{ exprText: string; line: number }>;
  detectedPiiReads: Array<{ object: string; field: string; line: number }>;
}

export interface MirProgram {
  transition: MirFunction;
  render: MirFunction;
  disassembly: string;
  parseErrors: string[];
}

export interface Counterexample {
  state: Record<string, PrimitiveValue>;
  props: Record<string, PrimitiveValue>;
  actualNext?: Record<string, unknown>;
  reason: string;
}

export interface ProofObligation {
  id: string;
  kind: "ensures" | "totality" | "effect" | "pii" | "syntax";
  clause: string;
  status: "PROVED" | "REFUTED";
  durationMs: number;
  trace: string[];
  counterexample?: Counterexample;
}

export interface ProofCertificate {
  version: "rattle-next/v1";
  contractId: string;
  componentName: string;
  verified: boolean;
  sha256: string;
  mirHash: string;
  verifiedAt: string;
  solverTimeMs: number;
  totalPathsAnalyzed: number;
  declaredEffects: EffectCapability[];
  detectedEffects: EffectCapability[];
  obligations: ProofObligation[];
  mir: MirProgram;
}

export type FormulaExpr =
  | { kind: "Implies"; left: FormulaExpr; right: FormulaExpr }
  | { kind: "Binary"; op: MirBinOp; left: FormulaExpr; right: FormulaExpr }
  | { kind: "Unary"; op: "-" | "!"; arg: FormulaExpr }
  | { kind: "Var"; name: string }
  | { kind: "Literal"; value: PrimitiveValue };
