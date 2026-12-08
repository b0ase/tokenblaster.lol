'use client';

import { useEffect, useState } from 'react';
import { REGION_BLOCKED } from '@/lib/launch/region';

export type TradeRegion = 'checking' | 'allowed' | 'blocked';

/**
 * Whether this visitor may buy, sell or launch (src/lib/launch/region.ts; the server enforces it on its own). Fail
 * closed: until /api/launch/region answers "allowed", and whenever it can't be reached, the controls stay hidden.
 */
export function useTradeRegion(): TradeRegion {
  const [region, setRegion] = useState<TradeRegion>('checking');
  useEffect(() => {
    let live = true;
    fetch('/api/launch/region', { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : null))
      .then((j: { allowed?: unknown } | null) => live && setRegion(j?.allowed === true ? 'allowed' : 'blocked'))
      .catch(() => live && setRegion('blocked'));
    return () => {
      live = false;
    };
  }, []);
  return region;
}

/** The one line shown where the buy, sell or launch controls would be. */
export function RegionNotice({ className = '' }: { className?: string }) {
  return (
    <p className={`text-sm text-muted ${className}`} data-region-blocked>
      {REGION_BLOCKED}
    </p>
  );
}
