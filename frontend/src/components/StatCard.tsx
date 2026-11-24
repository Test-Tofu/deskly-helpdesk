import type { ComponentType, ReactNode, SVGProps } from "react";

interface StatCardProps {
  label: string;
  value: ReactNode;
  hint?: string;
  icon?: ComponentType<SVGProps<SVGSVGElement>>;
}

export function StatCard({ label, value, hint, icon: Icon }: StatCardProps) {
  // min-w-0 + break-words: a grid item will not shrink below its content, so a
  // long unbroken value (an email) would otherwise overflow the card.
  return (
    <div className="min-w-0 rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
      <div className="flex items-center justify-between">
        <p className="text-sm font-medium text-slate-500">{label}</p>
        {Icon ? (
          <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-deskly-50 text-deskly-600">
            <Icon className="h-5 w-5" aria-hidden="true" />
          </span>
        ) : null}
      </div>
      <p className="mt-2 break-words text-2xl font-semibold tracking-tight text-slate-900">{value}</p>
      {hint ? <p className="mt-1 text-sm text-slate-400">{hint}</p> : null}
    </div>
  );
}
