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
});

t('ajuda exibe créditos sem parâmetro de URL (atribuição OSM visível)', () => {
  const html = htmlAjuda({});
  assert.ok(html.includes('Créditos e licenças'));
  assert.ok(html.includes('OpenStreetMap'));
  assert.ok(html.includes('PROVISÓRIO'));
});

t('notices bate com lockfile e reprova licença copyleft sintética', () => {
  const lock = JSON.parse(readFileSync(resolve(raizLab, 'package-lock.json'), 'utf8'));
  assert.equal(readFileSync(resolve(raizLab, 'public/THIRD_PARTY_NOTICES.txt'), 'utf8'), gerarNotices(lock));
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
    () => gerarNotices({ packages: { '': {}, 'node_modules/nova-lib': { version: '1.0.0', license: 'MIT' } } }),
    /sem copyright registrado/,
  );
  const notices = gerarNotices(lock);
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
    () => gerarNotices({ packages: { '': {}, 'node_modules/x': { version: '1', license: 'Apache-2.0' } } }),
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
    () => gerarNotices({ packages: { '': {}, 'node_modules/constructor': { version: '1.0.0', license: 'MIT' } } }),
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
});

console.log(`test-creditos: ${passou} testes ok`);
