// Agregador de testes JS do lab Three.js (onda 1 nº 3; onda 3 nº 17:
// núcleo puro em run-tests-core.mjs, --rapidos/--pesados/--shard/--json,
// categorias bloqueado-dado e pulado-dado, vermelho conhecido só com
// assinatura — correção C1).
//
// Descobre os test-*.mjs desta pasta e roda cada um como processo filho
// (cwd = raiz do lab), sequencial por padrão, timeout 120 s (600 s nos
// pesados nomeados no core). Exit fiel: falha/timeout/erro/vazio
// (exit 0 sem saída, nenhum assert provado) reprovam;
// vermelho conhecido (só com a assinatura declarada), bloqueado-dado
// (só ENOENT do arquivo nomeado) e pulado-dado (skip por dado ausente,
// nunca disfarçado de verde) são reportados em destaque e sozinhos não
// reprovam. Declarações e regras: run-tests-core.mjs.
//
// Uso:
//   npm run test                          todos os test-*.mjs
//   npm run test:rapidos / test:pesados   sem pesados / só pesados
//   node scripts/run-tests.mjs <trecho>   só os que casam o trecho
//   node scripts/run-tests.mjs --list [--rapidos|--pesados] [--shard=1/3]
//   node scripts/run-tests.mjs --pesados --shard=2/3 --json=tempos.json
//   npm run check:all                     validate/build + JS rápidos +
//                                         JS pesados + Python (C5: sinal
//                                         barato primeiro; --fail-fast
//                                         para na primeira etapa/teste
//                                         que reprovar)
//
// Opções: --timeout=<s> (120), --timeout-pesado=<s> (600),
// --timeout-python=<s> (1800), --timeout-check=<s> (1800, próprio da
// etapa de build — C4), --fail-fast, --paralelo=<n> (1; paralelizar
// distorce testes com teto de tempo e o sumário sai marcado
// NÃO-CANÔNICO — C7; proibido no caminho oficial/CI, onde o
// paralelismo é entre shards/runners). Env: BOAS_TEST_TIMEOUT_S,
// BOAS_TEST_TIMEOUT_PESADO_S, BOAS_TEST_TIMEOUT_PYTHON_S,
// BOAS_TEST_TIMEOUT_CHECK_S. Valor inválido (flag ou env) é erro de
// uso exit 2 nomeando a origem, nunca padrão silencioso (C9).
// Timeout mata a árvore inteira (grupo de processo no POSIX,
// taskkill /T no Windows): neto de npm/vite/python não vira órfão (C4).

import { spawn } from 'node:child_process';
import { readdir, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  PESADOS, VERMELHOS_CONHECIDOS, BLOQUEADOS_DADO, MARCADOR_PULADO,
  categorizar, selecionarTestes, montarRelatorio, declaracoesOrfas,
  analisarArgsAgregador, planoEtapasCheckAll, enoentDeclaradoNaLinha,
  ehTesteAgregador, ARGS_ETAPA_PYTHON, vereditoEtapaPython,
} from './run-tests-core.mjs';

const aqui = dirname(fileURLToPath(import.meta.url));
const raizLab = resolve(aqui, '..');
const raizRepo = resolve(raizLab, '..', '..');

const AJUDA = `Agregador de testes JS — Bay of All Saints (lab Three.js)

  node scripts/run-tests.mjs [trecho...]        roda os test-*.mjs que casam
  node scripts/run-tests.mjs --rapidos          exclui os pesados nomeados
  node scripts/run-tests.mjs --pesados          só os pesados nomeados
  node scripts/run-tests.mjs --pesados --shard=1/3
  node scripts/run-tests.mjs --json=tempos.json relatório boas/run-tests-v1
  node scripts/run-tests.mjs --list             lista sem rodar (respeita filtros/shard)
  node scripts/run-tests.mjs --check-all        validate/build + JS rápidos + JS pesados + Python
  node scripts/run-tests.mjs --check-all --fail-fast
                                                para na primeira etapa/teste que reprovar

Opções: --timeout=<s> (120), --timeout-pesado=<s> (600),
        --timeout-python=<s> (1800), --timeout-check=<s> (1800),
        --fail-fast, --paralelo=<n> (1; >1 marca o sumário NÃO-CANÔNICO)

Exit code: 0 se tudo verde (vermelho conhecido com assinatura,
bloqueado-dado e pulado-dado declarados não reprovam sozinhos, mas são
reportados); 1 se houver falha inesperada/timeout/erro/vazio (exit 0
sem saída); 2 erro de uso.`;

function formatarDuracao(ms) {
  if (ms < 1000) return `${Math.round(ms)} ms`;
  const s = ms / 1000;
  if (s < 60) return `${s.toFixed(1).replace('.', ',')} s`;
  const min = Math.floor(s / 60);
  const resto = (s - min * 60).toFixed(1).replace('.', ',');
  return `${min} min ${resto} s`;
}

// Mata a árvore do filho (C4): no POSIX o filho nasce líder do próprio
// grupo (detached) e o sinal vai para o grupo inteiro (-pid), alcançando
// netos de npm/vite/python; no Windows, taskkill /T (SIGKILL vira /F).
// Sem isso, timeout deixava órfão segurando CPU/porta/dist e flakeava a
// rodada seguinte.
function matarArvore(filho, sinal) {
  if (!filho?.pid) return;
  if (process.platform === 'win32') {
    const args = ['/PID', String(filho.pid), '/T'];
    if (sinal === 'SIGKILL') args.push('/F');
    try {
      spawn('taskkill', args, { windowsHide: true, stdio: 'ignore' }).on('error', () => {});
    } catch { /* filho já morto: nada a matar */ }
    return;
  }
  try {
    process.kill(-filho.pid, sinal);
  } catch {
    try { filho.kill(sinal); } catch { /* já morto */ }
  }
}

// Roda um comando capturando a saída, com timeout (SIGTERM na árvore e,
// após 5 s, SIGKILL na árvore). Resolve sempre; nunca rejeita por
// exit != 0 do filho. Exportado para o teste de órfãos (C4) em
// test-run-tests.mjs; importar este módulo não roda o agregador.
export function executar(comando, args, { cwd, timeoutS, gracaMorteMs = 5000 }) {
  return new Promise((resolvePromise) => {
    const inicio = Date.now();
    let filho;
    try {
      filho = spawn(comando, args, {
        cwd, windowsHide: true,
        detached: process.platform !== 'win32',
      });
    } catch (erro) {
      resolvePromise({ codigo: null, sinal: null, timeout: false, erroSpawn: erro, saida: '', ms: 0 });
      return;
    }
    let saida = '';
    let estourou = false;
    let timerMorte = null;
    let vigia = null;
    const grupoVivo = () => {
      if (process.platform === 'win32' || !filho.pid) return false;
      try { process.kill(-filho.pid, 0); return true; } catch { return false; }
    };
    const pararVigia = () => {
      if (timerMorte) clearTimeout(timerMorte);
      if (vigia) clearInterval(vigia);
      timerMorte = null; vigia = null;
    };
    const timer = setTimeout(() => {
      estourou = true;
      matarArvore(filho, 'SIGTERM');
      // O líder pode morrer no SIGTERM com neto ignorando o sinal: o
      // close dele NÃO cancela o SIGKILL. Vigia o grupo e só desarma
      // quando o grupo some; na graça vencida, SIGKILL na árvore.
      timerMorte = setTimeout(() => { matarArvore(filho, 'SIGKILL'); pararVigia(); }, gracaMorteMs);
      if (process.platform !== 'win32') {
        vigia = setInterval(() => { if (!grupoVivo()) pararVigia(); }, 50);
      }
    }, timeoutS * 1000);
    // Linhas de declaração (skip/vermelho conhecido/ENOENT do dado)
    // sobrevivem ao truncamento do rabo: marcador emitido no início
    // seguido de log gigante era cortado e o pulado-dado virava
    // "verde" na categorização — skip disfarçado de verde provado.
    let truncou = false;
    let restoLinha = '';
    const declaracoes = [];
    // Teto POR TIPO, não único: 20 linhas ENOENT genéricas enchiam o
    // teto único e o BOAS-PULADO seguinte era cortado no truncamento
    // — skip virava "verde" provado (sonda: 20 ENOENT + marcador +
    // log gigante -> categoria verde). ENOENT do arquivo declarado e
    // trecho obrigatório da assinatura têm balde próprio pelo mesmo
    // motivo (bloqueado/vermelho conhecido não some atrás de ruído).
    const arquivosDeclarados = [...BLOQUEADOS_DADO.values()].map((d) => d.arquivoAusente);
    const trechosObrigatorios = [...VERMELHOS_CONHECIDOS.values()]
      .map((d) => d.trechoObrigatorio).filter(Boolean);
    // O trechoPuladoDado (skip sem BOAS-PULADO, ex.: 'rede inteira
    // pulada') era a forma de declaração sem balde: emitido no início
    // e seguido de log gigante, caía no truncamento e o exit 0 virava
    // "verde" provado (sonda 18/12: controle pulado-dado, com log
    // gigante verde). Balde próprio, mesma régua includes do categorizar.
    const trechosPulados = [...VERMELHOS_CONHECIDOS.values()]
      .map((d) => d.trechoPuladoDado).filter(Boolean);
    const tetos = { pulado: 5, vermelho: 5, trecho: 5, trechoPulado: 5, enoentDeclarado: 5, enoent: 20 };
    const contagens = { pulado: 0, vermelho: 0, trecho: 0, trechoPulado: 0, enoentDeclarado: 0, enoent: 0 };
    const guardar = (tipo, linha) => {
      if (contagens[tipo] < tetos[tipo]) { contagens[tipo]++; declaracoes.push(linha); }
    };
    // Coleta com a MESMA régua ancorada da categorização, não
    // substring: 5 linhas de ruído com 'BOAS-PULADO:' no meio (que o
    // MARCADOR_PULADO ancorado rejeita) enchiam o balde, o marcador
    // real seguinte era cortado no truncamento e o skip virava
    // "verde" provado (sonda 18/12). Idem marcador de vermelho
    // conhecido fora do formato e ENOENT de 'official_surfaces.json.bak'
    // enchendo os baldes e derrubando a declaração real p/ falha.
    // Marcador abaixo do msMinimo não é a assinatura: guardá-lo enchia
    // o balde e o marcador real caía no truncamento (sonda 18/12:
    // 5× ms=1 + ms=25000 + log gigante -> falha, não vermelho
    // conhecido). Coleta com a mesma régua da assinaturaConfere.
    const declaracoesVermelho = [...VERMELHOS_CONHECIDOS.values()];
    const marcadorVermelhoValido = (linha) => declaracoesVermelho.some((d) => {
      const m = d.marcador.exec(linha);
      return m && Number(m[1]) >= d.msMinimo;
    });
    const analisarLinha = (linha) => {
      if (MARCADOR_PULADO.test(linha)) guardar('pulado', linha);
      else if (marcadorVermelhoValido(linha)) guardar('vermelho', linha);
      else if (trechosObrigatorios.some((t) => linha.includes(t))) guardar('trecho', linha);
      else if (trechosPulados.some((t) => linha.includes(t))) guardar('trechoPulado', linha);
      else if (arquivosDeclarados.some((a) => enoentDeclaradoNaLinha(linha, a))) {
        guardar('enoentDeclarado', linha);
      } else if (linha.includes('ENOENT')) guardar('enoent', linha);
    };
    const acumular = (trechoBruto) => {
      const trecho = String(trechoBruto);
      const partes = trecho.split('\n');
      if (partes.length > 1) {
        analisarLinha(restoLinha + partes[0]);
        for (let i = 1; i < partes.length - 1; i++) analisarLinha(partes[i]);
        restoLinha = partes[partes.length - 1];
      } else {
        restoLinha += trecho;
      }
      // Linha gigante sem quebra derrotava o teto de saída: o resto
      // crescia sem limite e cada chunk recopiar a linha inteira
      // (quadrático) — sonda: marcador + 40 MB numa linha só estourou
      // o timeout de 30 s do agregador e o pulado-dado virou timeout.
      // Acima do teto, o trecho parcial já é varrido como evidência de
      // declaração e só a cauda de sobreposição fica p/ o próximo
      // chunk (marcador cortado na fronteira ainda é enxergado).
      if (restoLinha.length > 65_536) {
        analisarLinha(restoLinha);
        restoLinha = restoLinha.slice(-256);
      }
      saida += trecho;
      // Mantém só o rabo: o sumário mostra as últimas linhas da falha.
      if (saida.length > 200_000) { truncou = true; saida = saida.slice(-100_000); }
    };
    const saidaFinal = () => (truncou && declaracoes.length
      ? declaracoes.join('\n') + '\n' + saida
      : saida);
    filho.stdout?.on('data', acumular);
    filho.stderr?.on('data', acumular);
    // No timeout, resolver no close do líder deixava o próximo teste
    // rodando ao lado do neto teimoso ainda vivo (até a graça do
    // SIGKILL): contenção/porta do órfão flakeava o teste seguinte.
    // Só resolve quando o grupo some, com teto graça+2 s para nunca
    // travar o agregador se o grupo não morrer nem no SIGKILL.
    let aguardandoGrupo = false;
    const finalizar = (resultado) => {
      if ((!estourou && !aguardandoGrupo) || process.platform === 'win32' || !grupoVivo()) {
        pararVigia();
        resolvePromise({ ...resultado, saida: saidaFinal(), ms: Date.now() - inicio });
        return;
      }
      const limite = Date.now() + gracaMorteMs + 2000;
      const espera = setInterval(() => {
        if (!grupoVivo() || Date.now() > limite) {
          clearInterval(espera);
          pararVigia();
          resolvePromise({ ...resultado, saida: saidaFinal(), ms: Date.now() - inicio });
        }
      }, 25);
    };
    let encerrado = false;
    const encerrar = (resultado) => {
      if (encerrado) return;
      encerrado = true;
      clearTimeout(timer);
      finalizar(resultado);
    };
    // Encerra matando o resto do grupo: neto esquecido (com pipe
    // herdado ou stdio redirecionado) não segura porta/CPU p/ o
    // próximo teste. Neto que ignora SIGTERM escala p/ SIGKILL após
    // a graça e finalizar() só resolve com o grupo morto.
    const encerrarMatandoGrupo = (resultado) => {
      if (encerrado) return;
      filho.stdout?.destroy();
      filho.stderr?.destroy();
      // Grupo já morto (caminho normal): nada a matar. No Windows não
      // há como sondar o grupo, então o taskkill /T vai sempre.
      if (process.platform === 'win32' || grupoVivo()) matarArvore(filho, 'SIGTERM');
      if (process.platform !== 'win32' && grupoVivo()) {
        aguardandoGrupo = true;
        timerMorte = setTimeout(() => { matarArvore(filho, 'SIGKILL'); pararVigia(); }, gracaMorteMs);
        vigia = setInterval(() => { if (!grupoVivo()) pararVigia(); }, 50);
      }
      encerrar(resultado);
    };
    filho.on('error', (erro) => {
      encerrar({ codigo: null, sinal: null, timeout: estourou, erroSpawn: erro });
    });
    filho.on('close', (codigo, sinal) => {
      // Filho que sai deixando neto com stdio redirecionado: o pipe
      // fecha junto com o líder e o 'close' chega antes do dreno de
      // 250 ms do 'exit' — encerrar direto aqui resolvia com o órfão
      // vivo (sonda: neto stdio:'ignore' sobrevivia ao executar()).
      // Sem timeout, close também mata o resto do grupo; com
      // timeout, quem manda é a espera de finalizar(), como antes.
      if (estourou) encerrar({ codigo, sinal, timeout: true, erroSpawn: null });
      else encerrarMatandoGrupo({ codigo, sinal, timeout: false, erroSpawn: null });
    });
    // Filho que sai deixando neto com o stdout herdado: 'close' só vem
    // quando o pipe fecha, então o agregador esperava o neto inteiro e
    // marcava timeout de um teste que já tinha saído (flaky de servidor
    // esquecido). No 'exit', drena 250 ms do que já estava no pipe,
    // mata o resto do grupo (órfão não segura porta p/ o próximo) e
    // resolve com o código real do filho. No timeout, quem manda é a
    // espera do grupo em finalizar(), como antes.
    filho.on('exit', (codigo, sinal) => {
      if (estourou || encerrado) return;
      setTimeout(() => {
        encerrarMatandoGrupo({ codigo, sinal, timeout: false, erroSpawn: null });
      }, 250);
    });
  });
}

function raboDaSaida(saida, linhas = 25) {
  const todas = saida.replace(/\s+$/, '').split('\n');
  const corte = todas.slice(-linhas);
  const prefixo = todas.length > linhas ? [`    … (${todas.length - linhas} linhas omitidas)`] : [];
  return [...prefixo, ...corte.map((linha) => `    ${linha}`)].join('\n');
}

async function descobrirTestes(opcoes) {
  const entradas = await readdir(aqui);
  const todos = entradas.filter(ehTesteAgregador);
  // C6: declaração órfã (pesado/vermelho/bloqueado renomeado) é erro de
  // uso nomeado, nunca rebaixamento silencioso ao teto de 120 s.
  const orfas = declaracoesOrfas(todos);
  if (orfas.length) {
    throw new Error(
      'declaração(ões) órfã(s) em run-tests-core.mjs sem arquivo na pasta: ' +
        orfas.map((o) => `${o.nome} (${o.origem})`).join(', '),
    );
  }
  return selecionarTestes(todos, opcoes);
}

async function rodarUmTeste(nome, opcoes) {
  const pesado = PESADOS.has(nome);
  const timeoutS = pesado ? opcoes.timeoutPesadoS : opcoes.timeoutS;
  const resultado = await executar(process.execPath, [resolve(aqui, nome)], { cwd: raizLab, timeoutS });
  const categoria = categorizar(nome, resultado);
  // Falha num arquivo com declaração, mas sem casar a assinatura/ENOENT
  // nomeado: nomear para ninguém ler como "o vermelho de sempre".
  const declaradoSemAssinatura =
    categoria === 'falha' && (VERMELHOS_CONHECIDOS.has(nome) || BLOQUEADOS_DADO.has(nome));
  return { nome, pesado, timeoutS, categoria, declaradoSemAssinatura, ...resultado };
}

function imprimirResultado(r) {
  const rotulos = {
    verde: 'ok      ', falha: 'FALHA   ', timeout: 'TIMEOUT ', erro: 'ERRO    ',
    'vermelho-conhecido': 'VERMELHO CONHECIDO',
    'bloqueado-dado': 'BLOQUEADO-DADO',
    'pulado-dado': 'PULADO-DADO',
    vazio: 'VAZIO   ',
  };
  const detalhe =
    r.categoria === 'timeout'
      ? ` (teto de ${r.timeoutS} s do agregador; não é vermelho de assert)`
      : r.categoria === 'falha' || r.categoria === 'vermelho-conhecido' || r.categoria === 'bloqueado-dado'
        ? ` (exit ${r.codigo}${r.sinal ? `, sinal ${r.sinal}` : ''})`
        : r.categoria === 'erro'
          ? ` (${r.erroSpawn?.message ?? 'erro ao iniciar'})`
          : r.categoria === 'vazio'
            ? ' (exit 0 sem saída: teste vazio/mudo não prova assert nenhum)'
            : '';
  console.log(`[${rotulos[r.categoria]}] ${r.nome} — ${formatarDuracao(r.ms)}${detalhe}`);
  if (r.categoria === 'vermelho-conhecido') console.log(`    motivo declarado: ${VERMELHOS_CONHECIDOS.get(r.nome).motivo}`);
  if (r.categoria === 'bloqueado-dado') {
    const d = BLOQUEADOS_DADO.get(r.nome);
    console.log(`    motivo declarado: ${d.motivo}; remoção: ${d.condicaoRemocao}`);
  }
  if (r.categoria === 'pulado-dado') {
    console.log('    skip declarado (BOAS-PULADO): exit 0 sem provar a integração pulada; não é verde.');
  }
  if (r.declaradoSemAssinatura) {
    console.log('    ATENÇÃO: arquivo com declaração, mas a falha NÃO casa a assinatura/ENOENT nomeado — falha normal (regressão nova?).');
  }
  if (r.categoria !== 'verde' && r.categoria !== 'pulado-dado' && r.saida.trim()) {
    console.log(raboDaSaida(r.saida));
  }
}

function descricaoSelecao(opcoes) {
  const partes = [opcoes.rapidos ? 'rapidos' : opcoes.pesados ? 'pesados' : 'todos'];
  if (opcoes.shard) partes.push(`shard ${opcoes.shard.i}/${opcoes.shard.n}`);
  if (opcoes.filtros.length) partes.push(`filtro ${opcoes.filtros.join(',')}`);
  return partes.join(' · ');
}

async function rodarTestesJs(opcoes, rotuloEtapa = null) {
  const testes = await descobrirTestes(opcoes);
  if (testes.length === 0) {
    console.error('Nenhum test-*.mjs encontrado para a seleção: ' + descricaoSelecao(opcoes));
    return { ok: false, codigoSaida: 2, resultados: [] };
  }
  console.log(
    `${rotuloEtapa ? `Etapa ${rotuloEtapa}: ` : ''}Testes JS (${descricaoSelecao(opcoes)}): ${testes.length} arquivo(s), timeout de ${opcoes.timeoutS} s ` +
      `(${opcoes.timeoutPesadoS} s nos ${testes.filter((n) => PESADOS.has(n)).length} pesados), ` +
      (opcoes.paralelo > 1
        ? `paralelo=${opcoes.paralelo} — NÃO-CANÔNICO (paralelo): tetos de tempo distorcidos, não comparável ao sequencial oficial`
        : 'sequencial') +
      (opcoes.failFast ? ', --fail-fast' : ''),
  );
  const inicio = Date.now();
  const resultados = [];
  const reprovou = (r) => ['falha', 'timeout', 'erro', 'vazio'].includes(r.categoria);
  if (opcoes.paralelo <= 1) {
    for (const nome of testes) {
      const r = await rodarUmTeste(nome, opcoes);
      resultados.push(r);
      imprimirResultado(r);
      if (opcoes.failFast && reprovou(r)) break;
    }
  } else {
    let indice = 0;
    let parar = false;
    const trabalhadores = Array.from({ length: Math.min(opcoes.paralelo, testes.length) }, async () => {
      while (indice < testes.length && !parar) {
        const nome = testes[indice++];
        const r = await rodarUmTeste(nome, opcoes);
        resultados.push(r);
        imprimirResultado(r);
        if (opcoes.failFast && reprovou(r)) parar = true;
      }
    });
    await Promise.all(trabalhadores);
    resultados.sort((a, b) => a.nome.localeCompare(b.nome));
  }
  const naoRodados = testes.length - resultados.length;
  const totalMs = Date.now() - inicio;
  const contar = (c) => resultados.filter((r) => r.categoria === c);
  const verdes = contar('verde'), falhas = contar('falha'), timeouts = contar('timeout');
  const erros = contar('erro'), conhecidos = contar('vermelho-conhecido');
  const bloqueados = contar('bloqueado-dado'), pulados = contar('pulado-dado');
  const vazios = contar('vazio');
  console.log('');
  if (naoRodados > 0) {
    console.log(`  --fail-fast: ${naoRodados} teste(s) NÃO rodado(s) após a primeira reprovação.`);
  }
  if (opcoes.paralelo > 1) {
    console.log(`  NÃO-CANÔNICO (paralelo=${opcoes.paralelo}): sumário não comparável ao sequencial oficial.`);
  }
  console.log(
    `Sumário JS: ${resultados.length} teste(s) em ${formatarDuracao(totalMs)} — ` +
      `${verdes.length} verde(s), ${falhas.length} falha(s), ${timeouts.length} timeout(s), ` +
      `${erros.length} erro(s), ${conhecidos.length} vermelho(s) conhecido(s), ` +
      `${bloqueados.length} bloqueado(s)-dado, ${pulados.length} pulado(s)-dado, ` +
      `${vazios.length} vazio(s).`,
  );
  for (const r of conhecidos) console.log(`  vermelho conhecido: ${r.nome} — ${VERMELHOS_CONHECIDOS.get(r.nome).motivo}`);
  for (const r of bloqueados) console.log(`  bloqueado-dado: ${r.nome} — ${BLOQUEADOS_DADO.get(r.nome).motivo}`);
  for (const r of pulados) console.log(`  pulado-dado: ${r.nome} — skip declarado, não é verde provado.`);
  for (const [nome, d] of [...VERMELHOS_CONHECIDOS, ...BLOQUEADOS_DADO]) {
    const r = resultados.find((item) => item.nome === nome);
    if (r && r.categoria === 'verde') {
      console.log(`  ATENÇÃO: ${nome} passou de verdade; declaração possivelmente obsoleta — conferir e remover (revisar_em ${d.revisar_em}).`);
    }
  }
  const maisLentos = [...resultados].sort((a, b) => b.ms - a.ms).slice(0, 5);
  console.log(`  mais lentos: ${maisLentos.map((r) => `${r.nome} (${formatarDuracao(r.ms)})`).join('; ')}`);
  const ok = falhas.length === 0 && timeouts.length === 0 && erros.length === 0
    && vazios.length === 0;
  if (ok && (conhecidos.length || bloqueados.length || pulados.length)) {
    console.log('  exit 0: só vermelho conhecido/bloqueado-dado/pulado-dado declarado(s) acima.');
  }
  if (opcoes.json) {
    const relatorio = montarRelatorio({ resultados, totalMs, selecao: descricaoSelecao(opcoes), paralelo: opcoes.paralelo });
    await writeFile(resolve(raizLab, opcoes.json), JSON.stringify(relatorio, null, 2) + '\n');
    console.log(`  relatório de tempos: ${opcoes.json} (boas/run-tests-v1)`);
  }
  return { ok, codigoSaida: ok ? 0 : 1, resultados, totalMs };
}

async function rodarEtapaPython(opcoes) {
  console.log('');
  console.log('Etapa Python: python -P -m unittest discover -s tests -p "test_*.py" (cwd = raiz do repo)');
  const args = [...ARGS_ETAPA_PYTHON];
  // python3 na VM/Linux; python no PC/Windows. Só cai para o segundo se o
  // primeiro nem existir (ENOENT), nunca para esconder falha de teste.
  let resultado = await executar('python3', args, { cwd: raizRepo, timeoutS: opcoes.timeoutPythonS });
  if (resultado.erroSpawn?.code === 'ENOENT') {
    resultado = await executar('python', args, { cwd: raizRepo, timeoutS: opcoes.timeoutPythonS });
  }
  // Exit 0 mudo/Ran 0/todos pulados não aprova (vereditoEtapaPython,
  // mesma régua do "vazio" JS): a etapa só é verde com o sumário real
  // do unittest provando que teste rodou.
  const veredito = vereditoEtapaPython(resultado);
  const ok = veredito.ok;
  console.log(
    `[${ok ? 'ok      ' : resultado.timeout ? 'TIMEOUT ' : 'FALHA   '}] testes Python — ${formatarDuracao(resultado.ms)}` +
      (ok
        ? ` (${veredito.rodados} teste(s)${veredito.pulados ? `, ${veredito.pulados} pulado(s) declarado(s)` : ''})`
        : ` (${veredito.motivo})`),
  );
  if (resultado.saida.trim()) console.log(raboDaSaida(resultado.saida, ok ? 5 : 40));
  return { nome: 'Python (unittest)', ok, ms: resultado.ms };
}

async function rodarEtapaCheck(opcoes) {
  console.log('');
  console.log('Etapa build: npm run check (validate + vite build, cwd = raiz do lab)');
  const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm';
  const resultado = await executar(npm, ['run', 'check'], { cwd: raizLab, timeoutS: opcoes.timeoutCheckS });
  const ok = !resultado.timeout && !resultado.erroSpawn && resultado.codigo === 0;
  console.log(
    `[${ok ? 'ok      ' : resultado.timeout ? 'TIMEOUT ' : 'FALHA   '}] npm run check — ${formatarDuracao(resultado.ms)}` +
      (ok ? '' : ` (exit ${resultado.codigo ?? '—'}${resultado.erroSpawn ? `, ${resultado.erroSpawn.message}` : ''})`),
  );
  if (!ok && resultado.saida.trim()) console.log(raboDaSaida(resultado.saida, 40));
  return { nome: 'validate + build (npm run check)', ok, ms: resultado.ms };
}

async function main() {
  const opcoes = analisarArgsAgregador(process.argv.slice(2), process.env);
  if (opcoes.ajuda) { console.log(AJUDA); return 0; }
  if (opcoes.listar) {
    const testes = await descobrirTestes(opcoes);
    for (const nome of testes) {
      const marcas = [
        PESADOS.has(nome) ? 'pesado' : null,
        VERMELHOS_CONHECIDOS.has(nome) ? 'vermelho conhecido' : null,
        BLOQUEADOS_DADO.has(nome) ? 'bloqueado-dado' : null,
      ].filter(Boolean);
      console.log(nome + (marcas.length ? `  (${marcas.join('; ')})` : ''));
    }
    console.log(`${testes.length} teste(s) test-*.mjs (${descricaoSelecao(opcoes)})`);
    return testes.length > 0 ? 0 : 2;
  }
  if (!opcoes.checkAll) {
    const { codigoSaida } = await rodarTestesJs(opcoes);
    return codigoSaida;
  }
  // C5: validate/build primeiro (sinal barato), JS rápidos, JS pesados,
  // Python por último. Sem --fail-fast roda tudo e o sumário é fiel;
  // com --fail-fast para na primeira etapa reprovada e nomeia as não
  // rodadas (nunca finge que rodaram).
  const inicio = Date.now();
  const etapas = [];
  const rodarEtapaJs = async (nomeEtapa, ajustes) => {
    console.log('');
    const js = await rodarTestesJs({ ...opcoes, ...ajustes }, nomeEtapa);
    return { nome: nomeEtapa, ok: js.ok, ms: js.totalMs ?? 0 };
  };
  const executores = {
    check: () => rodarEtapaCheck(opcoes),
    js: () => rodarEtapaJs('testes JS (agregador)', {}),
    'js-rapidos': () => rodarEtapaJs('testes JS rápidos', { rapidos: true }),
    'js-pesados': () => rodarEtapaJs('testes JS pesados', { pesados: true }),
    python: () => rodarEtapaPython(opcoes),
  };
  const nomesEtapas = {
    check: 'validate + build (npm run check)',
    js: 'testes JS (agregador)',
    'js-rapidos': 'testes JS rápidos',
    'js-pesados': 'testes JS pesados',
    python: 'Python (unittest)',
  };
  let parou = false;
  for (const etapaId of planoEtapasCheckAll(opcoes)) {
    if (parou) {
      etapas.push({ nome: nomesEtapas[etapaId], ok: false, ms: 0, naoRodada: true });
      continue;
    }
    const etapa = await executores[etapaId]();
    etapas.push(etapa);
    if (opcoes.failFast && !etapa.ok) parou = true;
  }
  console.log('');
  console.log(`Sumário check:all em ${formatarDuracao(Date.now() - inicio)}:`);
  for (const etapa of etapas) {
    console.log(
      etapa.naoRodada
        ? `  [NÃO RODADA — --fail-fast] ${etapa.nome}`
        : `  [${etapa.ok ? 'ok   ' : 'FALHA'}] ${etapa.nome} — ${formatarDuracao(etapa.ms)}`,
    );
  }
  if (opcoes.paralelo > 1) {
    console.log(`  NÃO-CANÔNICO (paralelo=${opcoes.paralelo}): etapas JS sob paralelismo.`);
  }
  // C8: "all" não prova boot vivo — declarar sempre, para o verde daqui
  // nunca ser lido como canônico provado.
  console.log('  NÃO COBRE: smoke vivo/canônico (boot real) nem smokes/provas vivos do manifesto.');
  console.log('  Fecha o canônico: npm run smoke:canonico (exit 2 sem pacote de runtime é infra/D1, não reprovação de assert).');
  return etapas.every((etapa) => etapa.ok) ? 0 : 1;
}

// Só roda como CLI; importar (teste de órfãos C4) não dispara o lote.
if (resolve(process.argv[1] ?? '') === fileURLToPath(import.meta.url)) {
  main()
    .then((codigo) => { process.exitCode = codigo; })
    .catch((erro) => {
      console.error(`run-tests: ${erro.message}`);
      process.exitCode = 2;
    });
}
