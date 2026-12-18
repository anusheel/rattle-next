"use client";

import * as React from "react";
import { Check, Copy } from "lucide-react";

type CodeLang = "lean4" | "smt2";

interface Token {
  text: string;
  className?: string;
}

const LEAN_KEYWORDS = new Set([
  "theorem",
  "lemma",
  "def",
  "structure",
  "inductive",
  "where",
  "by",
  "namespace",
  "end",
  "import",
  "open",
  "if",
  "then",
  "else",
  "let",
  "in",
  "match",
  "with",
  "fun",
  "forall",
  "exists",
  "have",
  "show",
  "from",
  "deriving",
  "private",
]);

const LEAN_TACTICS = new Set([
  "omega",
  "decide",
  "simp",
  "simp_all",
  "dsimp",
  "only",
  "cases",
  "split",
  "intro",
  "exact",
  "refine",
  "unfold",
  "rw",
  "rfl",
  "constructor",
  "rename_i",
  "absurd",
]);

const LEAN_TYPES = new Set([
  "Int",
  "Nat",
  "Bool",
  "String",
  "List",
  "Option",
  "Prop",
  "Unit",
  "ProofCertificate",
  "TreasuryState",
  "TreasuryProps",
  "TreasuryNext",
  "TreasuryRole",
  "CartState",
  "CartProps",
  "CartNext",
  "EffectCap",
  "CompRole",
  "CompState",
  "CompProps",
  "CompNext",
]);

const SMT_KEYWORDS = new Set([
  "set-logic",
  "declare-const",
  "declare-fun",
  "define-fun",
  "assert",
  "check-sat",
  "get-model",
  "ite",
  "and",
  "or",
  "not",
  "let",
  "forall",
  "exists",
]);

const SMT_TYPES = new Set(["Int", "Real", "Bool", "QF_LIA", "QF_NRA", "true", "false"]);

function tokenizeLeanLine(line: string): Token[] {
  const tokens: Token[] = [];
  let i = 0;

  while (i < line.length) {
    // Line comment `--`
    if (line[i] === "-" && line[i + 1] === "-") {
      tokens.push({ text: line.slice(i), className: "text-[#8E8EA0] italic" });
      break;
    }
    // Doc / block comment `/-- ... -/`
    if (line[i] === "/" && line[i + 1] === "-") {
      tokens.push({ text: line.slice(i), className: "text-[#8E8EA0] italic" });
      break;
    }
    // String literal
    if (line[i] === '"') {
      let j = i + 1;
      while (j < line.length && line[j] !== '"') {
        if (line[j] === "\\") j++;
        j++;
      }
      tokens.push({
        text: line.slice(i, j + 1),
        className: "text-[#D9B97E]",
      });
      i = j + 1;
      continue;
    }
    // Unicode logic / math operators
    if (/[∀∃→↔∧∨≠≤≥¬⟨⟩∈∉▸←⇒·]/.test(line[i])) {
      tokens.push({ text: line[i], className: "text-[#10A37F]" });
      i++;
      continue;
    }
    // := operator
    if (line[i] === ":" && line[i + 1] === "=") {
      tokens.push({ text: ":=", className: "text-[#10A37F]" });
      i += 2;
      continue;
    }
    // Identifiers / keywords
    if (/[A-Za-z_]/.test(line[i])) {
      let j = i + 1;
      while (j < line.length && /[A-Za-z0-9_']/.test(line[j])) j++;
      const word = line.slice(i, j);
      if (LEAN_KEYWORDS.has(word)) {
        tokens.push({ text: word, className: "text-[#E4A589] font-medium" });
      } else if (LEAN_TACTICS.has(word)) {
        tokens.push({ text: word, className: "text-[#10A37F]" });
      } else if (LEAN_TYPES.has(word)) {
        tokens.push({ text: word, className: "text-[#B6C7E8]" });
      } else if (word === "true" || word === "false" || word === "some" || word === "none") {
        tokens.push({ text: word, className: "text-[#D9B97E]" });
      } else {
        tokens.push({ text: word, className: "text-[#ECECF1]" });
      }
      i = j;
      continue;
    }
    // Numbers
    if (/[0-9]/.test(line[i])) {
      let j = i + 1;
      while (j < line.length && /[0-9.]/.test(line[j])) j++;
      tokens.push({ text: line.slice(i, j), className: "text-[#D9B97E]" });
      i = j;
      continue;
    }
    // Punctuation / whitespace
    tokens.push({ text: line[i], className: "text-[#8E8EA0]" });
    i++;
  }
  return tokens;
}

function tokenizeSmtLine(line: string): Token[] {
  const tokens: Token[] = [];
  let i = 0;

  while (i < line.length) {
    if (line[i] === ";") {
      tokens.push({ text: line.slice(i), className: "text-[#8E8EA0] italic" });
      break;
    }
    if (/[A-Za-z_]/.test(line[i])) {
      let j = i + 1;
      while (j < line.length && /[A-Za-z0-9_-]/.test(line[j])) j++;
      const word = line.slice(i, j);
      if (SMT_KEYWORDS.has(word)) {
        tokens.push({ text: word, className: "text-[#E4A589] font-medium" });
      } else if (SMT_TYPES.has(word)) {
        tokens.push({ text: word, className: "text-[#B6C7E8]" });
      } else {
        tokens.push({ text: word, className: "text-[#ECECF1]" });
      }
      i = j;
      continue;
    }
    if (/[0-9]/.test(line[i])) {
      let j = i + 1;
      while (j < line.length && /[0-9.]/.test(line[j])) j++;
      tokens.push({ text: line.slice(i, j), className: "text-[#D9B97E]" });
      i = j;
      continue;
    }
    if (/[=<>+\-*/]/.test(line[i])) {
      tokens.push({ text: line[i], className: "text-[#10A37F]" });
      i++;
      continue;
    }
    tokens.push({ text: line[i], className: "text-[#8E8EA0]" });
    i++;
  }
  return tokens;
}

interface LeanCodeBlockProps {
  code: string;
  language?: CodeLang;
  startLine?: number;
  fileLabel?: string;
  metaRight?: React.ReactNode;
}

export function LeanCodeBlock({
  code,
  language = "lean4",
  startLine = 1,
  fileLabel,
  metaRight,
}: LeanCodeBlockProps) {
  const [copied, setCopied] = React.useState(false);
  const lines = React.useMemo(() => code.split("\n"), [code]);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
    } catch {
      // ignore clipboard restrictions
    }
  };

  return (
    <div className="overflow-hidden rounded-lg border border-[#262626] bg-[#0D0D0D]">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#262626] px-4 py-2.5 text-[11px] font-mono text-[#8E8EA0]">
        <div className="flex items-center gap-3">
          {fileLabel && <span className="text-[#D1D5DB]">{fileLabel}</span>}
        </div>
        <div className="flex items-center gap-3">
          {metaRight}
          <button
            type="button"
            onClick={handleCopy}
            className="inline-flex items-center gap-1 text-[#8E8EA0] transition hover:text-white cursor-pointer"
          >
            {copied ? <Check className="h-3 w-3 text-[#10A37F]" /> : <Copy className="h-3 w-3" />}
            <span>{copied ? "Copied" : "Copy"}</span>
          </button>
        </div>
      </div>

      <div className="overflow-x-auto py-3.5 text-[12px] leading-[1.65] font-mono">
        <table className="w-full border-collapse">
          <tbody>
            {lines.map((line, idx) => {
              const tokens =
                language === "lean4" ? tokenizeLeanLine(line) : tokenizeSmtLine(line);
              return (
                <tr key={idx} className="hover:bg-white/[0.03]">
                  <td className="w-11 select-none pr-4 pl-4 text-right text-[11px] text-[#6E6E80] align-top">
                    {startLine + idx}
                  </td>
                  <td className="pr-5 whitespace-pre">
                    {tokens.length > 0 ? (
                      tokens.map((tok, tIdx) => (
                        <span key={tIdx} className={tok.className}>
                          {tok.text}
                        </span>
                      ))
                    ) : (
                      <span>&nbsp;</span>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}
