// Minimal hand-rolled icon set (not a dependency — a handful of static
// paths isn't worth pulling in an icon library for). Each is a plain SVG,
// sized by its parent via className, so they inherit currentColor.
import type { SVGProps } from "react";

export function HomeIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.75} {...props}>
      <path strokeLinecap="round" strokeLinejoin="round" d="M3 11.5 12 4l9 7.5M5 10v9a1 1 0 0 0 1 1h3v-6h6v6h3a1 1 0 0 0 1-1v-9" />
    </svg>
  );
}

export function ShieldIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.75} {...props}>
      <path strokeLinecap="round" strokeLinejoin="round" d="M12 3.5 5 6v5.5c0 4.5 3.2 7.6 7 9 3.8-1.4 7-4.5 7-9V6l-7-2.5Z" />
    </svg>
  );
}

export function GearIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.75} {...props}>
      <circle cx="12" cy="12" r="3" />
      <path
        strokeLinecap="round"
        d="M19.4 13.5a1.7 1.7 0 0 1 0-3l.9-.5-1-1.7-1 .3a1.7 1.7 0 0 1-2.1-1.2l-.3-1h-2l-.3 1a1.7 1.7 0 0 1-2.1 1.2l-1-.3-1 1.7.9.5a1.7 1.7 0 0 1 0 3l-.9.5 1 1.7 1-.3a1.7 1.7 0 0 1 2.1 1.2l.3 1h2l.3-1a1.7 1.7 0 0 1 2.1-1.2l1 .3 1-1.7-.9-.5Z"
      />
    </svg>
  );
}

export function LogoutIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.75} {...props}>
      <path strokeLinecap="round" strokeLinejoin="round" d="M15 17v1a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h7a2 2 0 0 1 2 2v1M10 12h10m0 0-3-3m3 3-3 3" />
    </svg>
  );
}
