import { useId } from "react";

export default function SiteWorkspaceMark({ size = 42 }: { size?: number }) {
  const id = useId().replace(/:/g, "");
  return <svg width={size} height={size} viewBox="0 0 48 48" fill="none" aria-hidden="true">
    <defs>
      <linearGradient id={`${id}-shell`} x1="5" y1="4" x2="42" y2="45" gradientUnits="userSpaceOnUse"><stop stopColor="#a5b4fc" /><stop offset="1" stopColor="#4338ca" /></linearGradient>
      <linearGradient id={`${id}-page`} x1="14" y1="11" x2="35" y2="37" gradientUnits="userSpaceOnUse"><stop stopColor="#eef2ff" /><stop offset="1" stopColor="#c7d2fe" /></linearGradient>
    </defs>
    <rect x="3" y="3" width="42" height="42" rx="14" fill={`url(#${id}-shell)`} />
    <rect x="3.5" y="3.5" width="41" height="41" rx="13.5" stroke="white" strokeOpacity=".38" />
    <rect x="10" y="12" width="28" height="25" rx="5" fill="#312e81" fillOpacity=".46" />
    <rect x="10" y="10" width="28" height="25" rx="5" fill={`url(#${id}-page)`} />
    <path d="M10 17h28" stroke="#6366f1" strokeOpacity=".4" />
    <circle cx="14" cy="13.5" r=".8" fill="#4338ca" /><circle cx="17" cy="13.5" r=".8" fill="#4338ca" /><circle cx="20" cy="13.5" r=".8" fill="#4338ca" />
    <path d="m18 23-3 3 3 3m12-6 3 3-3 3m-7 2 3-10" stroke="#4338ca" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" />
    <path d="m36 28 1.6 3.8 4 .3-3.1 2.6.9 3.9-3.4-2.1-3.4 2.1.9-3.9-3.1-2.6 4-.3L36 28Z" fill="#fde68a" stroke="#fef3c7" strokeWidth=".7" />
  </svg>;
}
