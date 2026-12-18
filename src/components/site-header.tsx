"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { FORMAL_ATTESTATION } from "@/lib/rattle/attestation";

export function SiteHeader() {
  const pathname = usePathname();
  const isProofs = pathname?.startsWith("/proofs");

  return (
    <header className="sticky top-0 z-20 border-b border-[#E5E7EB] bg-white/90 backdrop-blur-md">
      <div className="mx-auto flex h-14 max-w-[1160px] items-center justify-between gap-2 px-4 sm:px-8">
        <div className="flex min-w-0 items-center gap-3 sm:gap-8">
          <Link
            href="/"
            className="flex shrink-0 items-center gap-2 text-[#0D0D0D] transition hover:opacity-75"
          >
            <span className="h-2 w-2 rounded-full bg-[#0D0D0D]" aria-hidden="true" />
            <span className="text-[14.5px] sm:text-[15px] font-semibold tracking-[-0.03em] whitespace-nowrap">
              rattle-next
            </span>
          </Link>

          <nav aria-label="Primary" className="flex items-center gap-1 text-[13px] sm:text-[13.5px]">
            <Link
              href="/"
              data-testid="nav-workbench"
              className={`rounded-full px-2.5 sm:px-3 py-1 whitespace-nowrap transition ${
                !isProofs
                  ? "bg-[#F7F7F8] font-medium text-[#0D0D0D]"
                  : "text-[#5D5D66] hover:text-[#0D0D0D]"
              }`}
            >
              Workbench
            </Link>

            <Link
              href="/proofs"
              data-testid="nav-proofs"
              className={`flex items-center gap-1.5 rounded-full px-2.5 sm:px-3 py-1 whitespace-nowrap transition ${
                isProofs
                  ? "bg-[#F7F7F8] font-medium text-[#0D0D0D]"
                  : "text-[#5D5D66] hover:text-[#0D0D0D]"
              }`}
            >
              <span>
                <span className="hidden sm:inline">Formal </span>Proofs
              </span>
              <span className="font-mono text-[11px] text-[#10A37F]">
                {FORMAL_ATTESTATION.summary.theoremCount}
              </span>
            </Link>
          </nav>
        </div>

        <a
          href="https://github.com/anusheel/rattle-next"
          target="_blank"
          rel="noreferrer"
          className="shrink-0 rounded-full px-2.5 sm:px-3 py-1 text-[12.5px] sm:text-[13px] font-medium text-[#5D5D66] transition hover:bg-[#F7F7F8] hover:text-[#0D0D0D] whitespace-nowrap"
        >
          GitHub
        </a>
      </div>
    </header>
  );
}
