#!/usr/bin/env node
// Verificador STANDALONE do release do @cmiam/product-sdk. Node >= 20, so `node:*`: sem dependencia, sem token, sem rede.
// O CI de cada produto o roda ANTES do `pnpm install`/`npm ci`, sobre vendor/cmiam/.
//
//   node verify-release.mjs <tarball.tgz> <tarball.tgz.sig> <chave-publica.pub> [--fingerprint sha256:<hex>] [--name @cmiam/product-sdk] [--version 0.1.0] [--integrity sha512-...]
//
// Confere, nesta ordem: (1) a assinatura Ed25519 destacada sobre os BYTES do tarball, com a chave publica fixada no repositorio do produto;
// (2) opcionalmente o fingerprint dessa chave (sha256 do SPKI DER) e o `integrity` (sha512 base64) que o lockfile guarda; (3) so depois de
// assinado, o conteudo: gzip valido, caminhos seguros (nada de absoluto, `..`, link, dispositivo) e `package/package.json` com nome e versao
// esperados, sem `dependencies`. Saida 0 = tudo confere; 1 = recusado (mensagem `RECUSADO:`); 2 = uso ou arquivo ilegivel.
import { createHash, createPublicKey, verify } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';

const refuse = (why) => {
  console.error(`RECUSADO: ${why}`);
  process.exit(1);
};
const usage = (why) => {
  console.error(`${why}\nuso: node verify-release.mjs <tarball.tgz> <tarball.tgz.sig> <chave-publica.pub> [--fingerprint sha256:<hex>] [--name <pacote>] [--version <x.y.z>] [--integrity sha512-...]`);
  process.exit(2);
};

const args = process.argv.slice(2);
const positional = [];
const opts = {};
for (let i = 0; i < args.length; i++) {
  const a = args[i];
  if (a.startsWith('--')) {
    const v = args[++i];
    if (v === undefined) usage(`${a} sem valor`);
    opts[a.slice(2)] = v;
  } else positional.push(a);
}
if (positional.length !== 3) usage('faltam argumentos');
const [tgzPath, sigPath, pubPath] = positional;
const read = (p) => {
  try {
    return readFileSync(p);
  } catch (e) {
    return usage(`nao li ${p}: ${e.code ?? e.message}`);
  }
};
const tgz = read(tgzPath);
const sigText = read(sigPath).toString('utf8').trim();
const pubPem = read(pubPath);

let publicKey;
try {
  publicKey = createPublicKey(pubPem);
} catch {
  usage('chave publica ilegivel (esperado PEM SPKI)');
}
if (publicKey.asymmetricKeyType !== 'ed25519') refuse('a chave publica nao e Ed25519');
const fingerprint = `sha256:${createHash('sha256').update(publicKey.export({ type: 'spki', format: 'der' })).digest('hex')}`;

// (1) assinatura
const sig = Buffer.from(sigText, 'base64');
if (!/^[A-Za-z0-9+/_=-]+$/.test(sigText) || sig.length !== 64) refuse('arquivo de assinatura invalido (esperado Ed25519 de 64 bytes em base64)');
if (!verify(null, tgz, publicKey, sig)) refuse(`assinatura INVALIDA para ${tgzPath} (o tarball mudou ou nao foi assinado por esta chave)`);

// (2) fixacoes opcionais
if (opts.fingerprint !== undefined && opts.fingerprint.toLowerCase() !== fingerprint) refuse(`fingerprint da chave ${fingerprint} diferente do fixado ${opts.fingerprint}`);
const sha256 = createHash('sha256').update(tgz).digest('hex');
const integrity = `sha512-${createHash('sha512').update(tgz).digest('base64')}`;
if (opts.integrity !== undefined && opts.integrity !== integrity) refuse(`integrity do tarball ${integrity} diferente do informado`);

// (3) conteudo, so depois de assinado
let tar;
try {
  tar = gunzipSync(tgz, { maxOutputLength: 64 * 1024 * 1024 });
} catch {
  refuse('o tarball nao e gzip valido');
}
const files = new Map();
for (let off = 0; off + 512 <= tar.length; ) {
  const h = tar.subarray(off, off + 512);
  if (h.every((b) => b === 0)) break;
  const name = h.toString('utf8', 0, 100).replace(/\0.*$/s, '');
  const prefix = h.toString('utf8', 345, 500).replace(/\0.*$/s, '');
  const full = prefix === '' ? name : `${prefix}/${name}`;
  const size = parseInt(h.toString('ascii', 124, 136).replace(/\0.*$/s, '').trim() || '0', 8);
  const type = String.fromCharCode(h[156] || 48);
  if (!Number.isSafeInteger(size) || size < 0) refuse('cabecalho de tar invalido');
  if (type !== '0' && type !== '5') refuse(`entrada de tipo nao permitido em ${full} (so arquivos e diretorios)`);
  if (full.startsWith('/') || full.split('/').includes('..') || !full.startsWith('package/') || full.includes('\\')) refuse(`caminho inseguro no tarball: ${full}`);
  if (type === '0') files.set(full, tar.subarray(off + 512, off + 512 + size));
  off += 512 + Math.ceil(size / 512) * 512;
}
const manifestBytes = files.get('package/package.json');
if (manifestBytes === undefined) refuse('o tarball nao tem package/package.json');
let manifest;
try {
  manifest = JSON.parse(manifestBytes.toString('utf8'));
} catch {
  refuse('package/package.json ilegivel');
}
if (manifest.dependencies !== undefined && Object.keys(manifest.dependencies).length > 0) refuse('o pacote declara dependencias de execucao (nao pode)');
if (manifest.scripts !== undefined && Object.keys(manifest.scripts).some((s) => /^(pre|post)?(install|prepare|prepack)$/.test(s))) refuse('o pacote declara script de instalacao (nao pode)');
if (opts.name !== undefined && manifest.name !== opts.name) refuse(`nome ${manifest.name} diferente de ${opts.name}`);
if (opts.version !== undefined && manifest.version !== opts.version) refuse(`versao ${manifest.version} diferente de ${opts.version}`);

console.log(`OK assinatura valida: ${manifest.name}@${manifest.version} (${files.size} arquivos)`);
console.log(`chave ${fingerprint}`);
console.log(`sha256 ${sha256}`);
console.log(`integrity ${integrity}`);
