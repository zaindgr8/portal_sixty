// Orqad AI Engage logo: the Orqad face (Nova Coral, ink eyes and smile, Squad Violet
// tail dot) with the "orqad" wordmark, the AI pill and the ENGAGE product line.
// Same face as Orqad AI CRM, because Engage is part of the same product.

const FACE = {
  head: { cx: 44, cy: 44, r: 40 },
  eyes: [
    { x: 31, y: 29, width: 8, height: 15, rx: 4 },
    { x: 49, y: 29, width: 8, height: 15, rx: 4 },
  ],
  smile: 'M28 53 Q44 68 60 53',
  tail: { cx: 85, cy: 86, r: 9.5 },
} as const;

/** The face on its own. */
export function EngageMark({ size = 32, className = '' }: { size?: number; className?: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 100 100" className={`shrink-0 ${className}`} aria-hidden="true">
      <circle {...FACE.head} fill="#ff7b5c" />
      {FACE.eyes.map((e, i) => <rect key={i} {...e} fill="#1b1a2e" />)}
      <path d={FACE.smile} fill="none" stroke="#1b1a2e" strokeWidth={6.5} strokeLinecap="round" />
      <circle {...FACE.tail} fill="#5b3df5" />
    </svg>
  );
}

/** Face + "orqad" + AI pill, with "Engage" underneath. Text uses the current colour. */
export function EngageLogo({ size = 30, by = true, className = '' }: { size?: number; by?: boolean; className?: string }) {
  return (
    <span className={`inline-flex items-center gap-2 ${className}`} aria-label="Orqad AI Engage">
      <EngageMark size={size} />
      <span className="flex flex-col leading-none">
        <span className="flex items-start gap-1">
          <span className="font-display font-extrabold tracking-[-0.04em]" style={{ fontSize: size * 0.8 }}>orqad</span>
          <span className="rounded-full bg-[#5b3df5] px-1.5 py-px font-extrabold text-white" style={{ fontSize: Math.max(8, size * 0.3) }}>AI</span>
        </span>
        {by && <span className="mt-1 font-extrabold uppercase tracking-[0.16em] text-[#ff7b5c]" style={{ fontSize: Math.max(8, size * 0.28) }}>Engage</span>}
      </span>
    </span>
  );
}
