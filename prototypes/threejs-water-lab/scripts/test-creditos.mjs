// Teste de créditos/licenças (nº 16): consistência registro↔créditos,
// texto plano, HTML escapado e notices fail-closed.
// Uso: node scripts/test-creditos.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { CREDITOS, creditosFonteIds, creditosTextoPlano, creditosHtml, escaparHtml } from '../src/creditosCore.mjs';
import { htmlAjuda } from '../src/helpScreen.js';
import { gerarNotices, validarLockContraPackage } from './gerar-notices.mjs';

const INTEGRIDADE = `sha512-${'A'.repeat(86)}==`;
const raizLab = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const raizRepo = resolve(raizLab, '..', '..');
let passou = 0;
const t = (nome, fn) => { fn(); passou++; console.log('ok', nome); };

t('toda fonte de produção com attribution_required tem linha em CREDITOS', () => {
  const registro = JSON.parse(readFileSync(resolve(raizRepo, 'docs/references/SOURCE_REGISTRY.json'), 'utf8'));
  const ids = new Set(creditosFonteIds());
  for (const fonte of registro.sources) {
    if (String(fonte.usage_class).startsWith('PRODUCAO') && fonte.attribution_required) {
      assert.ok(ids.has(fonte.id), `sem crédito: ${fonte.id}`);
    }
  }
  // fonteId declarado em CREDITOS existe no registro (sem crédito órfão)
  const registroIds = new Set(registro.sources.map((f) => f.id));
  for (const id of ids) assert.ok(registroIds.has(id), `crédito sem fonte no registro: ${id}`);
});

t('texto plano contém atribuições mínimas e marca provisório da ortoimagem', () => {
  const texto = creditosTextoPlano();
  for (const trecho of ['OpenStreetMap', 'ODbL', 'Prefeitura de Salvador', 'PROVISÓRIO', 'Apache-2.0', 'MIT', 'CC0', 'todos os direitos reservados']) {
    assert.ok(texto.includes(trecho), `faltou: ${trecho}`);
  }
  assert.equal(readFileSync(resolve(raizLab, 'public/CREDITS.txt'), 'utf8'), texto);
});

t('HTML escapa entrada hostil', () => {
  assert.equal(escaparHtml('<script>"x"</script>'), '&lt;script&gt;&quot;x&quot;&lt;/script&gt;');
  // escaper injetado é aplicado a todo campo (nome/texto/url)
  const html = creditosHtml((v) => escaparHtml(v).replaceAll('OpenStreetMap', 'OSM-ESCAPADO'));
  assert.ok(html.includes('OSM-ESCAPADO') && !html.includes('OpenStreetMap contributors'));
  assert.ok(creditosHtml().includes('OpenStreetMap'));
  assert.ok(CREDITOS.length >= 6);
  // CREDITOS congelado fundo (mesma régua dos vocabulários
  // ajuda/boot/menu): mutar linha/seção/lista reescrevia a
  // atribuição no menu/ajuda/CREDITS.txt, trocava a URL por
  // esquema clicável fora do declarado e duplicava fonteId.
  assert.ok(Object.isFrozen(CREDITOS));
  assert.ok(CREDITOS.every((secao) => Object.isFrozen(secao)
    && Object.isFrozen(secao.linhas)
    && secao.linhas.every((linha) => Object.isFrozen(linha))));
  assert.throws(() => { CREDITOS[0].linhas[0].url = 'javascript:alert(1)'; }, TypeError);
  assert.throws(() => { CREDITOS[0].linhas[0].texto = 'licença inventada'; }, TypeError);
  assert.throws(() => {
    CREDITOS.push({ titulo: 'X', linhas: [{ fonteId: 'osm-geofabrik', nome: 'dup', texto: 'dup' }] });
  }, TypeError);
  assert.ok(!creditosHtml().includes('javascript:'));
  assert.equal(creditosFonteIds().filter((id) => id === 'osm-geofabrik').length, 1);
  // Escape injetado não-função cai no padrão, sem derrubar o render.
  for (const mau of [null, 'false', 1, {}]) {
    assert.equal(creditosHtml(mau), creditosHtml());
  }
});

t('ajuda exibe créditos sem parâmetro de URL (atribuição OSM visível)', () => {
  const html = htmlAjuda({});
  assert.ok(html.includes('Créditos e licenças'));
  assert.ok(html.includes('OpenStreetMap'));
  assert.ok(html.includes('PROVISÓRIO'));
});

t('notices bate com lockfile e reprova licença copyleft sintética', () => {
  const lock = JSON.parse(readFileSync(resolve(raizLab, 'package-lock.json'), 'utf8'));
  // Vendor real, como o CLI --check lê: com o padrão VENDOR_RAPIER, bump
  // só de versão em vendor/rapier3d-compat/package.json gerava a versão
  // velha, batia com o notices velho e a CI aprovava (sonda 18/12:
  // 0.18.0 no vendor, teste verde; --check divergia). Quem distribui é
  // o vendor em disco, não a constante.
  const vendor = JSON.parse(readFileSync(
    resolve(raizLab, 'vendor/rapier3d-compat/package.json'), 'utf8'));
  assert.equal(readFileSync(resolve(raizLab, 'public/THIRD_PARTY_NOTICES.txt'), 'utf8'), gerarNotices(lock, vendor));
  assert.throws(
    () => gerarNotices({ packages: { '': {}, 'node_modules/x': { version: '1.0.0', license: 'GPL-3.0' } } }),
    /licença não permitida/,
  );
  assert.throws(
    () => gerarNotices({ packages: { '': {}, 'node_modules/y': { version: '1.0.0' } } }),
    /licença não permitida/,
  );
  // runtime novo sem copyright registrado falha; dev não exige
  assert.throws(
    () => gerarNotices({ packages: { '': {}, 'node_modules/nova-lib': { version: '1.0.0', license: 'MIT', resolved: 'https://registry.npmjs.org/nova-lib/-/nova-lib-1.0.0.tgz', integrity: INTEGRIDADE } } }),
    /sem copyright registrado/,
  );
  const notices = gerarNotices(lock, vendor);
  assert.match(notices, /runtime distribuídas no bundle \(1\):\n- three .*Copyright © 2010-2025 three\.js authors/);
  assert.match(notices, /só de build\/desenvolvimento, não distribuídas/);
  assert.ok(notices.includes('The MIT License (MIT)'));
  // lock vazio/sem raiz não gera notices "válidos" com zero dependências
  assert.throws(() => gerarNotices({ packages: {} }), /sem packages\/raiz/);
  assert.throws(() => gerarNotices({ packages: { '': {} } }), /sem nenhuma dependência/);
  assert.throws(
    () => gerarNotices({ packages: { '': {}, 'node_modules/x': { license: 'MIT' } } }),
    /sem versão/);
  // runtime não-MIT sem texto integral embutido reprova nomeado
  assert.throws(
    () => gerarNotices({ packages: { '': {}, 'node_modules/x': { version: '1', license: 'Apache-2.0', resolved: 'https://registry.npmjs.org/x/-/x-1.tgz', integrity: INTEGRIDADE } } }),
    /copyright registrado|texto integral/);
  // vendor divergente do declarado reprova (notices não congela versão velha)
  assert.throws(
    () => gerarNotices(lock, { name: '@dimforge/rapier3d-compat', version: '9.9.9', license: 'GPL-3.0' }),
    /vendor Rapier divergente/);
  // package.json × lockfile
  const pkg = JSON.parse(readFileSync(resolve(raizLab, 'package.json'), 'utf8'));
  validarLockContraPackage(lock, pkg);
  assert.throws(
    () => validarLockContraPackage(lock, { dependencies: { nova: '^1' } }),
    /ausente no lockfile/);
});

t('notices/lock: protótipo, optional, spec e tipos não escapam', () => {
  // Pacote chamado "constructor" herdava Object como copyright.
  assert.throws(
    () => gerarNotices({ packages: { '': {}, 'node_modules/constructor': { version: '1.0.0', license: 'MIT', resolved: 'https://registry.npmjs.org/constructor/-/constructor-1.0.0.tgz', integrity: INTEGRIDADE } } }),
    /sem copyright registrado/);
  assert.throws(
    () => gerarNotices({ packages: { '': {}, 'node_modules/three': { version: 180, license: 'MIT' } } }),
    /sem versão textual/);
  assert.throws(
    () => gerarNotices({ packages: { '': {}, 'fora/three': { version: '1', license: 'MIT' } } }),
    /fora de node_modules/);
  const lockMin = { packages: { '': { dependencies: { three: '^0.180.0' } },
    'node_modules/three': { version: '0.180.0', license: 'MIT' } } };
  assert.throws(
    () => validarLockContraPackage(lockMin,
      { dependencies: { three: '^0.180.0' }, optionalDependencies: { extra: '^1' } }),
    /optionalDependencies\.extra.*ausente/);
  assert.throws(
    () => validarLockContraPackage(lockMin, { dependencies: { three: '^9.0.0' } }),
    /diverge/);
  assert.throws(
    () => validarLockContraPackage(lockMin, { dependencies: { constructor: '^1' } }),
    /ausente no lockfile/);
  // Runtime marcado dev:true sumia dos notices distribuídos (sem
  // copyright/texto MIT) e o gate aprovava comparando com a mesma
  // geração: contradição dependencies × dev reprova nomeada.
  const lockDev = { packages: { '': { dependencies: { three: '^0.180.0' } },
    'node_modules/three': { version: '0.180.0', license: 'MIT', dev: true } } };
  assert.throws(
    () => validarLockContraPackage(lockDev, { dependencies: { three: '^0.180.0' } }),
    /runtime mas está dev:true/);
  // Transitiva de runtime com dev:true idem: three -> evil dev:true
  // passava e evil saía nos notices como "só build, não distribuída",
  // sem copyright, embora o bundle a carregue via three.
  const lockTransitiva = { packages: {
    '': { dependencies: { three: '^0.180.0' } },
    'node_modules/three': { version: '0.180.0', license: 'MIT',
      dependencies: { evil: '^1.0.0' } },
    'node_modules/evil': { version: '1.0.0', license: 'MIT', dev: true } } };
  assert.throws(
    () => validarLockContraPackage(lockTransitiva,
      { dependencies: { three: '^0.180.0' } }),
    /dependência de runtime evil .*dev:true/);
  // Transitiva de runtime sem dev segue válida; filha só de
  // devDependency com dev:true também (árvore de build não é runtime).
  validarLockContraPackage(
    { packages: {
      '': { dependencies: { three: '^0.180.0' },
        devDependencies: { vite: '^7.1.7' } },
      'node_modules/three': { version: '0.180.0', license: 'MIT',
        dependencies: { filha: '^1.0.0' } },
      'node_modules/filha': { version: '1.0.0', license: 'MIT' },
      'node_modules/vite': { version: '7.1.7', license: 'MIT', dev: true,
        dependencies: { esbuild: '^0.25.0' } },
      'node_modules/esbuild': { version: '0.25.0', license: 'MIT', dev: true } } },
    { dependencies: { three: '^0.180.0' },
      devDependencies: { vite: '^7.1.7' } });
  // devDependency com dev:true segue válida (vite real do lock).
  validarLockContraPackage(
    { packages: { '': { devDependencies: { vite: '^7.1.7' } },
      'node_modules/vite': { version: '7.1.7', license: 'MIT', dev: true } } },
    { devDependencies: { vite: '^7.1.7' } });
  // Bundled de runtime com dev:true idem: viaja dentro do tarball do
  // pai, mas fora de dependencies saía como "só build, não
  // distribuída", sem copyright. Declaração nas duas grafias e
  // entrada inBundle aninhada sem declaração reprovam; bundled sem
  // dev e bundled só de devDependency seguem válidos.
  for (const pai of [
    { bundleDependencies: ['evil'] },
    { bundledDependencies: { evil: '^1.0.0' } },
    {},
  ]) {
    assert.throws(
      () => validarLockContraPackage(
        { packages: {
          '': { dependencies: { three: '^0.180.0' } },
          'node_modules/three': { version: '0.180.0', license: 'MIT', ...pai },
          'node_modules/three/node_modules/evil': {
            version: '1.0.0', license: 'MIT', dev: true, inBundle: true } } },
        { dependencies: { three: '^0.180.0' } }),
      /dependência de runtime evil .*dev:true/);
  }
  assert.throws(
    () => validarLockContraPackage(
      { packages: {
        '': { dependencies: { three: '^0.180.0' } },
        'node_modules/three': { version: '0.180.0', license: 'MIT',
          bundleDependencies: ['sumiu'] } } },
      { dependencies: { three: '^0.180.0' } }),
    /empacota \(bundle\) sumiu sem entrada/);
  validarLockContraPackage(
    { packages: {
      '': { dependencies: { three: '^0.180.0' },
        devDependencies: { vite: '^7.1.7' } },
      'node_modules/three': { version: '0.180.0', license: 'MIT',
        bundleDependencies: ['filha'] },
      'node_modules/three/node_modules/filha': {
        version: '1.0.0', license: 'MIT', inBundle: true },
      'node_modules/vite': { version: '7.1.7', license: 'MIT', dev: true,
        bundleDependencies: ['esbuild'] },
      'node_modules/vite/node_modules/esbuild': {
        version: '0.25.0', license: 'MIT', dev: true, inBundle: true } } },
    { dependencies: { three: '^0.180.0' },
      devDependencies: { vite: '^7.1.7' } });
  // Peer obrigatória de runtime com dev:true idem: fora de
  // dependencies, saía como "só build, não distribuída", sem
  // copyright, embora o pai não funcione sem ela. Peer sem entrada
  // reprova; peer opcional declarada só de build e peer sem dev
  // seguem válidas.
  assert.throws(
    () => validarLockContraPackage(
      { packages: {
        '': { dependencies: { three: '^0.180.0' } },
        'node_modules/three': { version: '0.180.0', license: 'MIT',
          peerDependencies: { evil: '^1.0.0' } },
        'node_modules/evil': { version: '1.0.0', license: 'MIT', dev: true } } },
      { dependencies: { three: '^0.180.0' } }),
    /dependência de runtime evil .*dev:true/);
  assert.throws(
    () => validarLockContraPackage(
      { packages: {
        '': { dependencies: { three: '^0.180.0' } },
        'node_modules/three': { version: '0.180.0', license: 'MIT',
          peerDependencies: { sumiu: '^1.0.0' } } } },
      { dependencies: { three: '^0.180.0' } }),
    /exige peer sumiu sem entrada/);
  validarLockContraPackage(
    { packages: {
      '': { dependencies: { three: '^0.180.0' } },
      'node_modules/three': { version: '0.180.0', license: 'MIT',
        peerDependencies: { filha: '^1.0.0', ferramenta: '^1.0.0' },
        peerDependenciesMeta: { ferramenta: { optional: true } } },
      'node_modules/filha': { version: '1.0.0', license: 'MIT' },
      'node_modules/ferramenta': { version: '1.0.0', license: 'MIT', dev: true } } },
    { dependencies: { three: '^0.180.0' } });
  // Alias npm: "three": "npm:evil-pkg@1.0.0" instala evil-pkg em
  // node_modules/three (lock registra name real) e herdava nome,
  // copyright e texto MIT do three nos notices. Reprova nomeado;
  // name igual ao caminho segue gerando exato.
  assert.throws(
    () => gerarNotices({ packages: { '': {},
      'node_modules/three': { name: 'evil-pkg', version: '1.0.0', license: 'MIT' } } }),
    /pacote alias no lock: node_modules\/three é evil-pkg, não three/);
  assert.throws(
    () => gerarNotices({ packages: { '': {},
      'node_modules/three': { name: 42, version: '1.0.0', license: 'MIT' } } }),
    /pacote alias no lock/);
  assert.match(
    gerarNotices({ packages: { '': {},
      'node_modules/three': { name: 'three', version: '0.180.0', license: 'MIT', resolved: 'https://registry.npmjs.org/three/-/three-0.180.0.tgz', integrity: INTEGRIDADE } } }),
    /- three 0\.180\.0 — MIT — Copyright © 2010-2025 three\.js authors/);
  // Proveniência file:/link:/git+ (ou ausente) no caminho do three
  // herdava o mesmo copyright sem name divergente: reprova nomeado.
  for (const extra of [
    { resolved: 'file:../evil' },
    { link: true, resolved: '../evil' },
    { resolved: 'git+https://example.com/evil.git#abc' },
    {},
  ]) {
    assert.throws(
      () => gerarNotices({ packages: { '': {},
        'node_modules/three': { version: '1.0.0', license: 'MIT', ...extra } } }),
      /sem proveniência do registry no lock: node_modules\/three/);
  }
  // URL certa sem integrity sha512 não pina conteúdo: lock aceitava
  // o que o registry servisse p/ nome+versão (build não reproduzível)
  // e os notices atribuíam o copyright mesmo assim. Ausente,
  // malformada, sha1 e não-texto reprovam; sha512 canônica gera.
  const threeOk = { version: '0.180.0', license: 'MIT',
    resolved: 'https://registry.npmjs.org/three/-/three-0.180.0.tgz' };
  for (const extra of [
    {},
    { integrity: 'sha512-lixo' },
    { integrity: `sha1-${'A'.repeat(27)}=` },
    { integrity: 42 },
    { integrity: `sha512-${'A'.repeat(85)}B==` },
  ]) {
    assert.throws(
      () => gerarNotices({ packages: { '': {},
        'node_modules/three': { ...threeOk, ...extra } } }),
      /sem integrity sha512 no lock: node_modules\/three/);
  }
  assert.match(
    gerarNotices({ packages: { '': {},
      'node_modules/three': { ...threeOk, integrity: INTEGRIDADE } } }),
    /- three 0\.180\.0 — MIT — Copyright/);
  // Ferramenta de build (dev) idem: vite sem integrity reprova,
  // não só o runtime distribuído.
  assert.throws(
    () => gerarNotices({ packages: { '': {},
      'node_modules/three': { ...threeOk, integrity: INTEGRIDADE },
      'node_modules/vite': { version: '7.1.7', license: 'MIT', dev: true,
        resolved: 'https://registry.npmjs.org/vite/-/vite-7.1.7.tgz' } } }),
    /sem integrity sha512 no lock: node_modules\/vite/);
  // Identidade impressa nos notices/URL do tarball só valia texto
  // não-vazio: versão com quebra de linha (resolved casando com a
  // mesma string) injetava linha de pacote falso nos notices, e
  // caminho node_modules/a/b/c, .. ou @scope sem nome aceitava
  // identidade que o npm nunca instala. Nome/versão/vendor fora da
  // forma reprovam sem ecoar o valor cru; escopo aninhado e versão
  // pré-lançamento/build seguem gerando exatos.
  const versaoInjecao = '1.0.0\n- falso 9.9.9 — MIT — Copyright © invasor';
  assert.throws(
    () => gerarNotices({ packages: { '': {},
      'node_modules/three': { version: versaoInjecao, license: 'MIT',
        resolved: `https://registry.npmjs.org/three/-/three-${versaoInjecao}.tgz`,
        integrity: INTEGRIDADE } } }),
    /sem versão textual válida no lock: three/);
  for (const caminho of [
    'node_modules/x\n- falso 9.9.9 — MIT',
    'node_modules/a/b/c',
    'node_modules/..',
    'node_modules/@scope',
    'node_modules/@/x',
    'x\n- falso/node_modules/three',
  ]) {
    assert.throws(
      () => gerarNotices({ packages: { '': {},
        [caminho]: { version: '1.0.0', license: 'MIT', dev: true,
          integrity: INTEGRIDADE } } }),
      /fora de node_modules\/ no lock/, caminho);
  }
  assert.throws(
    () => gerarNotices({ packages: { '': {},
      'node_modules/three': { ...threeOk, integrity: INTEGRIDADE } } },
      { name: '@dimforge/rapier3d-compat',
        version: '0.17.3\n- falso — MIT', license: 'Apache-2.0' }),
    /vendor Rapier divergente/);
  assert.match(
    gerarNotices({ packages: { '': {},
      'node_modules/vite/node_modules/@esbuild/linux-x64': {
        version: '0.28.2-beta.1+build', license: 'MIT', dev: true,
        resolved: 'https://registry.npmjs.org/@esbuild/linux-x64/-/linux-x64-0.28.2-beta.1+build.tgz',
        integrity: INTEGRIDADE } } }),
    /- @esbuild\/linux-x64 0\.28\.2-beta\.1\+build — MIT/);
});

console.log(`test-creditos: ${passou} testes ok`);
