#!/usr/bin/env node
// Gera o par de chaves VAPID das notificações push do CineCouple.
// Uso:  node scripts/gerar-chaves-vapid.mjs voce@email.com
// Cole as 3 linhas como *Secrets* no Cloudflare Pages (e no .dev.vars para testar local).
import { webcrypto as crypto } from 'node:crypto';

const b64url = (bytes) => Buffer.from(bytes).toString('base64url');

const { publicKey, privateKey } = await crypto.subtle.generateKey(
  { name: 'ECDSA', namedCurve: 'P-256' },
  true,
  ['sign', 'verify'],
);
const rawPublic = new Uint8Array(await crypto.subtle.exportKey('raw', publicKey)); // 65 bytes, 0x04||x||y
const { d } = await crypto.subtle.exportKey('jwk', privateKey);

const email = process.argv.slice(2).find((a) => !a.startsWith('--')) ?? 'voce@email.com';
const vars = {
  VAPID_PUBLIC_KEY: b64url(rawPublic),
  VAPID_PRIVATE_KEY: d,
  VAPID_SUBJECT: `mailto:${email}`,
};

if (process.argv.includes('--json')) {
  console.log(JSON.stringify(vars));
} else {
  for (const [k, v] of Object.entries(vars)) console.log(`${k}="${v}"`);
  console.log('\nGuarde a chave privada só nos Secrets. Se trocar as chaves, cada pessoa precisa ativar as notificações de novo.');
}
