// Entrada do manifesto de runtime não escapa da release nem declara
// tamanho/hash absurdos (assetsCore.mjs, núcleo puro).
import assert from 'node:assert/strict';
import { validarEntradaAsset, fotografarEntradaAsset, arquivoRelativoPacoteValido, MAX_BYTES_ASSET } from '../src/runtime/assetsCore.mjs';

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

// Getter hostil/revogado reprova nomeado (não lança o erro cru) e o
// mutante é lido 1×: a fotografia validada é a conferida rio abaixo.
for (const campo of ['url', 'bytes', 'sha256']) {
  const hostil = { ...valida };
  Object.defineProperty(hostil, campo, { get() { throw new Error('boom-' + campo); } });
  assert.throws(() => validarEntradaAsset(hostil),
    /fora da release|tamanho declarado|sha256 declarado/, campo);
}
{
  // id é só rótulo: ilegível vale '(sem id)' e o são ao lado segue.
  const hostil = { ...valida };
  Object.defineProperty(hostil, 'id', { get() { throw new Error('boom-id'); } });
  assert.equal(fotografarEntradaAsset(hostil).id, '(sem id)');
}
{
  const revogada = Proxy.revocable({ ...valida }, {});
  revogada.revoke();
  assert.throws(() => validarEntradaAsset(revogada.proxy), /fora da release/);
  let leituras = 0;
  const mutante = { ...valida, get bytes() { return ++leituras === 1 ? 1234 : 999; } };
  assert.deepEqual(fotografarEntradaAsset(mutante),
    { id: 'setor-0', url: '/world/releases/r1/setor-0.glb', bytes: 1234, sha256: valida.sha256 });
  assert.equal(leituras, 1);
  // Chave desconhecida hostil nem é lida.
  const desconhecida = { ...valida };
  Object.defineProperty(desconhecida, 'extra', { enumerable: true, get() { throw new Error('boom-extra'); } });
  assert.equal(validarEntradaAsset(desconhecida), valida.url);
}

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
  const { loadRuntimeManifest, loadAssetBytes, loadJsonAsset, disposeScene } = await import('../src/runtime/assets.js');
  globalThis.document = { querySelector: () => null };
  const manifesto = {
    schema: 'boas/runtime-world-v1', coordinates: { runtime: 'X,Z,-Y' },
    source: { sha256: 'a'.repeat(64) }, assets: { surfaces: {} }, sectors: [{}],
  };
  const textoManifesto = JSON.stringify(manifesto);
  for (const ok of ['false', 1, []]) {
    globalThis.fetch = async () => ({ ok, status: 404, text: async () => textoManifesto });
    await assert.rejects(loadRuntimeManifest(), /Pacote de runtime ausente/, String(ok));
  }
  // Chave duplicada não lava o manifesto: "schema" velho seguido do
  // certo (response.json() cru aceitava) reprova nomeado no estrito.
  const dupManifesto = textoManifesto.replace(
    '"schema":"boas/runtime-world-v1"',
    '"schema":"velho","schema":"boas/runtime-world-v1"');
  globalThis.fetch = async () => ({ ok: true, status: 200, text: async () => dupManifesto });
  await assert.rejects(loadRuntimeManifest(), /chave JSON duplicada: "schema"/);
  globalThis.fetch = async () => ({ ok: true, status: 200, text: async () => textoManifesto });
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
  // Mutante: valida bytes/sha256 sãos e a releitura divergiria — o
  // download confere a fotografia, lida 1× por campo.
  let leiturasBytes = 0, leiturasSha = 0;
  const mutante = { ...entrada,
    get bytes() { return ++leiturasBytes === 1 ? 3 : 999; },
    get sha256() { return ++leiturasSha === 1 ? sha256 : 'b'.repeat(64); } };
  assert.equal((await loadAssetBytes(mutante)).byteLength, 3);
  assert.equal(leiturasBytes, 1);
  assert.equal(leiturasSha, 1);

  // Idem no asset JSON (superfícies oficiais): "approved" duplicado
  // com hash conferindo reprova nomeado; válido segue exato.
  const entradaJson = async (texto) => {
    const b = new TextEncoder().encode(texto);
    const d = await crypto.subtle.digest('SHA-256', b);
    globalThis.fetch = async () => ({ ok: true, status: 200, arrayBuffer: async () => b.buffer });
    return { ...valida, id: 'surfaces', url: '/world/releases/r1/surfaces.json',
      bytes: b.byteLength,
      sha256: [...new Uint8Array(d)].map((n) => n.toString(16).padStart(2, '0')).join('') };
  };
  await assert.rejects(
    loadJsonAsset(await entradaJson('{"approved":false,"approved":true}')),
    /chave JSON duplicada: "approved"/);
  assert.deepEqual(
    await loadJsonAsset(await entradaJson('{"approved":false}')),
    { approved: false });

  // Descarga de setor não aborta no meio: dispose que lança, getter
  // hostil em uniforms/geometry e traverse que quebra não vazam os
  // recursos sãos ao lado nem prendem a raiz na cena.
  const descartados = [];
  const recurso = (nome, lanca = false) => ({
    dispose() { descartados.push(nome); if (lanca) throw new Error('boom-' + nome); },
  });
  const textura = { isTexture: true, dispose() { descartados.push('tex'); } };
  const material = {
    map: textura,
    dispose() { descartados.push('mat'); },
  };
  Object.defineProperty(material, 'uniforms', {
    enumerable: true, get() { throw new Error('boom-uniforms'); },
  });
  const objetoHostil = { material: null };
  Object.defineProperty(objetoHostil, 'geometry', {
    get() { throw new Error('boom-geometry'); },
  });
  const ciclica = [];
  ciclica.push(ciclica, textura);
  const raiz = {
    traverse(cb) {
      cb({ geometry: recurso('geo1', true), material });
      cb(objetoHostil);
      cb({ geometry: recurso('geo2'),
        material: [{ mapa: ciclica, dispose() { descartados.push('mat2'); } }] });
      throw new Error('boom-traverse');
    },
    removeFromParent() { descartados.push('removida'); },
  };
  disposeScene(raiz);
  assert.deepEqual(descartados.sort(),
    ['geo1', 'geo2', 'mat', 'mat2', 'removida', 'tex']);
  // Raiz ilegível/sem traverse degrada sem lançar.
  disposeScene(null);
  disposeScene({});
  const revogada = Proxy.revocable({}, {});
  revogada.revoke();
  disposeScene(revogada.proxy);
}

console.log('test-assets-release: ok');
