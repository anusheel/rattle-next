"use client";

import * as React from "react";
import katex from "katex";

interface MathFormulaProps {
  latex: string;
  displayMode?: boolean;
  className?: string;
}

export function MathFormula({
  latex,
  displayMode = true,
  className = "",
}: MathFormulaProps) {
  const html = React.useMemo(() => {
    try {
      return katex.renderToString(latex, {
        displayMode,
        trust: false,
        throwOnError: false,
        strict: "ignore",
      });
    } catch {
      return "";
    }
  }, [latex, displayMode]);

  if (!html) {
    return (
      <code className={`font-mono text-xs text-[#0D0D0D] ${className}`}>{latex}</code>
    );
  }

  return (
    <div
      className={`overflow-x-auto ${className}`}
      dangerouslySetInnerHTML={{ __html: html }}
    />
  );
}
