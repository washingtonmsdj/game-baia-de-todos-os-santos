// Entrada do manifesto de runtime não escapa da release nem declara
// tamanho/hash absurdos (assetsCore.mjs, núcleo puro).
import assert from 'node:assert/strict';
import { validarEntradaAsset, arquivoRelativoPacoteValido, MAX_BYTES_ASSET } from '../src/runtime/assetsCore.mjs';

const valida = {
  id: 'setor-0',
  url: '/world/releases/r1/setor-0.glb',
  bytes: 1234,
  sha256: 'a'.repeat(64),
};
assert.equal(validarEntradaAsset(valida), '/world/releases/r1/setor-0.glb');

for (const url of [
  '/world/releases/../../data/segredo.json', // fetch normalizaria p/ fora
  '/world/releases/%2e%2e/%2e%2e/data/x.json',
  '/world/releases/r1/%2f..%2f..%2fdata/x.json',
  '/world/releases/',
  '/data/urban_slice.json',
  'https://evil.example/world/releases/x.glb',
  '//evil.example/world/releases/x.glb',
  null, undefined, 42,
]) {
  assert.throws(() => validarEntradaAsset({ ...valida, url }), /fora da release|inválida/, String(url));
}

for (const bytes of [0, -1, 1.5, NaN, MAX_BYTES_ASSET + 1, '1234', null]) {
  assert.throws(() => validarEntradaAsset({ ...valida, bytes }), /tamanho declarado/, String(bytes));
}
for (const sha256 of ['', 'xyz', 'A'.repeat(64), 'a'.repeat(63), null]) {
  assert.throws(() => validarEntradaAsset({ ...valida, sha256 }), /sha256 declarado/, String(sha256));
}
assert.throws(() => validarEntradaAsset(null), /fora da release/);

// Arquivo de pacote por setores (ruas/costa): '%2e%2e/x' não contém
// '..' literal, mas o fetch normaliza e baixa fora da pasta do pacote.
for (const file of ['global.json', 'sector_-3_0.json', 'sub/sector_0_0.bin'])
  assert.equal(arquivoRelativoPacoteValido(file), true, file);
for (const file of ['%2e%2e/segredo.json', '../segredo.json', 'a/../../b',
  '/etc/passwd', 'a//b.json', './global.json', 'global.json?x=1',
  'global.json#x', 'a\\b.json', 'sector%20x.json', '', null, 42])
  assert.equal(arquivoRelativoPacoteValido(file), false, String(file));

// resp.ok coagido não carrega: 404 com ok:'false'/1/[] e corpo
// válido era aceito como sucesso no manifesto e no asset de setor
// (mesma família já fechada nos loaders de ruas/costa).
{
  const { loadRuntimeManifest, loadAssetBytes } = await import('../src/runtime/assets.js');
  globalThis.document = { querySelector: () => null };
  const manifesto = {
    schema: 'boas/runtime-world-v1', coordinates: { runtime: 'X,Z,-Y' },
    source: { sha256: 'a'.repeat(64) }, assets: { surfaces: {} }, sectors: [{}],
  };
  for (const ok of ['false', 1, []]) {
    globalThis.fetch = async () => ({ ok, status: 404, json: async () => manifesto });
    await assert.rejects(loadRuntimeManifest(), /Pacote de runtime ausente/, String(ok));
  }
  globalThis.fetch = async () => ({ ok: true, status: 200, json: async () => manifesto });
  assert.equal((await loadRuntimeManifest()).schema, 'boas/runtime-world-v1');

  const bytes = new TextEncoder().encode('abc');
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  const sha256 = [...new Uint8Array(digest)].map((n) => n.toString(16).padStart(2, '0')).join('');
  const entrada = { ...valida, bytes: 3, sha256 };
  for (const ok of ['false', 1, []]) {
    globalThis.fetch = async () => ({ ok, status: 404, arrayBuffer: async () => bytes.buffer });
    await assert.rejects(loadAssetBytes(entrada), /HTTP 404/, String(ok));
  }
  globalThis.fetch = async () => ({ ok: true, status: 200, arrayBuffer: async () => bytes.buffer });
  assert.equal((await loadAssetBytes(entrada)).byteLength, 3);
}

console.log('test-assets-release: ok');
