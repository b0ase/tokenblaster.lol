/** BlastPad region gate (src/lib/launch/region.ts): UK and unknown visitors can't start a curve trade or a launch. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { GATED_LAUNCH_STEPS, GATED_TRADE_STEPS, REGION_BLOCKED, countryOf, regionAllowed, regionRefusal } from './launch/region';

const PROD = { NODE_ENV: 'production' };
const req = (country?: string) =>
  new Request('https://www.tokenblaster.lol/api/launch/trade?step=prepare', { method: 'POST', headers: country === undefined ? {} : { 'x-vercel-ip-country': country } });

async function refused(r: Response | null) {
  assert.ok(r, 'expected a refusal');
  assert.equal(r.status, 451);
  assert.deepEqual(await r.json(), { error: REGION_BLOCKED, region: 'blocked' });
}

test('GB is refused a trade prepare, a trade sign and a launch prepare', async () => {
  await refused(regionRefusal(req('GB'), 'prepare', GATED_TRADE_STEPS, PROD));
  await refused(regionRefusal(req('GB'), 'sign', GATED_TRADE_STEPS, PROD));
  await refused(regionRefusal(req('gb'), 'prepare', GATED_LAUNCH_STEPS, PROD));
});

test('the Crown dependencies are refused like GB', async () => {
  for (const c of ['GG', 'JE', 'IM']) await refused(regionRefusal(req(c), 'prepare', GATED_TRADE_STEPS, PROD));
});

test('a missing or unreadable country is refused (fail closed)', async () => {
  await refused(regionRefusal(req(), 'prepare', GATED_TRADE_STEPS, PROD));
  await refused(regionRefusal(req(''), 'prepare', GATED_TRADE_STEPS, PROD));
  await refused(regionRefusal(req('XX'), 'prepare', GATED_TRADE_STEPS, PROD));
  await refused(regionRefusal(req('United Kingdom'), 'prepare', GATED_TRADE_STEPS, PROD));
  await refused(regionRefusal(req(), 'prepare', GATED_LAUNCH_STEPS, PROD));
});

test('US is allowed to trade and launch', () => {
  assert.equal(regionRefusal(req('US'), 'prepare', GATED_TRADE_STEPS, PROD), null);
  assert.equal(regionRefusal(req('US'), 'sign', GATED_TRADE_STEPS, PROD), null);
  assert.equal(regionRefusal(req('us'), 'prepare', GATED_LAUNCH_STEPS, PROD), null);
});

test('an in-flight trade still commits or cancels, and a broadcast launch still commits, from GB or nowhere', () => {
  for (const c of ['GB', undefined]) {
    assert.equal(regionRefusal(req(c), 'commit', GATED_TRADE_STEPS, PROD), null);
    assert.equal(regionRefusal(req(c), 'cancel', GATED_TRADE_STEPS, PROD), null);
    assert.equal(regionRefusal(req(c), 'commit', GATED_LAUNCH_STEPS, PROD), null);
  }
});

test('LAUNCH_DEV_COUNTRY stands in for the header only outside production', () => {
  assert.equal(countryOf(req(), { NODE_ENV: 'development', LAUNCH_DEV_COUNTRY: 'us' }), 'US');
  assert.equal(countryOf(req(), { NODE_ENV: 'production', LAUNCH_DEV_COUNTRY: 'US' }), null);
  assert.equal(countryOf(req('GB'), { NODE_ENV: 'development', LAUNCH_DEV_COUNTRY: 'US' }), 'GB');
  assert.equal(regionAllowed(null), false);
});

test('the trade and launch routes run the gate before anything else touches the request body', () => {
  const trade = readFileSync(new URL('../app/api/launch/trade/route.ts', import.meta.url), 'utf8');
  const gate = trade.indexOf('regionRefusal(req, body.step, GATED_TRADE_STEPS)');
  assert.ok(gate > 0, 'trade route calls the gate');
  assert.ok(gate < trade.indexOf('if (body.step === \'prepare\') return await prepare('), 'gate runs before the steps');
  const launch = readFileSync(new URL('../app/api/launch/new/route.ts', import.meta.url), 'utf8');
  const lgate = launch.indexOf('regionRefusal(req, b.step, GATED_LAUNCH_STEPS)');
  assert.ok(lgate > 0, 'launch route calls the gate');
  assert.ok(lgate < launch.indexOf('const f = fields(b);'), 'gate runs before the launch steps');
});
