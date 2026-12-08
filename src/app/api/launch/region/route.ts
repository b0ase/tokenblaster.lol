/** Can this visitor trade or launch on BlastPad? The /launch pages ask so they can hide the controls (src/lib/launch/region.ts). */
import { NextResponse } from 'next/server';
import { countryOf, regionAllowed } from '@/lib/launch/region';

export const dynamic = 'force-dynamic';

export function GET(req: Request) {
  return NextResponse.json({ allowed: regionAllowed(countryOf(req)) }, { headers: { 'Cache-Control': 'no-store' } });
}
