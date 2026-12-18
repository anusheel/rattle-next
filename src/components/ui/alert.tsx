import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "@/lib/utils";

const alertVariants = cva(
  "relative w-full rounded-lg border px-3.5 py-2.5 text-xs",
  {
    variants: {
      variant: {
        default: "border-zinc-200 bg-zinc-50 text-zinc-800",
        destructive: "border-rose-200 bg-rose-50/80 text-rose-900",
        warning: "border-amber-200 bg-amber-50/90 text-amber-950",
        success: "border-emerald-200 bg-emerald-50/80 text-emerald-950",
      },
    },
    defaultVariants: {
      variant: "default",
    },
  }
);

export function Alert({
  className,
  variant,
  ...props
}: React.HTMLAttributes<HTMLDivElement> & VariantProps<typeof alertVariants>) {
  return <div role="alert" className={cn(alertVariants({ variant }), className)} {...props} />;
}
