"use client";

import * as React from "react";
import {
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Copy,
  Search,
} from "lucide-react";
import { LeanCodeBlock } from "@/components/lean-code-block";
import { MathFormula } from "@/components/math-formula";
import { SiteHeader } from "@/components/site-header";
import {
  FORMAL_ATTESTATION,
  type LeanTheoremAttestation,
  type Z3CheckAttestation,
} from "@/lib/rattle/attestation";

type ViewMode = "explorer" | "oracle" | "hashes";
type ProofFilter = "all" | "lean4" | "z3";

type ProofItem =
  | { kind: "lean4"; id: string; domainId: string; guaranteeId: string; data: LeanTheoremAttestation }
  | { kind: "z3"; id: string; domainId: string; guaranteeId: string; data: Z3CheckAttestation };

export function FormalProofsView() {
  const attestation = FORMAL_ATTESTATION;

  const allItems = React.useMemo<ProofItem[]>(() => {
    const leans: ProofItem[] = attestation.leanTheorems.map((t) => ({
      kind: "lean4",
      id: t.id,
      domainId: t.domainId,
      guaranteeId: t.guaranteeId,
      data: t,
    }));
    const z3s: ProofItem[] = attestation.z3Checks.map((z) => ({
      kind: "z3",
      id: z.id,
      domainId: z.domainId,
      guaranteeId: z.guaranteeId,
      data: z,
    }));
    return [...leans, ...z3s];
  }, [attestation]);

  const [viewMode, setViewMode] = React.useState<ViewMode>("explorer");
  const [filter, setFilter] = React.useState<ProofFilter>("all");
  const [query, setQuery] = React.useState("");
  // Default to a compelling flagship theorem (`treasury_analyst_cap_enforced` or first item)
  const [selectedId, setSelectedId] = React.useState<string>("treasury_ledger_conservation");
  const [expandedDomains, setExpandedDomains] = React.useState<Record<string, boolean>>(() =>
    Object.fromEntries(attestation.domains.map((d) => [d.id, true]))
  );
  const [copiedHash, setCopiedHash] = React.useState<string | null>(null);

  const filteredItems = React.useMemo(() => {
    const q = query.trim().toLowerCase();
    return allItems.filter((item) => {
      if (filter === "lean4" && item.kind !== "lean4") return false;
      if (filter === "z3" && item.kind !== "z3") return false;
      if (!q) return true;
      const haystack =
        item.kind === "lean4"
          ? `${item.data.name} ${item.data.title} ${item.data.summary} ${item.data.file}`
          : `${item.data.title} ${item.data.summary} ${item.data.file}`;
      return haystack.toLowerCase().includes(q);
    });
  }, [allItems, filter, query]);

  const activeItem = React.useMemo(() => {
    return (
      filteredItems.find((i) => i.id === selectedId) ??
      filteredItems[0] ??
      allItems[0]
    );
  }, [filteredItems, selectedId, allItems]);

  const activeIndex = filteredItems.findIndex((i) => i.id === activeItem?.id);

  const activeDomain = attestation.domains.find((d) => d.id === activeItem?.domainId);
  const activeGuarantee = activeDomain?.guarantees.find(
    (g) => g.id === activeItem?.guaranteeId
  );

  const allExpanded = attestation.domains.every((d) => expandedDomains[d.id]);

  const toggleAllDomains = () => {
    const nextVal = !allExpanded;
    setExpandedDomains(Object.fromEntries(attestation.domains.map((d) => [d.id, nextVal])));
  };

  const stepSelection = (delta: number) => {
    if (filteredItems.length === 0) return;
    const nextIdx =
      (Math.max(0, activeIndex) + delta + filteredItems.length) % filteredItems.length;
    setSelectedId(filteredItems[nextIdx].id);
  };

  const handleCopyDigest = async (value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedHash(value);
      setTimeout(() => setCopiedHash(null), 1500);
    } catch {
      // ignore
    }
  };

  return (
    <div className="min-h-screen bg-white text-[#0D0D0D]">
      <SiteHeader />

      <main className="mx-auto max-w-[1160px] px-4 py-6 sm:px-8 sm:py-10">
        {/* Editorial Header */}
        <header className="max-w-3xl">
          <div className="flex flex-wrap items-center gap-2 text-[11.5px] sm:text-[12px] font-mono text-[#10A37F]">
            <span className="inline-block h-1.5 w-1.5 rounded-full bg-[#10A37F]" />
            <span>
              All proofs machine-checked &middot; 0 sorry &middot; standard axioms only
            </span>
          </div>
          <h1 className="mt-2 text-[24px] font-semibold tracking-[-0.03em] leading-[1.15] text-[#0D0D0D] sm:text-[36px]">
            Formal Verification &amp; Kernel Proofs
          </h1>
          <p className="mt-2 text-[13.5px] sm:text-[14px] leading-relaxed text-[#5D5D66]">
            Every core invariant in <code className="font-mono text-[12.5px] text-[#0D0D0D]">rattle-next</code> is
            proved in {attestation.toolchain.leanShort}, independently cross-checked in{" "}
            {attestation.toolchain.z3Short}, and differentially tested against the live TypeScript runtime.
          </p>
        </header>

        {/* Quiet Horizontal Metric Strip (No 4 Boxed KPI Tiles) */}
        <nav
          aria-label="Formal verification views"
          data-testid="proofs-metric-strip"
          className="mt-5 sm:mt-7 grid grid-cols-2 gap-x-4 gap-y-3 border-y border-[#E5E7EB] py-3.5 sm:flex sm:flex-wrap sm:items-stretch sm:gap-x-8"
        >
          <button
            type="button"
            data-testid="metric-lean"
            onClick={() => {
              setViewMode("explorer");
              setFilter("lean4");
            }}
            className={`group flex flex-col items-start text-left transition cursor-pointer ${
              viewMode === "explorer" && filter !== "z3"
                ? "text-[#0D0D0D]"
                : "text-[#6E6E80] hover:text-[#0D0D0D]"
            }`}
          >
            <div className="flex items-baseline gap-2">
              <span className="font-mono text-[15px] font-semibold">
                {attestation.summary.theoremCount}
              </span>
              <span className="text-[13px] font-medium">Lean 4.19.0 Theorems</span>
            </div>
            <span className="font-mono text-[11px] text-[#10A37F]">
              0 sorry &middot; standard axioms
            </span>
          </button>

          <div className="hidden w-px bg-[#E5E7EB] sm:block" />

          <button
            type="button"
            data-testid="metric-z3"
            onClick={() => {
              setViewMode("explorer");
              setFilter("z3");
            }}
            className={`group flex flex-col items-start text-left transition cursor-pointer ${
              viewMode === "explorer" && filter === "z3"
                ? "text-[#0D0D0D]"
                : "text-[#6E6E80] hover:text-[#0D0D0D]"
            }`}
          >
            <div className="flex items-baseline gap-2">
              <span className="font-mono text-[15px] font-semibold">
                {attestation.summary.z3CheckCount}
              </span>
              <span className="text-[13px] font-medium">Z3 4.8.12 SMT Proofs</span>
            </div>
            <span className="font-mono text-[11px] text-[#6E6E80]">
              {attestation.summary.z3UnsatCount} UNSAT &middot;{" "}
              {attestation.summary.z3SatCounterexampleCount} SAT witnesses
            </span>
          </button>

          <div className="hidden w-px bg-[#E5E7EB] sm:block" />

          <button
            type="button"
            data-testid="metric-oracle"
            onClick={() => setViewMode("oracle")}
            className={`group flex flex-col items-start text-left transition cursor-pointer ${
              viewMode === "oracle"
                ? "text-[#0D0D0D]"
                : "text-[#6E6E80] hover:text-[#0D0D0D]"
            }`}
          >
            <div className="flex items-baseline gap-2">
              <span className="font-mono text-[15px] font-semibold">
                {attestation.summary.oracleChecks.toLocaleString()}
              </span>
              <span className="text-[13px] font-medium">Differential Oracle Checks</span>
            </div>
            <span className="font-mono text-[11px] text-[#10A37F]">
              Lean vs. TS &middot; {attestation.summary.oracleMismatches} mismatches
            </span>
          </button>

          <div className="hidden w-px bg-[#E5E7EB] sm:block" />

          <button
            type="button"
            data-testid="metric-hashes"
            onClick={() => setViewMode("hashes")}
            className={`group flex flex-col items-start text-left transition cursor-pointer ${
              viewMode === "hashes"
                ? "text-[#0D0D0D]"
                : "text-[#6E6E80] hover:text-[#0D0D0D]"
            }`}
          >
            <div className="flex items-baseline gap-2">
              <span className="font-mono text-[15px] font-semibold">
                {attestation.summary.trackedFileCount}
              </span>
              <span className="text-[13px] font-medium">SHA-256 Bound Files</span>
            </div>
            <span className="font-mono text-[11px] text-[#6E6E80]">
              sha256:{attestation.bundleSha256.slice(0, 10)}
            </span>
          </button>
        </nav>

        {/* MODE 1: Progressive Proof Tree + Editorial Reading Pane (Reading Pane first on mobile!) */}
        {viewMode === "explorer" && (
          <section className="mt-6 sm:mt-8 grid grid-cols-1 gap-6 sm:gap-8 lg:grid-cols-12">
            {/* Left Rail on desktop, below reading pane on mobile */}
            <aside className="order-2 min-w-0 lg:order-1 lg:col-span-4 space-y-4">
              <div className="flex items-center justify-between gap-2 text-[12px]">
                <div className="flex items-center gap-3.5">
                  {(
                    [
                      ["all", `All (${allItems.length})`],
                      ["lean4", `Lean 4 (${attestation.leanTheorems.length})`],
                      ["z3", `Z3 (${attestation.z3Checks.length})`],
                    ] as const
                  ).map(([val, label]) => (
                    <button
                      key={val}
                      type="button"
                      onClick={() => setFilter(val)}
                      className={`pb-0.5 transition cursor-pointer ${
                        filter === val
                          ? "border-b border-[#0D0D0D] font-medium text-[#0D0D0D]"
                          : "text-[#6E6E80] hover:text-[#0D0D0D]"
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>

                <button
                  type="button"
                  onClick={toggleAllDomains}
                  className="text-[11px] text-[#6E6E80] transition hover:text-[#0D0D0D] cursor-pointer"
                >
                  {allExpanded ? "Collapse" : "Expand"}
                </button>
              </div>

              <div className="relative">
                <Search className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-[#8E8EA0]" />
                <input
                  type="text"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Filter theorems..."
                  aria-label="Filter theorems"
                  className="w-full rounded-md border border-[#E5E7EB] bg-white py-1.5 pr-3 pl-8 text-[12.5px] text-[#0D0D0D] placeholder:text-[#8E8EA0] focus:border-[#8E8EA0] focus:outline-none"
                />
              </div>

              <div className="space-y-4" data-testid="proof-tree">
                {attestation.domains.map((domain) => {
                  const domainItems = filteredItems.filter((i) => i.domainId === domain.id);
                  if (domainItems.length === 0) return null;
                  const isOpen = expandedDomains[domain.id] ?? true;

                  return (
                    <div key={domain.id} className="space-y-1.5">
                      <button
                        type="button"
                        onClick={() =>
                          setExpandedDomains((prev) => ({ ...prev, [domain.id]: !isOpen }))
                        }
                        className="flex w-full items-center justify-between py-1 text-left cursor-pointer"
                      >
                        <span className="text-[11px] font-medium uppercase tracking-[0.08em] text-[#6E6E80]">
                          {domain.shortTitle}
                        </span>
                        <ChevronDown
                          className={`h-3.5 w-3.5 text-[#8E8EA0] transition-transform ${
                            isOpen ? "" : "-rotate-90"
                          }`}
                        />
                      </button>

                      {isOpen && (
                        <div className="space-y-0.5 border-l border-[#E5E7EB] pl-2.5">
                          {domainItems.map((item) => {
                            const isSelected = activeItem?.id === item.id;
                            const label =
                              item.kind === "lean4" ? item.data.name : item.data.title;
                            const statusLabel =
                              item.kind === "lean4"
                                ? "Q.E.D."
                                : item.data.status.toUpperCase();

                            return (
                              <button
                                key={item.id}
                                type="button"
                                data-testid={`proof-item-${item.id}`}
                                onClick={() => setSelectedId(item.id)}
                                className={`group relative flex w-full items-center justify-between gap-2 rounded-md px-2.5 py-1.5 text-left transition cursor-pointer ${
                                  isSelected
                                    ? "bg-white text-[#0D0D0D] shadow-2xs ring-1 ring-[#E5E7EB]"
                                    : "text-[#5D5D66] hover:bg-white/60 hover:text-[#0D0D0D]"
                                }`}
                              >
                                {isSelected && (
                                  <span className="absolute top-1.5 bottom-1.5 -left-[11px] w-[2px] rounded-full bg-[#10A37F]" />
                                )}
                                <span
                                  className={`truncate text-[12.5px] ${
                                    item.kind === "lean4" ? "font-mono text-[11.5px]" : ""
                                  } ${isSelected ? "font-medium" : ""}`}
                                >
                                  {label}
                                </span>
                                <span
                                  className={`shrink-0 font-mono text-[10px] ${
                                    statusLabel === "SAT"
                                      ? "text-[#DC2626]"
                                      : "text-[#10A37F]"
                                  }`}
                                >
                                  {statusLabel}
                                </span>
                              </button>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </aside>

            {/* Right Reading Pane: Editorial Theorem / Z3 Proof Sheet (Top on mobile!) */}
            <article
              data-testid="proof-inspector"
              className="order-1 min-w-0 lg:order-2 lg:col-span-8 rounded-2xl border border-[#E5E7EB] bg-white p-4 sm:p-9"
            >
              {activeItem && (
                <div className="space-y-6">
                  {/* Breadcrumb & Step Controls */}
                  <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#F0F0F2] pb-4 text-[12px] text-[#6E6E80]">
                    <div className="flex items-center gap-1.5">
                      <span>{activeDomain?.title}</span>
                      <span className="text-[#D1D5DB]">/</span>
                      <span className="text-[#5D5D66]">{activeGuarantee?.title}</span>
                    </div>

                    <div className="flex items-center gap-2 font-mono text-[11px]">
                      <span>
                        {activeIndex + 1} / {filteredItems.length}
                      </span>
                      <button
                        type="button"
                        aria-label="Previous proof"
                        onClick={() => stepSelection(-1)}
                        className="rounded border border-[#E5E7EB] p-1 text-[#5D5D66] transition hover:bg-[#F7F7F8] hover:text-[#0D0D0D] cursor-pointer"
                      >
                        <ChevronLeft className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        aria-label="Next proof"
                        onClick={() => stepSelection(1)}
                        className="rounded border border-[#E5E7EB] p-1 text-[#5D5D66] transition hover:bg-[#F7F7F8] hover:text-[#0D0D0D] cursor-pointer"
                      >
                        <ChevronRight className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>

                  {/* Title & BLUF Summary */}
                  <div>
                    <div className="flex flex-wrap items-center gap-2.5 text-[11.5px] font-mono">
                      <span className="text-[#10A37F]">
                        {activeItem.kind === "lean4"
                          ? `${attestation.toolchain.leanShort} · Q.E.D.`
                          : `${attestation.toolchain.z3Short} · ${activeItem.data.status.toUpperCase()} (${activeItem.data.durationMs}ms)`}
                      </span>
                      {activeItem.kind === "lean4" && (
                        <>
                          <span className="text-[#D1D5DB]">&middot;</span>
                          <span className="text-[#6E6E80]">0 sorry</span>
                          <span className="text-[#D1D5DB]">&middot;</span>
                          <span className="text-[#6E6E80]">
                            Axioms:{" "}
                            {activeItem.data.axioms.length === 0
                              ? "none (pure)"
                              : activeItem.data.axioms.join(", ")}
                          </span>
                        </>
                      )}
                    </div>

                    <h2 className="mt-2 text-[20px] sm:text-[24px] font-semibold leading-[1.2] tracking-[-0.025em] text-[#0D0D0D]">
                      {activeItem.data.title}
                    </h2>

                    {activeItem.kind === "lean4" && (
                      <div className="mt-1 font-mono text-[12px] text-[#6E6E80]">
                        {activeItem.data.fullName}
                      </div>
                    )}

                    <p className="mt-4 text-[14.5px] leading-relaxed text-[#0D0D0D]">
                      {activeItem.data.summary}
                    </p>
                    <p className="mt-2 text-[13.5px] leading-relaxed text-[#6E6E80]">
                      {activeItem.data.explanation}
                    </p>
                  </div>

                  {/* KaTeX Mathematical Statement */}
                  <div className="space-y-2">
                    <div className="text-[11px] font-medium uppercase tracking-[0.08em] text-[#6E6E80]">
                      Formal Statement
                    </div>
                    <div
                      data-testid="katex-statement"
                      className="rounded-lg border border-[#E5E7EB] bg-[#F7F7F8] px-5 py-4"
                    >
                      <MathFormula latex={activeItem.data.latex} displayMode />
                    </div>
                  </div>

                  {/* Lean 4 Proof OR Z3 SMT-LIB2 Script */}
                  {activeItem.kind === "lean4" ? (
                    <div className="space-y-2">
                      <div className="text-[11px] font-medium uppercase tracking-[0.08em] text-[#6E6E80]">
                        Machine-Checked Lean 4 Proof
                      </div>
                      <LeanCodeBlock
                        code={activeItem.data.statement}
                        language="lean4"
                        startLine={activeItem.data.line}
                        fileLabel={`${activeItem.data.file}:${activeItem.data.line}`}
                        metaRight={
                          <span className="text-[#10A37F]">
                            0 sorry &middot; [
                            {activeItem.data.axioms.join(", ")}]
                          </span>
                        }
                      />
                    </div>
                  ) : (
                    <div className="space-y-4">
                      <div className="space-y-2">
                        <div className="text-[11px] font-medium uppercase tracking-[0.08em] text-[#6E6E80]">
                          SMT-LIB2 Formula
                        </div>
                        <LeanCodeBlock
                          code={activeItem.data.source}
                          language="smt2"
                          startLine={1}
                          fileLabel={activeItem.data.file}
                          metaRight={
                            <span className="text-[#10A37F]">
                              verdict: {activeItem.data.status} &middot;{" "}
                              {activeItem.data.durationMs}ms
                            </span>
                          }
                        />
                      </div>

                      {activeItem.data.model && (
                        <div className="space-y-2">
                          <div className="text-[11px] font-medium uppercase tracking-[0.08em] text-[#DC2626]">
                            Z3 Synthesized Counterexample Model
                          </div>
                          <pre className="overflow-x-auto rounded-lg border border-[#E5E7EB] bg-[#F7F7F8] p-4 font-mono text-[11.5px] leading-relaxed text-[#0D0D0D]">
                            {activeItem.data.model}
                          </pre>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              )}
            </article>
          </section>
        )}

        {/* MODE 2: Differential Lean-vs-TS Oracle Conformance */}
        {viewMode === "oracle" && (
          <section
            data-testid="oracle-panel"
            className="mt-8 rounded-2xl border border-[#E5E7EB] bg-white p-6 sm:p-9 space-y-7"
          >
            <div className="flex flex-wrap items-baseline justify-between gap-4 border-b border-[#F0F0F2] pb-5">
              <div>
                <div className="font-mono text-[11.5px] text-[#10A37F]">
                  lake exe rattle_oracle &middot;{" "}
                  {attestation.differentialOracle.totalChecks.toLocaleString()} vectors &middot;{" "}
                  {attestation.differentialOracle.durationMs}ms
                </div>
                <h2 className="mt-1.5 font-semibold tracking-[-0.02em] text-3xl tracking-tight text-[#0D0D0D]">
                  Differential Lean 4 vs. TypeScript Conformance
                </h2>
                <p className="mt-2 max-w-2xl text-[13.5px] leading-relaxed text-[#5D5D66]">
                  The compiled Lean 4 specification executable (<code className="font-mono text-[12px]">rattle_oracle</code>)
                  and the live JavaScript transition functions in <code className="font-mono text-[12px]">src/lib/rattle/scenarios.ts</code>{" "}
                  are evaluated on identical boundary and randomized test vectors to guarantee zero semantic drift.
                </p>
              </div>
              <div className="font-mono text-[13px] font-semibold text-[#10A37F]">
                {attestation.differentialOracle.mismatches} divergences
              </div>
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
              {attestation.differentialOracle.domains.map((d) => (
                <div
                  key={d.id}
                  className="rounded-lg border border-[#E5E7EB] bg-[#F7F7F8] px-4 py-3.5"
                >
                  <div className="text-[12.5px] font-medium text-[#0D0D0D]">{d.label}</div>
                  <div className="mt-1.5 flex items-baseline justify-between font-mono">
                    <span className="text-lg font-semibold text-[#0D0D0D]">
                      {d.checked.toLocaleString()}
                    </span>
                    <span className="text-[11px] text-[#10A37F]">
                      {d.mismatches} mismatches
                    </span>
                  </div>
                </div>
              ))}
            </div>

            <div className="space-y-2.5">
              <div className="text-[11px] font-medium uppercase tracking-[0.08em] text-[#6E6E80]">
                Sample Cross-Verified Vectors
              </div>
              <div className="overflow-x-auto rounded-lg border border-[#E5E7EB]">
                <table className="w-full text-left text-[12px]">
                  <thead className="border-b border-[#E5E7EB] bg-[#F7F7F8] text-[11px] text-[#6E6E80]">
                    <tr>
                      <th className="px-3.5 py-2.5 font-medium">Domain</th>
                      <th className="px-3.5 py-2.5 font-medium">Input Vector</th>
                      <th className="px-3.5 py-2.5 font-medium">Lean 4 Oracle</th>
                      <th className="px-3.5 py-2.5 font-medium">TypeScript Runtime</th>
                      <th className="px-3.5 py-2.5 font-medium text-right">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#F0F0F2] font-mono text-[11.5px]">
                    {attestation.differentialOracle.samples.map((s, idx) => (
                      <tr key={idx} className="bg-white">
                        <td className="px-3.5 py-2.5 font-sans font-medium text-[#0D0D0D] capitalize">
                          {s.domain}
                        </td>
                        <td className="px-3.5 py-2.5 text-[#5D5D66]">{s.input}</td>
                        <td className="px-3.5 py-2.5 text-[#0D0D0D]">{s.leanOutput}</td>
                        <td className="px-3.5 py-2.5 text-[#0D0D0D]">{s.tsOutput}</td>
                        <td className="px-3.5 py-2.5 text-right text-[#10A37F]">
                          {s.match ? "MATCH" : "DRIFT"}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </section>
        )}

        {/* MODE 3: SHA-256 Source-to-Proof File Integrity Table */}
        {viewMode === "hashes" && (
          <section
            data-testid="hashes-panel"
            className="mt-8 rounded-2xl border border-[#E5E7EB] bg-white p-6 sm:p-9 space-y-6"
          >
            <div className="flex flex-wrap items-baseline justify-between gap-4 border-b border-[#F0F0F2] pb-5">
              <div>
                <div className="font-mono text-[11.5px] text-[#10A37F]">
                  bundle sha256:{attestation.bundleSha256}
                </div>
                <h2 className="mt-1.5 font-semibold tracking-[-0.02em] text-3xl tracking-tight text-[#0D0D0D]">
                  SHA-256 Source-to-Proof Binding
                </h2>
                <p className="mt-2 max-w-2xl text-[13.5px] leading-relaxed text-[#5D5D66]">
                  Every verifier module, Lean 4 proof file, and Z3 script is cryptographically hashed
                  during <code className="font-mono text-[12px]">npm run verify:formal</code> and asserted live
                  in <code className="font-mono text-[12px]">vitest</code> so proofs cannot drift silently from runtime code.
                </p>
              </div>
            </div>

            <div className="overflow-x-auto rounded-lg border border-[#E5E7EB]">
              <table className="w-full text-left text-[12px]">
                <thead className="border-b border-[#E5E7EB] bg-[#F7F7F8] text-[11px] text-[#6E6E80]">
                  <tr>
                    <th className="px-4 py-2.5 font-medium">File Path</th>
                    <th className="px-4 py-2.5 font-medium">Layer</th>
                    <th className="px-4 py-2.5 font-medium text-right">Size</th>
                    <th className="px-4 py-2.5 font-medium">SHA-256 Digest</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#F0F0F2] font-mono text-[11.5px]">
                  {attestation.fileHashes.map((entry) => (
                    <tr key={entry.path} className="bg-white hover:bg-[#F7F7F8]/70">
                      <td className="px-4 py-2 text-[#0D0D0D]">{entry.path}</td>
                      <td className="px-4 py-2 font-sans text-[12px] text-[#6E6E80]">
                        {entry.category === "lean4"
                          ? "Lean 4"
                          : entry.category === "z3"
                            ? "Z3 SMT"
                            : "TypeScript"}
                      </td>
                      <td className="px-4 py-2 text-right text-[#6E6E80]">
                        {(entry.bytes / 1024).toFixed(1)} KB
                      </td>
                      <td className="px-4 py-2">
                        <div className="flex items-center justify-between gap-2">
                          <span className="truncate text-[#5D5D66]">{entry.sha256}</span>
                          <button
                            type="button"
                            onClick={() => handleCopyDigest(entry.sha256)}
                            aria-label={`Copy hash for ${entry.path}`}
                            className="shrink-0 text-[#8E8EA0] transition hover:text-[#0D0D0D] cursor-pointer"
                          >
                            {copiedHash === entry.sha256 ? (
                              <Check className="h-3.5 w-3.5 text-[#10A37F]" />
                            ) : (
                              <Copy className="h-3.5 w-3.5" />
                            )}
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        )}
      </main>
    </div>
  );
}
