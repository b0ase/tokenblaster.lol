import assert from 'node:assert/strict';
import test from 'node:test';
import { HOUSE_BPS, MIN_BUY, ROUTE_BPS, quoteBuy, quoteSell } from './launch/curve';

// Owner, 8 Dec 2026: no house cut of curve trades. bWalletX checks the same numbers (yours-mobile launchpad/curve.ts).
test('curve trades pay no house fee; the 0.30% route fee stays', () => {
  assert.equal(HOUSE_BPS, BigInt(0));
  assert.equal(ROUTE_BPS, BigInt(30));
  const spend = BigInt(1_000_000);
  const b = quoteBuy(BigInt(0), spend);
  assert.equal(b.houseFee, BigInt(0));
  assert.equal(b.routeFee, (spend * ROUTE_BPS) / BigInt(10_000));
  assert.equal(b.userSats, b.curveSats + b.routeFee);
  assert.ok(b.userSats <= spend);
  const s = quoteSell(b.soldAfter, b.tokens);
  assert.equal(s.houseFee, BigInt(0));
  assert.equal(s.userSats, s.curveSats - s.routeFee);
  assert.equal(quoteBuy(BigInt(0), BigInt(MIN_BUY)).houseFee, BigInt(0));
});
