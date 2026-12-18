import attestationData from "./attestation.json";

export interface FormalGuarantee {
  id: string;
  title: string;
  description: string;
}

export interface FormalDomain {
  id: string;
  title: string;
  shortTitle: string;
  description: string;
  guarantees: FormalGuarantee[];
}

export interface LeanTheoremAttestation {
  id: string;
  name: string;
  fullName: string;
  title: string;
  domainId: string;
  guaranteeId: string;
  file: string;
  line: number;
  endLine: number;
  axioms: string[];
  summary: string;
  explanation: string;
  latex: string;
  statement: string;
}

export interface Z3CheckAttestation {
  id: string;
  file: string;
  domainId: string;
  guaranteeId: string;
  title: string;
  expected: "unsat" | "sat";
  status: "unsat" | "sat";
  passed: boolean;
  durationMs: number;
  summary: string;
  explanation: string;
  latex: string;
  source: string;
  model: string | null;
}

export interface OracleDomainStat {
  id: string;
  label: string;
  checked: number;
  mismatches: number;
}

export interface OracleSample {
  domain: string;
  input: string;
  leanOutput: string;
  tsOutput: string;
  match: boolean;
}

export interface TrackedFileHash {
  path: string;
  category: "typescript" | "lean4" | "z3";
  bytes: number;
  sha256: string;
}

export interface FormalAttestation {
  schemaVersion: string;
  generatedAt: string;
  bundleSha256: string;
  toolchain: {
    lean: string;
    leanShort: string;
    z3: string;
    z3Short: string;
    lakeBuildMs: number;
  };
  summary: {
    allVerified: boolean;
    zeroSorry: boolean;
    sorryCount: number;
    standardAxiomsOnly: boolean;
    theoremCount: number;
    z3CheckCount: number;
    z3UnsatCount: number;
    z3SatCounterexampleCount: number;
    oracleChecks: number;
    oracleMismatches: number;
    trackedFileCount: number;
  };
  domains: FormalDomain[];
  leanTheorems: LeanTheoremAttestation[];
  z3Checks: Z3CheckAttestation[];
  differentialOracle: {
    totalChecks: number;
    mismatches: number;
    durationMs: number;
    domains: OracleDomainStat[];
    samples: OracleSample[];
  };
  fileHashes: TrackedFileHash[];
}

export const FORMAL_ATTESTATION = attestationData as FormalAttestation;
