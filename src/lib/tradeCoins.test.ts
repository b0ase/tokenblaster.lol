import assert from 'node:assert/strict';
import { test } from 'node:test';
import { LockingScript, PrivateKey, Transaction } from '@bsv/sdk';
import { p2pkh, tokenOut } from './launch/shape';
import { checkTradeTokens, sellerCoinList, validTokenAmt, walletTokenAmount, type TokenPlan } from './launch/tradeCoins';

const ID = `${'ab'.repeat(32)}_1`;
const pool = PrivateKey.fromRandom().toAddress();
const user = PrivateKey.fromRandom().toAddress();
const out = (script: string, satoshis = 1) => ({ lockingScript: LockingScript.fromHex(script), satoshis });
const src = (...scripts: string[]) => {
  const t = new Transaction();
  for (const s of scripts) t.addOutput(out(s));
  return t;
};
const poolTx = src(tokenOut(ID, BigInt(900), pool), p2pkh(pool));
const userTx = src(tokenOut(ID, BigInt(100), user), p2pkh(user));
const at = (t: Transaction, n: number) => `${t.id('hex')}_${n}`;
const input = (t: Transaction, n: number) => ({ sourceTransaction: t, sourceOutputIndex: n });

const sellPlan = (sellerCoins: string[], allowedTokenOut = '40'): TokenPlan => ({
  side: 'sell',
  tokenId: ID,
  inputs: [{ outpoint: at(poolTx, 0), sats: 1, what: '' }, { outpoint: at(poolTx, 1), sats: 1, what: '' }],
  outputs: [{ script: tokenOut(ID, BigInt(960), pool), sats: 1, what: '' }, { script: p2pkh(pool), sats: 1, what: '' }],
  quote: { tokens: '60', curveSats: '1', houseFee: '0', routeFee: '0', userSats: '1', soldAfter: '0', indexFee: 0 },
  sellerCoins,
  allowedTokenOut,
});
const build = (plan: TokenPlan, ins: [Transaction, number][], extra: string[]) => {
  const t = new Transaction();
  t.addInput(input(poolTx, 0));
  t.addInput(input(poolTx, 1));
  for (const [s, n] of ins) t.addInput(input(s, n));
  for (const o of plan.outputs) t.addOutput(out(o.script, o.sats));
  for (const s of extra) t.addOutput(out(s));
  return t;
};

test('a normal sale passes, with token change and a plain payment', () => {
  const p = sellPlan([at(userTx, 0)]);
  assert.equal(checkTradeTokens(build(p, [[userTx, 0], [userTx, 1]], [tokenOut(ID, BigInt(40), user), p2pkh(user)]), p), null);
});

test('the pool’s coins are never the seller’s', () => {
  const p = sellPlan([at(poolTx, 0)]);
  assert.throws(() => sellerCoinList([at(poolTx, 0)], p.inputs), /belong to the pool/);
  assert.match(String(checkTradeTokens(build(p, [], [p2pkh(user)]), p)), /belong to the pool/);
});

test('a sale needs a token coin of the seller’s, spent in the transaction', () => {
  assert.match(String(checkTradeTokens(build(sellPlan([]), [], []), sellPlan([]))), /missing/);
  const p = sellPlan([at(userTx, 0)]);
  assert.match(String(checkTradeTokens(build(p, [[userTx, 1]], []), p)), /missing/);
});

test('each named coin counts once', () => {
  const c = at(userTx, 0);
  assert.deepEqual(sellerCoinList([c, c, 'junk', `${'cd'.repeat(32)}_00`], []), [c]);
  const p = sellPlan([c, c]);
  assert.notEqual(checkTradeTokens(build(p, [[userTx, 0]], []), p), null);
});

test('token change can’t exceed what is left, or be written in a way we can’t read', () => {
  const p = sellPlan([at(userTx, 0)]);
  const go = (...extra: string[]) => checkTradeTokens(build(p, [[userTx, 0]], extra), p);
  assert.match(String(go(tokenOut(ID, BigInt(41), user))), /more of this coin/);
  assert.match(String(go(tokenOut(ID, BigInt(30), user), tokenOut(ID, BigInt(11), user))), /more of this coin/);
  const two = tokenOut(ID, BigInt(1), user).slice(0, -50) + tokenOut(ID, BigInt(500), user);
  assert.match(String(go(two)), /does not allow/);
  assert.equal(walletTokenAmount(tokenOut(ID, BigInt(40), user), ID), BigInt(40));
});

test('a buy can’t bring or take this coin’s tokens beside the plan', () => {
  const p: TokenPlan = { ...sellPlan([], '0'), side: 'buy' };
  assert.equal(checkTradeTokens(build(p, [[userTx, 1]], [p2pkh(user)]), p), null);
  assert.match(String(checkTradeTokens(build(p, [[userTx, 0]], []), p)), /spends a coin it was not quoted for/);
  assert.match(String(checkTradeTokens(build(p, [[userTx, 1]], [tokenOut(ID, BigInt(1), user)]), p)), /more of this coin/);
});

test('every other coin must be an ordinary payment coin with its history', () => {
  const p: TokenPlan = { ...sellPlan([], '0'), side: 'buy' };
  const odd = src(tokenOut(ID, BigInt(5), user).replace(/^/, '61'), `${p2pkh(user)}6a`);
  assert.match(String(checkTradeTokens(build(p, [[odd, 0]], []), p)), /not quoted/);
  assert.match(String(checkTradeTokens(build(p, [[odd, 1]], []), p)), /not quoted/);
  const t = build(p, [[userTx, 1]], []);
  t.inputs[2].sourceTXID = userTx.id('hex');
  t.inputs[2].sourceTransaction = undefined;
  assert.match(String(checkTradeTokens(t, p)), /Missing history/);
});

test('only a final transaction is signed', () => {
  const p: TokenPlan = { ...sellPlan([], '0'), side: 'buy' };
  const t = build(p, [[userTx, 1]], []);
  t.lockTime = 5;
  assert.match(String(checkTradeTokens(t, p)), /not final/);
  t.lockTime = 0;
  t.inputs[2].sequence = 1;
  assert.match(String(checkTradeTokens(t, p)), /not final/);
});

test('the index must call this exact coin valid and unspent', () => {
  const o = at(userTx, 0);
  const ok = { outpoint: o, id: ID, amt: '100', status: 1, spend: '' };
  assert.equal(validTokenAmt(ok, o, ID), BigInt(100));
  for (const bad of [null, {}, { ...ok, status: 0 }, { ...ok, status: -1 }, { ...ok, spend: 'ab' }, { ...ok, id: 'x' }, { ...ok, outpoint: 'x' }, { ...ok, amt: '1e3' }])
    assert.equal(validTokenAmt(bad, o, ID), null);
});
