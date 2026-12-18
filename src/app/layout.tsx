import type { Metadata } from "next";
import { Inter, JetBrains_Mono } from "next/font/google";
import "katex/dist/katex.min.css";
import "./globals.css";

const inter = Inter({
  subsets: ["latin"],
  weight: ["400", "500", "600", "700"],
  variable: "--font-inter",
  display: "swap",
});

const jetbrainsMono = JetBrains_Mono({
  subsets: ["latin"],
  variable: "--font-jetbrains-mono",
  display: "swap",
});

export const metadata: Metadata = {
  title: "rattle-next — Formally Verified Generative UI SDK",
  description:
    "Machine-checked Lean 4.19.0 & Z3 4.8.12 proofs, AST-to-UI-MIR lowering, exact rational SMT verification, and fail-closed RattleGate runtime enforcement for Next.js 15 + ShadCN components.",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html
      lang="en"
      className={`${inter.variable} ${jetbrainsMono.variable}`}
    >
      <body className="min-h-screen bg-white font-sans text-[#0D0D0D] antialiased selection:bg-[#10A37F]/15 selection:text-[#0D0D0D]">
        {children}
      </body>
    </html>
  );
}
