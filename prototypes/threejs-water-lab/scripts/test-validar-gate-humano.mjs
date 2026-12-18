// Testes do validador da ficha do gate humano (onda 3, tarefa 18).
// Ficha sintética válida passa; cada violação nomeada reprova. Também
// confere que os templates versionados têm os mesmos 21 pontos do
// validador e que o template em branco reprova (fail-closed).
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  ARQUIVOS_GATE_HUMANO, PONTOS, PRECONDICOES, URL_CANONICA_HUMANA, validarFicha,
} from './validar-gate-humano.mjs';

const aqui = dirname(fileURLToPath(import.meta.url));
const raizRepo = resolve(aqui, '..', '..', '..');
let n = 0;
const ok = (nome, fn) => { fn(); n++; console.log('ok', nome); };
const hash = 'a'.repeat(64);
const REFS = {
  [ARQUIVOS_GATE_HUMANO[0]]: { approved: false, setores: [{ approved: false }] },
  [ARQUIVOS_GATE_HUMANO[1]]: { approved: false },
};

function fichaValida() {
  return {
    schema: 'boas/gate-humano-ficha-v1',
    dataHora: '2026-12-20T10:00:00-03:00',
    participantes: ['Ordax', 'agente'],
    hardware: { gpu: 'GPU sintética', navegador: 'Chromium sintético' },
    identidade: {
      commit: 'abc1234', branch: 'vm/onda-3', url: URL_CANONICA_HUMANA,
      hashPacoteRuas: hash, hashCoastJson: hash, hashRegistroV0: hash,
      configEfetiva: { buildCanonico: 'v0', approved: false, fonteRuas: 'rede', fallback: false },
      arquivosReferenciados: Object.keys(REFS),
    },
    precondicoes: Object.fromEntries(
      PRECONDICOES.map((nome) => [nome, { ok: true, evidencia: 'saída arquivada' }]),
    ),
    pontos: PONTOS.map((p) => ({
      id: p.id,
      veredito: p.obrigatorio ? 'PASSA' : null,
      captura: p.obrigatorio ? `gate-2026-12-20-${p.id}-sintetico.png` : null,
      video: p.video ? `gate-2026-12-20-${p.id}-sintetico.mp4` : null,
      justificativa: null,
    })),
    achados: [{ id: 'A-01', severidade: 'S2', ponto: 'C-07', descricao: 'reflexo forte', estado: 'aberto' }],
    decisao: { valor: 'APROVAR', ajustes: [], assinatura: { nome: 'Ordax', data: '2026-12-20' } },
  };
}
const variante = (mutar, refs = REFS) => {
  const ficha = fichaValida();
  mutar(ficha);
  return validarFicha(ficha, refs);
};
const tem = (violacoes, trecho) => violacoes.some((v) => v.includes(trecho));

ok('ficha válida APROVAR passa', () => {
  assert.deepEqual(validarFicha(fichaValida(), REFS), []);
});
ok('ponto obrigatório sem captura reprova', () => {
  const v = variante((f) => { f.pontos[0].captura = null; });
  assert.ok(tem(v, 'R-01: captura PNG obrigatória'), v.join('; '));
});
ok('ponto com vídeo obrigatório sem vídeo reprova', () => {
  const v = variante((f) => { f.pontos.find((p) => p.id === 'C-06').video = null; });
  assert.ok(tem(v, 'C-06: vídeo'), v.join('; '));
});
ok('APROVAR com S1 aberto reprova', () => {
  const v = variante((f) => f.achados.push(
    { id: 'A-02', severidade: 'S1', ponto: 'R-04', descricao: 'invasão bloqueia', estado: 'aberto' },
  ));
  assert.ok(tem(v, 'APROVAR com S0/S1 aberto: A-02'), v.join('; '));
});
ok('APROVAR_COM_AJUSTES com S1 sem correção datada reprova; com, passa', () => {
  const sem = variante((f) => {
    f.decisao = { valor: 'APROVAR_COM_AJUSTES', ajustes: ['corrigir Tira-Chapéu'], assinatura: { nome: 'Ordax', data: '2026-12-20' } };
    f.achados.push({ id: 'A-02', severidade: 'S1', ponto: 'R-04', descricao: 'invasão', estado: 'aberto' });
  });
  assert.ok(tem(sem, 'exige correcaoDecidida, prazo e dono'), sem.join('; '));
  const com = variante((f) => {
    f.decisao = { valor: 'APROVAR_COM_AJUSTES', ajustes: ['corrigir Tira-Chapéu e re-gate R-04'], assinatura: { nome: 'Ordax', data: '2026-12-20' } };
    f.achados.push({
      id: 'A-02', severidade: 'S1', ponto: 'R-04', descricao: 'invasão', estado: 'aberto',
      correcaoDecidida: 'recortar footprint', prazo: '2026-12-27', dono: 'frente ruas',
    });
  });
  assert.deepEqual(com, []);
});
ok('pré-condição falsa sem ABORTADA reprova; ABORTADA com causa passa', () => {
  const v = variante((f) => { f.precondicoes.smokeCanonicoVerde = { ok: false, evidencia: 'exit 1' }; });
  assert.ok(tem(v, 'exige decisão ABORTADA'), v.join('; '));
  const abortada = variante((f) => {
    f.precondicoes.smokeCanonicoVerde = { ok: false, evidencia: 'exit 1' };
    f.decisao = { valor: 'ABORTADA', causa: 'smoke canônico vermelho', ajustes: [] };
  });
  assert.deepEqual(abortada, []);
});
ok('approved=true em arquivo referenciado reprova', () => {
  const refs = { ...REFS, [ARQUIVOS_GATE_HUMANO[1]]: { setores: [{ approved: true }] } };
  const v = variante(() => {}, refs);
  assert.ok(tem(v, `${ARQUIVOS_GATE_HUMANO[1]} contém approved=true`), v.join('; '));
});
ok('referenciado fora do gate não substitui manifesto/coast obrigatórios', () => {
  // Sonda 18/12: só package.json limpo, caminho absoluto, ../ ou só
  // um dos dois arquivos do gate aprovavam a ficha APROVAR sem
  // conferir o approved=false das candidatas.
  for (const refs of [
    ['package.json'],
    ['/tmp/fora.json'],
    ['../fora.json'],
    [ARQUIVOS_GATE_HUMANO[0]],
    [...ARQUIVOS_GATE_HUMANO, ARQUIVOS_GATE_HUMANO[0]],
  ]) {
    const mapa = Object.fromEntries(refs.map((r) => [r, { approved: false }]));
    const v = variante((f) => { f.identidade.arquivosReferenciados = refs; }, mapa);
    assert.ok(v.length > 0, `${refs} não pode aprovar`);
    assert.ok(
      tem(v, 'arquivo obrigatório do gate') || tem(v, 'fora do repo')
        || tem(v, 'não conferido') || tem(v, 'duplicado'),
      v.join('; '),
    );
  }
  // 'constructor' herdado do protótipo não conta como conferido.
  const semConferir = variante(
    (f) => { f.identidade.arquivosReferenciados = [...ARQUIVOS_GATE_HUMANO, 'constructor']; },
    REFS,
  );
  assert.ok(tem(semConferir, 'não conferido: constructor'), semConferir.join('; '));
  // Extra dentro do repo conferido segue válido como evidência.
  const comExtra = [...ARQUIVOS_GATE_HUMANO, 'docs/BUILD_CANONICO.md.json'];
  const mapa = Object.fromEntries(comExtra.map((r) => [r, { approved: false }]));
  assert.deepEqual(
    variante((f) => { f.identidade.arquivosReferenciados = comExtra; }, mapa), []);
});
ok('fallback de corredor / fonte errada reprova', () => {
  const v = variante((f) => {
    f.identidade.configEfetiva.fonteRuas = 'corredor';
    f.identidade.configEfetiva.fallback = true;
  });
  assert.ok(tem(v, 'fonteRuas deve ser "rede"') && tem(v, 'fallback deve ser false'), v.join('; '));
});
ok('decisão sem assinatura reprova', () => {
  const v = variante((f) => { f.decisao.assinatura = { nome: null, data: null }; });
  assert.ok(tem(v, 'sem assinatura'), v.join('; '));
});
ok('hash ausente e URL divergente reprovam', () => {
  const v = variante((f) => { f.identidade.hashCoastJson = null; f.identidade.url += '&autostart=1'; });
  assert.ok(tem(v, 'hashCoastJson') && tem(v, 'URL canônica'), v.join('; '));
});
ok('templates têm os 21 pontos do validador e o em branco reprova', () => {
  const template = JSON.parse(readFileSync(
    resolve(raizRepo, 'docs/reports/human-gate/template-ficha.json'), 'utf8',
  ));
  assert.deepEqual(template.pontos.map((p) => p.id), PONTOS.map((p) => p.id));
  assert.deepEqual(template.identidade.arquivosReferenciados, [...ARQUIVOS_GATE_HUMANO]);
  assert.equal(template.pontos.filter((p) => p.videoObrigatorio).length, 9);
  const md = readFileSync(resolve(raizRepo, 'docs/reports/human-gate/TEMPLATE-ficha.md'), 'utf8');
  for (const p of PONTOS) assert.ok(md.includes(`| ${p.id} |`), `TEMPLATE-ficha.md sem ${p.id}`);
  const refs = Object.fromEntries(
    template.identidade.arquivosReferenciados.map((caminho) => [caminho, { approved: false }]),
  );
  assert.ok(validarFicha(template, refs).length > 0, 'template em branco não pode passar');
});

ok('CLI: chave duplicada na ficha/referenciado não lava decisão nem approved', () => {
  const dir = mkdtempSync(join(tmpdir(), 'boas-gate-humano-'));
  const cli = resolve(aqui, 'validar-gate-humano.mjs');
  const rodar = () => spawnSync(
    process.execPath, [cli, join(dir, 'ficha.json'), '--repo', dir], { encoding: 'utf8' },
  );
  for (const caminho of ARQUIVOS_GATE_HUMANO) {
    mkdirSync(dirname(join(dir, caminho)), { recursive: true });
    writeFileSync(join(dir, caminho), '{"approved":false}');
  }
  writeFileSync(join(dir, 'ficha.json'), JSON.stringify(fichaValida()));
  assert.equal(rodar().status, 0, 'ficha válida exata segue rc 0');
  // "REPROVAR" antes de "APROVAR": a última vencia no JSON.parse cru.
  writeFileSync(join(dir, 'ficha.json'), JSON.stringify(fichaValida())
    .replace('"decisao":{"valor":"APROVAR"', '"decisao":{"valor":"REPROVAR","valor":"APROVAR"'));
  const dupFicha = rodar();
  assert.equal(dupFicha.status, 2, dupFicha.stderr);
  assert.match(dupFicha.stderr, /chave JSON duplicada: "valor"/);
  // "approved":true antes de false no referenciado idem: ilegível, rc 1.
  writeFileSync(join(dir, 'ficha.json'), JSON.stringify(fichaValida()));
  writeFileSync(join(dir, ARQUIVOS_GATE_HUMANO[0]), '{"approved":true,"approved":false}');
  const dupRef = rodar();
  assert.equal(dupRef.status, 1, dupRef.stderr);
  assert.match(dupRef.stderr, /manifest\.json/);
});

console.log(`test-validar-gate-humano: ${n} testes ok`);
