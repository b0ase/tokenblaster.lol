/**
 * Whose tokens are in a trade. Pure, so the tests can load it.
 *   sellerCoinList: the coins a seller names, each once, never one of the pool's own inputs
 *   checkTradeTokens: before the pool signs, the tokens that come out are covered by the tokens that go in
 */
import { Transaction, Utils } from '@bsv/sdk';
import { bsv20Json, tokenOut, type TradePlan } from './shape';

export type TokenPlan = Pick<TradePlan, 'side' | 'tokenId' | 'inputs' | 'outputs' | 'quote'> & { sellerCoins: string[]; allowedTokenOut: string };

const isOutpoint = (o: unknown): o is string => typeof o === 'string' && /^[0-9a-f]{64}_(0|[1-9]\d*)$/.test(o);
const outpointOf = (i: Transaction['inputs'][number]) => `${i.sourceTXID ?? i.sourceTransaction?.id('hex')}_${i.sourceOutputIndex}`;

export function sellerCoinList(coins: unknown, poolInputs: { outpoint: string }[]): string[] {
  const pool = new Set(poolInputs.map((i) => i.outpoint));
  const out = [...new Set(Array.isArray(coins) ? coins.filter(isOutpoint) : [])].slice(0, 20);
  if (out.some((c) => pool.has(c))) throw new Error('Those coins belong to the pool, not to your wallet.');
  return out;
}

const FINAL = 0xffffffff;
const PLAIN = /^76a914[0-9a-f]{40}88ac$/; // an ordinary payment coin
const addressAt = (hash: string) => Utils.toBase58Check(Utils.toArray(hash, 'hex'));

/** Tokens of `id` in a script the wallet added: 0 for a plain payment, null for anything we can't read exactly. */
export function walletTokenAmount(hex: string, id: string): bigint | null {
  if (PLAIN.test(hex)) return BigInt(0);
  const j = bsv20Json(hex);
  const hash = hex.match(/76a914([0-9a-f]{40})88ac$/)?.[1];
  if (!j || j.id !== id || !hash || typeof j.amt !== 'string' || !/^[1-9]\d{0,18}$/.test(j.amt)) return null;
  const amt = BigInt(j.amt);
  return tokenOut(id, amt, addressAt(hash)) === hex ? amt : null;
}

/** Why the pool must not sign, or null. `inputs` and `outputs` of the plan have already been matched. */
export function checkTradeTokens(tx: Transaction, plan: TokenPlan): string | null {
  const own = new Set(plan.sellerCoins);
  if (own.size !== plan.sellerCoins.length || plan.inputs.some((i) => own.has(i.outpoint))) return 'Those coins belong to the pool, not to your wallet.';
  if (tx.lockTime || tx.inputs.some((i) => (i.sequence ?? FINAL) !== FINAL)) return 'The transaction is not final.';
  const seen = new Set(plan.inputs.map((i) => i.outpoint));
  const spent = new Set<string>();
  for (const inp of tx.inputs.slice(plan.inputs.length)) {
    const op = outpointOf(inp);
    if (seen.has(op)) return 'The transaction spends the same coin twice.';
    seen.add(op);
    const src = inp.sourceTransaction?.outputs[inp.sourceOutputIndex];
    if (own.has(op)) {
      if (!src) return 'Missing history for your token coin.';
      spent.add(op);
      continue;
    }
    if (!src) return 'Missing history for one of your coins.';
    if (!PLAIN.test(src.lockingScript.toHex())) return 'The transaction spends a coin it was not quoted for.';
  }
  if (spent.size !== own.size) return 'Your token coins are missing from the transaction.';
  if (plan.side === 'sell' && !spent.size) return 'Your token coins are missing from the transaction.';
  let extra = BigInt(0);
  let tokenOuts = 0;
  for (const o of tx.outputs.slice(plan.outputs.length)) {
    const amt = walletTokenAmount(o.lockingScript.toHex(), plan.tokenId);
    if (amt === null) return 'The transaction has an output this trade does not allow.';
    extra += amt;
    if (amt > BigInt(0) && ++tokenOuts > 1) return 'Token change must be one output.';
  }
  if (extra > BigInt(plan.allowedTokenOut)) return 'The transaction sends more of this coin than it spends.';
  return null;
}

/** The index's answer about one coin: its tokens only if valid (status 1; 0 = pending, -1 = invalid) and unspent. */
export function validTokenAmt(answer: unknown, outpoint: string, id: string): bigint | null {
  const c = answer as { outpoint?: string; id?: string; amt?: string | number; status?: number; spend?: string | null } | null;
  if (!c || c.outpoint !== outpoint || c.id !== id || c.status !== 1 || c.spend) return null;
  return /^[1-9]\d*$/.test(String(c.amt)) ? BigInt(String(c.amt)) : null;
}
