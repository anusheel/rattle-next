"use client";

import * as React from "react";
import Link from "next/link";
import { ArrowRight, Lock } from "lucide-react";
import { formatShortHash } from "./certificate";
import type { ProofCertificate } from "./types";

export interface RattleGateProps {
  certificate: ProofCertificate;
  allowUnproved: boolean;
  onToggleUnproved: (next: boolean) => void;
  children: React.ReactNode;
}

export function RattleGate({
  certificate,
  allowUnproved,
  onToggleUnproved,
  children,
}: RattleGateProps) {
  const failedCount = certificate.obligations.filter((o) => o.status === "REFUTED").length;

  if (!certificate.verified && !allowUnproved) {
    return (
      <div
        data-testid="rattle-gate-blocked"
        className="flex h-full min-h-[210px] sm:min-h-[380px] flex-col items-center justify-center rounded-2xl border border-[#E5E7EB] bg-[#F7F7F8] px-5 py-7 sm:px-8 sm:py-12 text-center"
      >
        <div className="flex h-11 w-11 items-center justify-center rounded-full border border-[#E5E7EB] bg-white text-[#DC2626]">
          <Lock className="h-4 w-4" />
        </div>

        <h2 className="mt-5 text-[17px] font-semibold tracking-[-0.02em] text-[#0D0D0D]">
          Mount blocked by &lt;RattleGate&gt;
        </h2>

        <p className="mt-2 max-w-[340px] text-[13.5px] leading-relaxed text-[#5D5D66]">
          Fail-closed runtime gate refused to render this agent component after{" "}
          <span className="font-medium text-[#DC2626]">{failedCount} proof failures</span>.
        </p>

        <button
          type="button"
          onClick={() => onToggleUnproved(true)}
          className="mt-6 rounded-full border border-[#E5E7EB] bg-white px-4 py-1.5 text-[12.5px] font-medium text-[#0D0D0D] transition hover:bg-[#F0F0F2] cursor-pointer"
        >
          Bypass gate (--unproved)
        </button>
      </div>
    );
  }

  return (
    <div
      data-testid={certificate.verified ? "rattle-gate-verified" : "rattle-gate-unproved"}
      className="flex h-full flex-col overflow-hidden rounded-2xl border border-[#E5E7EB] bg-white"
    >
      {certificate.verified ? (
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#F0F0F2] px-4 py-3 sm:px-6 sm:py-3.5">
          <div className="flex items-center gap-2 text-[12.5px]">
            <span className="h-2 w-2 rounded-full bg-[#10A37F]" />
            <span className="font-medium text-[#0D0D0D]">Mounted by &lt;RattleGate&gt;</span>
          </div>
          <Link
            href="/proofs"
            title={certificate.sha256}
            className="inline-flex items-center gap-1 font-mono text-[11px] text-[#5D5D66] transition hover:text-[#10A37F]"
          >
            <span>sha256:{formatShortHash(certificate.sha256)}</span>
            <ArrowRight className="h-3 w-3" />
          </Link>
        </div>
      ) : (
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#F0F0F2] bg-[#FEF2F2] px-4 py-3 sm:px-6">
          <span className="text-[12px] text-[#991B1B]">
            <strong className="font-medium">Unproved preview</strong> ({failedCount} failed invariants active)
          </span>
          <button
            type="button"
            onClick={() => onToggleUnproved(false)}
            className="text-[12px] font-medium text-[#0D0D0D] underline underline-offset-4 cursor-pointer"
          >
            Re-lock gate
          </button>
        </div>
      )}

      <div className="flex-1 p-4 sm:p-6">{children}</div>
    </div>
  );
}
