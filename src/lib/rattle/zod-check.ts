import { z, type ZodTypeAny } from "zod";
import type { PrimitiveValue, RattleContract, SchemaField } from "./types";

function fieldToZod(field: SchemaField): ZodTypeAny {
  if (field.type === "number") {
    let schema = z.number().finite();
    if (typeof field.min === "number") schema = schema.min(field.min);
    if (typeof field.max === "number") schema = schema.max(field.max);
    return schema;
  }
  if (field.type === "boolean") {
    return z.boolean();
  }
  if (field.values && field.values.length > 0) {
    return z.enum(field.values as [string, ...string[]]);
  }
  return z.string();
}

export interface ZodValidationReport {
  passed: boolean;
  schemaSummary: string;
  validatedPayload: Record<string, PrimitiveValue>;
  issues: string[];
}

/**
 * Runs a REAL Zod schema check (exactly what a normal Generative UI SDK does
 * before mounting an agent-emitted component). Shows why type/shape validation
 * passes even when cross-field arithmetic, RBAC, totality, or egress bugs exist.
 */
export function runNormalUiSdkZodCheck(
  contract: RattleContract,
  stateValues: Record<string, PrimitiveValue>,
  propValues: Record<string, PrimitiveValue>
): ZodValidationReport {
  const shape: Record<string, ZodTypeAny> = {};
  const payload: Record<string, PrimitiveValue> = {};
  const summaryParts: string[] = [];

  for (const [key, field] of Object.entries(contract.stateSchema)) {
    shape[key] = fieldToZod(field);
    payload[key] = stateValues[key];
    summaryParts.push(`${key}: ${formatFieldType(field)}`);
  }
  for (const [key, field] of Object.entries(contract.propsSchema)) {
    shape[key] = fieldToZod(field);
    payload[key] = propValues[key];
    summaryParts.push(`${key}: ${formatFieldType(field)}`);
  }

  const schema = z.object(shape);
  const parsed = schema.safeParse(payload);

  return {
    passed: parsed.success,
    schemaSummary: `z.object({ ${summaryParts.join(", ")} })`,
    validatedPayload: payload,
    issues: parsed.success
      ? []
      : parsed.error.issues.map((iss) => `${iss.path.join(".")}: ${iss.message}`),
  };
}

function formatFieldType(field: SchemaField): string {
  if (field.type === "number") {
    const bounds: string[] = [];
    if (typeof field.min === "number") bounds.push(`.min(${field.min})`);
    if (typeof field.max === "number") bounds.push(`.max(${field.max})`);
    return `z.number()${bounds.join("")}`;
  }
  if (field.type === "boolean") return "z.boolean()";
  if (field.values?.length) {
    return `z.enum([${field.values.map((v) => `"${v}"`).join(", ")}])`;
  }
  return "z.string()";
}
