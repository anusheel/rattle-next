import type { Metadata } from "next";
import { FormalProofsView } from "@/components/formal-proofs-view";

export const metadata: Metadata = {
  title: "Formal Proofs — rattle-next",
  description:
    "Machine-checked Lean 4.19.0 theorems (0 sorry, standard axioms only), Z3 4.8.12 SMT-LIB2 proofs, differential Lean-vs-TS oracle conformance, and SHA-256 source integrity.",
};

export default function FormalProofsPage() {
  return <FormalProofsView />;
}
