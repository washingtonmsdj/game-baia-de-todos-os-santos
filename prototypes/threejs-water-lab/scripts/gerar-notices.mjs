// Gera public/THIRD_PARTY_NOTICES.txt (do package-lock.json) e
// public/CREDITS.txt (de src/creditosCore.mjs), determinísticos e
// versionados — o build não gera; diff audita. Licença fora da lista
// permitida faz falhar (fail-closed contra copyleft silencioso).
//
// Uso (cwd = raiz do lab):
//   node scripts/gerar-notices.mjs           escreve os dois arquivos
//   node scripts/gerar-notices.mjs --check   só confere; exit != 0 se divergir
// Atalho npm fica para o dono de package.json (patch no relatório da onda).

import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { creditosTextoPlano } from '../src/creditosCore.mjs';

import { parseJsonEstrito } from '../src/runtime/jsonEstrito.mjs';

export { parseJsonEstrito };

export const LICENCAS_PERMITIDAS = new Set([
  'MIT', 'ISC', 'BSD-2-Clause', 'BSD-3-Clause', 'Apache-2.0', 'CC0-1.0',
]);

// Copyright de dependência de RUNTIME (vai no bundle distribuído; o
// lockfile não traz o titular). Pacote de runtime novo sem linha aqui
// faz o gerador falhar: aviso MIT/ISC/BSD sem copyright não cumpre a
// licença, e o bundle não carrega o LICENSE do node_modules.
export const COPYRIGHT_RUNTIME = {
  three: 'Copyright © 2010-2025 three.js authors',
};

const TEXTO_MIT = [
  'The MIT License (MIT)',
  '',
  'Permission is hereby granted, free of charge, to any person obtaining a copy',
  'of this software and associated documentation files (the "Software"), to deal',
  'in the Software without restriction, including without limitation the rights',
  'to use, copy, modify, merge, publish, distribute, sublicense, and/or sell',
  'copies of the Software, and to permit persons to whom the Software is',
  'furnished to do so, subject to the following conditions:',
  '',
  'The above copyright notice and this permission notice shall be included in all',
  'copies or substantial portions of the Software.',
  '',
  'THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR',
  'IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,',
  'FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE',
  'AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER',
  'LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,',
  'OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE',
  'SOFTWARE.',
];

export const VENDOR_RAPIER = {
  name: '@dimforge/rapier3d-compat', version: '0.17.3', license: 'Apache-2.0',
};

export function gerarNotices(lock, vendor = VENDOR_RAPIER) {
  // Lock vazio/ausente gerava notices "válidos" com zero dependências:
  // o gate comparava o arquivo com a mesma geração vazia e aprovava.
  if (!lock || typeof lock !== 'object' || Array.isArray(lock) || !lock.packages
      || typeof lock.packages !== 'object' || Array.isArray(lock.packages)
      || !Object.hasOwn(lock.packages, '')) {
    throw new Error('package-lock.json sem packages/raiz: notices não geráveis');
  }
  if (vendor?.name !== VENDOR_RAPIER.name
      || typeof vendor?.version !== 'string' || !vendor.version.trim()
      || vendor?.license !== 'Apache-2.0') {
    throw new Error(
      `vendor Rapier divergente do declarado: ${vendor?.name}@${vendor?.version} ${vendor?.license}`);
  }
  const pacotes = [];
  for (const [caminho, info] of Object.entries(lock.packages)) {
    if (!caminho) continue; // raiz do projeto, não é terceiro
    if (!/(^|\/)node_modules\/[^/]/.test(caminho)) {
      throw new Error(`pacote fora de node_modules/ no lock: ${caminho}`);
    }
    const nome = caminho.replace(/^.*node_modules\//, '');
    if (!info || typeof info !== 'object') {
      throw new Error(`entrada de lock inválida: ${caminho}`);
    }
    // Alias npm ("three": "npm:evil-pkg@1.0.0") instala outro pacote
    // no caminho node_modules/three e o lock registra o nome real em
    // info.name. Sem conferir, o pacote alheio herdava nome, copyright
    // e texto de licença do three nos notices distribuídos. Nome
    // divergente do caminho reprova até o copyright do pacote real
    // ser registrado pelo nome dele.
    if ('name' in info && info.name !== nome) {
      const real = typeof info.name === 'string' ? info.name : typeof info.name;
      throw new Error(
        `pacote alias no lock: ${caminho} é ${real}, `
        + `não ${nome} — notices não atribuem copyright pelo caminho`);
    }
    const licenca = info.license ?? null;
    if (!licenca || !LICENCAS_PERMITIDAS.has(licenca)) {
      throw new Error(`licença não permitida/ausente: ${nome}@${info.version ?? '?'} = ${licenca}`);
    }
    if (typeof info.version !== 'string' || !info.version.trim()) {
      throw new Error(`pacote sem versão textual no lock: ${nome} (${caminho})`);
    }
    if ('dev' in info && typeof info.dev !== 'boolean') {
      throw new Error(`pacote com dev não-booleano no lock: ${nome} (${caminho})`);
    }
    // Proveniência também é identidade: "three": "file:../evil" (ou
    // link:/git+) instala código alheio em node_modules/three sem
    // info.name divergente — e herdava nome, copyright e texto MIT
    // do three nos notices, igual ao alias npm acima. Pacote de
    // runtime só atribui copyright com o tarball do registry para
    // este nome+versão; resolved presente fora disso (file/link/git/
    // outro nome) reprova em qualquer pacote. Registry espelho novo
    // exige declarar a proveniência aqui, não passar em silêncio.
    const tarball = `https://registry.npmjs.org/${nome}/-/`
      + `${nome.split('/').pop()}-${info.version}.tgz`;
    if (info.link || ('resolved' in info && info.resolved !== tarball)
        || (info.dev !== true && info.resolved !== tarball)) {
      const origem = typeof info.resolved === 'string' ? info.resolved : 'ausente';
      throw new Error(
        `pacote sem proveniência do registry no lock: ${caminho} `
        + `(resolved=${origem}, esperado ${tarball}) — `
        + 'notices não atribuem copyright pelo caminho');
    }
    pacotes.push({ nome, versao: info.version, licenca, dev: info.dev === true });
  }
  if (!pacotes.length) {
    throw new Error('package-lock.json sem nenhuma dependência: notices não geráveis');
  }
  pacotes.sort((a, b) => a.nome.localeCompare(b.nome) || a.versao.localeCompare(b.versao));
  // Runtime (bundle distribuído) separado de build/dev (não distribuído
  // no artefato do jogo): listar binário de plataforma do esbuild/rollup
  // como se fosse distribuído era ruído e escondia o que de fato vai.
  const runtime = pacotes.filter((p) => !p.dev);
  const build = pacotes.filter((p) => p.dev);
  for (const p of runtime) {
    if (['MIT', 'ISC', 'BSD-2-Clause', 'BSD-3-Clause', 'Apache-2.0'].includes(p.licenca) && !Object.hasOwn(COPYRIGHT_RUNTIME, p.nome)) {
      throw new Error(`dependência de runtime sem copyright registrado em COPYRIGHT_RUNTIME: ${p.nome}@${p.versao} (${p.licenca})`);
    }
    // Só o texto MIT é embutido abaixo. Runtime ISC/BSD/Apache/CC0
    // sairia só com nome+licença, sem condições/texto: fail-closed até
    // o gerador embutir o texto integral da licença nova.
    if (p.licenca !== 'MIT') {
      throw new Error(
        `dependência de runtime ${p.nome}@${p.versao} sob ${p.licenca}: `
        + 'gerar-notices ainda não embute o texto integral dessa licença');
    }
  }
  const linhas = [
    'Bay of All Saints — Avisos de software de terceiros',
    'Gerado por scripts/gerar-notices.mjs a partir de package-lock.json. Não editar à mão.',
    '',
    'Vendorizado (fora do lockfile):',
    `- ${vendor.name} ${vendor.version} — ${vendor.license} (vendor/rapier3d-compat/LICENSE, NOTICE; patch local em PATCH-LOCAL.md)`,
    '',
    `Dependências de runtime distribuídas no bundle (${runtime.length}):`,
    ...runtime.map((p) => `- ${p.nome} ${p.versao} — ${p.licenca}${Object.hasOwn(COPYRIGHT_RUNTIME, p.nome) ? ` — ${COPYRIGHT_RUNTIME[p.nome]}` : ''}`),
    '',
    `Dependências só de build/desenvolvimento, não distribuídas no bundle (${build.length}):`,
    ...build.map((p) => `- ${p.nome} ${p.versao} — ${p.licenca}`),
    '',
    'Apache-2.0 integral em vendor/rapier3d-compat/LICENSE (com NOTICE).',
  ];
  if (runtime.some((p) => p.licenca === 'MIT')) linhas.push('', ...TEXTO_MIT);
  return linhas.join('\n') + '\n';
}

// package.json × lockfile: dependência declarada sem entrada no lock
// (ou lock de outro projeto) não pode gerar notices que a omitem.
export function validarLockContraPackage(lock, pkg) {
  const raiz = lock?.packages?.[''];
  if (!raiz || typeof raiz !== 'object') {
    throw new Error('package-lock.json sem entrada raiz');
  }
  for (const campo of ['dependencies', 'devDependencies', 'optionalDependencies']) {
    const declaradas = pkg?.[campo] ?? {};
    const noLock = raiz[campo] ?? {};
    for (const [origem, mapa] of [['package.json', declaradas], ['lockfile', noLock]]) {
      if (!mapa || typeof mapa !== 'object' || Array.isArray(mapa)
          || Object.values(mapa).some((v) => typeof v !== 'string' || !v.trim())) {
        throw new Error(`${campo} do ${origem} deve ser objeto nome->spec textual`);
      }
    }
    for (const nome of Object.keys(declaradas)) {
      // hasOwn, não `in`: "constructor"/"toString" herdados do
      // protótipo fingiam presença no lock.
      if (!Object.hasOwn(noLock, nome)) {
        throw new Error(`${campo}.${nome} do package.json ausente no lockfile`);
      }
      if (noLock[nome] !== declaradas[nome]) {
        throw new Error(
          `${campo}.${nome} diverge: package.json=${declaradas[nome]} lockfile=${noLock[nome]}`);
      }
      if (!lock.packages[`node_modules/${nome}`]) {
        throw new Error(`${campo}.${nome} sem node_modules/${nome} no lockfile`);
      }
      // Dependência de runtime marcada dev:true no lock caía na lista
      // "só build, não distribuída" dos notices: sem copyright, sem
      // texto da licença, e o gate comparava com a mesma geração
      // (sonda 17/12). dev:true é contradição com dependencies/
      // optionalDependencies declaradas — reprova nomeado.
      if (campo !== 'devDependencies'
          && lock.packages[`node_modules/${nome}`].dev === true) {
        throw new Error(
          `${campo}.${nome} é dependência de runtime mas está dev:true no lockfile`);
      }
    }
    for (const nome of Object.keys(noLock)) {
      if (!Object.hasOwn(declaradas, nome)) {
        throw new Error(`lockfile declara ${campo}.${nome} que o package.json não declara`);
      }
    }
  }
  // A checagem direta acima não basta: dependência TRANSITIVA de
  // runtime marcada dev:true também caía na lista "só build, não
  // distribuída" dos notices, sem copyright/texto da licença, embora
  // o bundle a carregue via pacote pai (sonda: three -> evil dev:true
  // passava e evil saía como build). Alcançável da raiz por
  // dependencies/optionalDependencies é runtime por definição; dev:true
  // nesse caminho é contradição do lock e reprova nomeado.
  const resolver = (de, nome) => {
    let base = de;
    for (;;) {
      const candidato = `${base ? `${base}/` : ''}node_modules/${nome}`;
      if (Object.hasOwn(lock.packages, candidato)) return candidato;
      if (!base) return null;
      const corte = base.lastIndexOf('/node_modules/');
      if (corte >= 0) base = base.slice(0, corte);
      else if (base.startsWith('node_modules/')) base = '';
      else return null;
    }
  };
  const fila = [];
  for (const campo of ['dependencies', 'optionalDependencies']) {
    for (const nome of Object.keys(pkg?.[campo] ?? {})) {
      fila.push([resolver('', nome), nome]);
    }
  }
  const visitados = new Set();
  while (fila.length) {
    const [caminho, nome] = fila.shift();
    if (!caminho || visitados.has(caminho)) continue;
    visitados.add(caminho);
    const info = lock.packages[caminho];
    if (!info || typeof info !== 'object' || Array.isArray(info)) {
      throw new Error(`entrada de lock inválida: ${caminho}`);
    }
    if (info.dev === true) {
      throw new Error(
        `dependência de runtime ${nome} (${caminho}) está dev:true no lockfile`);
    }
    for (const campo of ['dependencies', 'optionalDependencies']) {
      const mapa = info[campo] ?? {};
      if (!mapa || typeof mapa !== 'object' || Array.isArray(mapa)
          || Object.values(mapa).some((v) => typeof v !== 'string' || !v.trim())) {
        throw new Error(`${campo} de ${caminho} deve ser objeto nome->spec textual`);
      }
      for (const filho of Object.keys(mapa)) {
        const resolvido = resolver(caminho, filho);
        if (!resolvido && campo === 'dependencies') {
          throw new Error(
            `${caminho} depende de ${filho} sem entrada no lockfile`);
        }
        if (resolvido) fila.push([resolvido, filho]);
      }
    }
    // Peer obrigatória também é runtime: o pai não funciona sem ela,
    // o npm a instala ao lado e o bundle a carrega, mas ela não
    // aparece em dependencies — marcada dev:true, saía nos notices
    // como "só build, não distribuída", sem copyright (sonda 18/12).
    // Peer opcional declarada (peerDependenciesMeta.optional) não
    // prova distribuição: presente só para build/teste segue build.
    const pares = info.peerDependencies ?? {};
    if (!pares || typeof pares !== 'object' || Array.isArray(pares)
        || Object.values(pares).some((v) => typeof v !== 'string' || !v.trim())) {
      throw new Error(`peerDependencies de ${caminho} deve ser objeto nome->spec textual`);
    }
    const paresMeta = info.peerDependenciesMeta ?? {};
    if (!paresMeta || typeof paresMeta !== 'object' || Array.isArray(paresMeta)) {
      throw new Error(`peerDependenciesMeta de ${caminho} deve ser objeto`);
    }
    for (const filho of Object.keys(pares)) {
      const meta = paresMeta[filho];
      if (meta != null && (typeof meta !== 'object' || Array.isArray(meta)
          || ('optional' in meta && typeof meta.optional !== 'boolean'))) {
        throw new Error(
          `peerDependenciesMeta.${filho} de ${caminho} deve ser objeto com optional booleano`);
      }
      if (meta?.optional === true) continue;
      const resolvido = resolver(caminho, filho);
      if (!resolvido) {
        throw new Error(
          `${caminho} exige peer ${filho} sem entrada no lockfile`);
      }
      fila.push([resolvido, filho]);
    }
    // Bundled também é runtime: pacote dentro do tarball do pai
    // (bundleDependencies/bundledDependencies, entrada inBundle no
    // lock) viaja com ele, mas não aparece em dependencies — marcado
    // dev:true, saía nos notices como "só build, não distribuída",
    // sem copyright, embora distribuído dentro do pai (sonda 18/12).
    // Declaração nas duas grafias do npm (lista de nomes, mapa ou
    // true = todas as dependencies, já seguidas acima) e entrada
    // inBundle aninhada direta mesmo sem declaração do pai.
    const empacotados = new Set();
    for (const campo of ['bundleDependencies', 'bundledDependencies']) {
      const declarado = info[campo];
      if (declarado == null || declarado === false || declarado === true) continue;
      const nomes = Array.isArray(declarado) ? declarado
        : (typeof declarado === 'object' ? Object.keys(declarado) : null);
      if (!nomes || nomes.some((n) => typeof n !== 'string' || !n.trim())) {
        throw new Error(`${campo} de ${caminho} deve ser lista/mapa de nomes`);
      }
      for (const filho of nomes) empacotados.add(filho);
    }
    const prefixo = `${caminho}/node_modules/`;
    for (const outro of Object.keys(lock.packages)) {
      if (!outro.startsWith(prefixo)) continue;
      const resto = outro.slice(prefixo.length);
      if (resto.includes('/node_modules/')) continue;
      const filhoInfo = lock.packages[outro];
      if (filhoInfo && typeof filhoInfo === 'object' && filhoInfo.inBundle === true) {
        empacotados.add(resto);
      }
    }
    for (const filho of empacotados) {
      const resolvido = resolver(caminho, filho);
      if (!resolvido) {
        throw new Error(
          `${caminho} empacota (bundle) ${filho} sem entrada no lockfile`);
      }
      fila.push([resolvido, filho]);
    }
  }
}

const ehPrincipal = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (ehPrincipal) {
  // Argumento desconhecido reprova: "--chek" digitado errado escrevia
  // os arquivos em vez de só conferir.
  const args = process.argv.slice(2);
  if (args.some((a) => a !== '--check') || args.length > 1) {
    console.error(`uso: node scripts/gerar-notices.mjs [--check] (recebido: ${args.join(' ')})`);
    process.exit(2);
  }
  const raizLab = resolve(dirname(fileURLToPath(import.meta.url)), '..');
  const lock = parseJsonEstrito(readFileSync(resolve(raizLab, 'package-lock.json'), 'utf8'));
  const pkg = parseJsonEstrito(readFileSync(resolve(raizLab, 'package.json'), 'utf8'));
  const vendor = parseJsonEstrito(readFileSync(
    resolve(raizLab, 'vendor/rapier3d-compat/package.json'), 'utf8'));
  validarLockContraPackage(lock, pkg);
  const saidas = [
    ['public/THIRD_PARTY_NOTICES.txt', gerarNotices(lock, vendor)],
    ['public/CREDITS.txt', creditosTextoPlano()],
  ];
  const check = args.includes('--check');
  let divergiu = false;
  for (const [rel, conteudo] of saidas) {
    const destino = resolve(raizLab, rel);
    if (check) {
      const atual = existsSync(destino) ? readFileSync(destino, 'utf8') : null;
      if (atual !== conteudo) { console.error(`DIVERGE: ${rel}`); divergiu = true; }
      else console.log(`OK: ${rel}`);
    } else {
      writeFileSync(destino, conteudo);
      console.log(`escrito: ${rel}`);
    }
  }
  process.exit(divergiu ? 1 : 0);
}
