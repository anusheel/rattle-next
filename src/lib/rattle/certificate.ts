import { canonicalJson, sha256Hex } from "./sha256";
import type { ProofCertificate } from "./types";

export function recomputeCertificateHash(cert: ProofCertificate): string {
  const payload = {
    version: cert.version,
    contractId: cert.contractId,
    componentName: cert.componentName,
    mirHash: cert.mirHash,
    requires: undefined,
    obligations: cert.obligations.map((o) => ({
      id: o.id,
      kind: o.kind,
      clause: o.clause,
      status: o.status,
    })),
  };
  return sha256Hex(canonicalJson(payload));
}

export function formatShortHash(hex: string): string {
  return hex.slice(0, 12);
}

export function serializeCertificateJson(cert: ProofCertificate): string {
  return JSON.stringify(
    {
      version: cert.version,
      component: cert.componentName,
      verified: cert.verified,
      sha256: cert.sha256,
      mirHash: cert.mirHash,
      solverTimeMs: cert.solverTimeMs,
      pathsAnalyzed: cert.totalPathsAnalyzed,
      declaredEffects: cert.declaredEffects,
      detectedEffects: cert.detectedEffects,
      obligations: cert.obligations.map((o) => ({
        id: o.id,
        kind: o.kind,
        clause: o.clause,
        status: o.status,
        durationMs: o.durationMs,
        counterexample: o.counterexample,
      })),
    },
    null,
    2
  );
}
