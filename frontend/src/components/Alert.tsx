import type { ReactNode } from "react";

interface AlertProps {
  variant: "error" | "info";
  children: ReactNode;
}

export function Alert({ variant, children }: AlertProps) {
  const styles =
    variant === "error"
      ? "border-red-200 bg-red-50 text-red-800"
      : "border-deskly-200 bg-deskly-50 text-deskly-800";

  return (
    <div role="alert" className={`rounded-md border px-3 py-2 text-sm ${styles}`}>
      {children}
    </div>
  );
}
