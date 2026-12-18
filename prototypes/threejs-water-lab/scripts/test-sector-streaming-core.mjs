// Unidade do núcleo de streaming por setor (onda 2 nº 9): desejado/
// histerese/permanência, prioridade, concorrência, anti-corrida,
// retry/backoff, ensureReadyAt e stats — relógio e carga falsos.
// Roda: node scripts/test-sector-streaming-core.mjs
import assert from 'node:assert';
import { criarControladorSetores, distanciaBoundsXZ, normalizarBoundsXZ, setoresStreamingValidos, STREAMING_PADRAO } from '../src/runtime/sectorStreamingCore.mjs';

let n = 0;
const ok = (cond, msg) => { assert.ok(cond, msg); console.log('ok', ++n, msg); };
const tick = () => new Promise(r => setImmediate(r));
const setor = (id, x0, bytes = 100) => ({ id, bounds_xz: [x0, 0, x0 + 256, 256], bytes });

// Padrão compartilhado com a cidade oficial.
ok(STREAMING_PADRAO.raioCargaM === 160 && STREAMING_PADRAO.raioDescargaM === 230 &&
   STREAMING_PADRAO.concorrencia === 2, 'raios/concorrência iguais aos da cidade (160/230/2)');

// --- desejado, histerese e permanência mínima
{
  let agora = 0;
  const descarregados = [];
  const c = criarControladorSetores({
    setores: [setor('a', 0), setor('b', 512)],
    carregar: async (s) => ({ id: s.id }),
    descarregar: (s) => descarregados.push(s.id),
    agora: () => agora, permanenciaMinimaMs: 5000,
  });
  await c.ensureReadyAt([10, 0, 10], { incluirRaioCarga: true });
  ok(c.stats().residentes.join() === 'a', 'boot carrega só o setor do raio do spawn');
  ok(c.prontoEm([10, 0, 10]).pronto, 'prontoEm declara pronto sob os pés');
  ok(!c.prontoEm([2000, 0, 10]).pronto &&
     c.prontoEm([2000, 0, 10]).motivo === 'sem-setor-no-ponto',
     'fora de qualquer setor: pronto=false declarado, sem fingir chão');
  // Dentro da histerese (200 m dos bounds): continua residente.
  agora += 6000; c.update([456, 0, 10]); await tick();
  ok(c.stats().residentes.includes('a'), 'histerese: a 200 m não descarrega');
  // Longe, mas permanência recém-cumprida desde a carga... já passaram 6 s.
  c.update([600, 0, 10]); await tick();
  ok(!c.stats().residentes.includes('a') && descarregados.includes('a'),
     'além do raio de descarga + permanência: descarrega');
  ok(c.stats().residentes.includes('b'), 'setor novo do destino residente');
  c.dispose();
}
{
  // Permanência mínima segura o setor mesmo longe, até cumprir.
  let agora = 0;
  const c = criarControladorSetores({
    setores: [setor('a', 0), setor('b', 512)],
    carregar: async (s) => ({ id: s.id }), descarregar: () => {},
    agora: () => agora, permanenciaMinimaMs: 5000,
  });
  await c.ensureReadyAt([10, 0, 10]);
  agora += 1000; c.update([600, 0, 10]); await tick();
  ok(c.stats().residentes.includes('a'), 'permanência mínima: não descarrega com 1 s');
  agora += 5000; c.update([600, 0, 10]); await tick();
  ok(!c.stats().residentes.includes('a'), 'permanência cumprida: descarrega');
  c.dispose();
}

// --- prioridade (contém o ponto primeiro) e concorrência
{
  const ordem = [];
  let ativos = 0, maxAtivos = 0;
  const c = criarControladorSetores({
    setores: [setor('longe', 256), setor('perto', -256), setor('casa', 0), setor('outro', 512)],
    carregar: async (s) => {
      ordem.push(s.id); ativos++; maxAtivos = Math.max(maxAtivos, ativos);
      await tick(); ativos--; return { id: s.id };
    },
    descarregar: () => {}, concorrencia: 2, raioCargaM: 600, raioDescargaM: 700,
  });
  c.update([10, 0, 10]);
  await tick(); await tick(); await tick();
  ok(ordem[0] === 'casa', 'prioridade: setor que contém o ponto carrega primeiro');
  ok(maxAtivos <= 2, 'concorrência respeitada (máx ' + maxAtivos + ')');
  ok(c.stats().cargas === 4 && c.stats().bytesBaixadosTotal === 400,
     'stats: cargas e bytes baixados contabilizados');
  c.dispose();
}

// --- anti-corrida: carga que termina fora do desejado é descartada
{
  const descartados = [];
  let liberar;
  const c = criarControladorSetores({
    setores: [setor('a', 0), setor('b', 1024)],
    carregar: (s) => s.id === 'a'
      ? new Promise(r => { liberar = () => r({ id: 'a' }); })
      : Promise.resolve({ id: s.id }),
    descarregar: (s) => descartados.push(s.id),
    permanenciaMinimaMs: 0,
  });
  c.update([10, 0, 10]);
  c.update([1100, 0, 10]); // saiu antes de 'a' terminar
  liberar();
  await tick(); await tick();
  ok(!c.stats().residentes.includes('a') && descartados.includes('a'),
     'anti-corrida: recurso tardio fora do desejado é descartado, não entra');
  c.dispose();
}

// --- erro + retry com backoff; ensureReadyAt força e rejeita nomeado
{
  let agora = 0, tentativas = 0;
  const c = criarControladorSetores({
    setores: [setor('a', 0)],
    carregar: async () => { tentativas++; if (tentativas < 3) throw new Error('sha256 divergente em sector_a.bin'); return {}; },
    descarregar: () => {}, agora: () => agora, retryBackoffMs: [2000, 5000, 15000],
  });
  c.update([10, 0, 10]); await tick();
  ok(c.stats().erros.length === 1 && c.stats().erros[0].tentativas === 1,
     'falha registrada com tentativas (setor não entra)');
  c.update([10, 0, 10]); await tick();
  ok(tentativas === 1, 'backoff: update imediato não retenta');
  agora += 2000; c.update([10, 0, 10]); await tick();
  ok(tentativas === 2, 'backoff vencido: retenta');
  await c.ensureReadyAt([10, 0, 10]); // força mesmo em backoff
  ok(c.stats().residentes.includes('a') && c.stats().erros.length === 0,
     'ensureReadyAt força tentativa e limpa o erro ao residentar');
  c.dispose();
}
{
  const c = criarControladorSetores({
    setores: [setor('a', 0)],
    carregar: async () => { throw new Error('HTTP 404 em sector_a.bin'); },
    descarregar: () => {},
  });
  await assert.rejects(c.ensureReadyAt([10, 0, 10]), /sector_a\.bin/);
  ok(true, 'ensureReadyAt rejeita com o erro nomeado do setor do spawn');
  await assert.rejects(c.ensureReadyAt([5000, 0, 10]), /sem setor/);
  ok(true, 'ensureReadyAt fora da rede rejeita declarado');
  c.dispose();
}

// Valor lançado ilegível no carregar/hook: registrarErro/coletarErroHook
// lançavam no String(...) dentro do catch — erro não registrado (sem
// backoff), espera só saía no timeout e rejeição não tratada vazava.
{
  const ilegiveis = [Object.create(null),
    Object.defineProperty({}, 'message', {get() { throw new Error('getter'); }})];
  for (const lancado of ilegiveis) {
    const c = criarControladorSetores({
      setores: [setor('a', 0)],
      carregar: async () => { throw lancado; },
      descarregar: () => {},
    });
    await assert.rejects(c.ensureReadyAt([10, 0, 10], { timeoutMs: 1000 }),
      /erro sem mensagem/);
    ok(c.stats().erros.length === 1 && c.stats().erros[0].tentativas === 1 &&
       /erro sem mensagem/.test(c.stats().erros[0].erro),
       'throw ilegível registra erro genérico com backoff: ' +
       JSON.stringify(c.stats().erros));
    c.dispose();
  }
  const c = criarControladorSetores({
    setores: [setor('a', 0)],
    carregar: async () => ({}), descarregar: () => {},
  });
  await c.ensureReadyAt([10, 0, 10]);
  c.registrarHooks({ onDescarregado: () => { throw ilegiveis[0]; } });
  c.dispose(); // não lança: hook ilegível é coletado, recurso descartado
  ok(c.stats().errosHooks.length === 1 &&
     /erro sem mensagem/.test(c.stats().errosHooks[0].erro),
     'hook com throw ilegível coletado sem derrubar dispose');
}

// --- hooks com replay e ordem de descarga; trajeto longo sem vazamento
{
  const eventos = [];
  const setores = Array.from({ length: 10 }, (_, i) => setor('s' + i, i * 256));
  let cargas = 0, descargas = 0;
  const c = criarControladorSetores({
    setores,
    carregar: async (s) => { cargas++; return { id: s.id }; },
    descarregar: () => { descargas++; },
    permanenciaMinimaMs: 0,
  });
  await c.ensureReadyAt([10, 0, 10], { incluirRaioCarga: true });
  c.registrarHooks({ onCarregado: (s) => eventos.push('entra:' + s.id) });
  ok(eventos.length >= 1, 'registrarHooks faz replay dos residentes');
  for (let i = 0; i < 10; i++) { c.update([i * 256 + 10, 0, 10]); await tick(); await tick(); }
  const st = c.stats();
  ok(st.residentes.every(id => Math.abs(Number(id.slice(1)) - 9) <= 1),
     'trajeto longo: nenhum residente fora do raio ao fim (' + st.residentes.join(',') + ')');
  ok(descargas === cargas - st.residentes.length,
     'sem vazamento: descargas = cargas - residentes (' + descargas + '=' + cargas + '-' + st.residentes.length + ')');
  ok(st.bytesResidentes <= 3 * 100, 'bytes residentes dentro do teto do raio');
  c.dispose();
  ok(c.stats().residentes.length === 0, 'dispose descarrega tudo');
}

// --- C9: ensureReadyAt respeita concorrência; C3: timeout nomeado
{
  let ativos = 0, maxAtivos = 0;
  const setores = Array.from({ length: 6 }, (_, i) => setor('c' + i, i * 100));
  const c = criarControladorSetores({
    setores, concorrencia: 2, raioCargaM: 1000, raioDescargaM: 1100,
    carregar: async (s) => { ativos++; maxAtivos = Math.max(maxAtivos, ativos);
      await tick(); await tick(); ativos--; return { id: s.id }; },
    descarregar: () => {},
  });
  await c.ensureReadyAt([10, 0, 10], { incluirRaioCarga: true });
  ok(maxAtivos <= 2, 'C9: força respeita concorrência=2 (max=' + maxAtivos + ')');
  ok(c.stats().residentes.length === 6, 'C9: raio inteiro residente ao fim');
  c.dispose();
}
{
  const c = criarControladorSetores({
    setores: [setor('a', 0)],
    carregar: () => new Promise(() => {}), descarregar: () => {},
  });
  await assert.rejects(c.ensureReadyAt([10, 0, 10], { timeoutMs: 20 }),
    /ensureReadyAt: timeout:20ms faltando=a/);
  ok(true, 'C3: ensureReadyAt pendurado rejeita com timeout nomeado');
  c.dispose();
}
{
  // C9: ensureReadyAt não sequestra o interesse da câmera.
  const c = criarControladorSetores({
    setores: [setor('a', 0), setor('b', 512)],
    carregar: async (s) => ({ id: s.id }), descarregar: () => {},
    permanenciaMinimaMs: 0,
  });
  c.update([10, 0, 10]); await tick(); await tick();
  await c.ensureReadyAt([522, 0, 10]); // destino do restore, sem update
  ok(c.stats().residentes.includes('b'), 'C9: setor do destino residente');
  ok(c.prontoEm().pronto, 'C9: interesse segue na câmera (prontoEm sem arg)');
  c.dispose();
}

// --- onda 8: opcao/bounds invalidos reprovam nomeados (nao streaming morto)
{
  const base = { setores: [setor('a', 0)], carregar: async () => ({}), descarregar: () => {} };
  assert.throws(() => criarControladorSetores({ ...base, concorrencia: 0 }), /concorrencia inválida/);
  assert.throws(() => criarControladorSetores({ ...base, raioDescargaM: 100 }), /raios inválidos/);
  assert.throws(() => criarControladorSetores({ ...base, retryBackoffMs: [] }), /retryBackoffMs inválido/);
  assert.throws(() => criarControladorSetores({ ...base,
    setores: [{ id: 'inv', bounds_xz: [256, 0, 0, 256] }] }), /sem id\/bounds/);
  assert.throws(() => criarControladorSetores({ ...base,
    setores: [{ id: 'neg', bounds_xz: [0, 0, 256, 256], bytes: -1 }] }), /bytes inválidos/);
  const c = criarControladorSetores(base);
  c.dispose();
  assert.throws(() => c.registrarHooks({ onCarregado: () => {} }), /descartado/);
  ok(true, 'onda8: concorrencia/raios/backoff/bounds/bytes invalidos e hook pos-dispose reprovam');
}

{
  // Restore: update do interesse longe nao cancela carga forcada.
  let liberar;
  const c = criarControladorSetores({
    setores: [setor('a', 0)],
    carregar: () => new Promise(r => { liberar = () => r({ id: 'a' }); }),
    descarregar: () => {},
  });
  const espera = c.ensureReadyAt([10, 0, 10], { timeoutMs: 5000 });
  c.update([5000, 0, 5000]); // camera ainda na posicao antiga
  liberar();
  await espera;
  ok(c.stats().residentes.includes('a'),
    'update longe nao cancela ensureReadyAt forcado (restore)');
  c.dispose();
}

// --- críticos novos: replay parcial com rollback, timeout/recurso vazios
{
  const c = criarControladorSetores({
    setores: [setor('a', 0), setor('b', 0)], concorrencia: 2,
    carregar: async (s) => ({ id: s.id }), descarregar: () => {},
  });
  await c.ensureReadyAt([10, 0, 10]);
  const eventos = [];
  assert.throws(() => c.registrarHooks({
    onCarregado: (s) => { eventos.push('entra:' + s.id);
      if (s.id === 'b') throw new Error('replay b'); },
    onDescarregado: (s) => eventos.push('sai:' + s.id),
  }), /replay b/);
  ok(eventos.join() === 'entra:a,entra:b,sai:b,sai:a',
     'replay parcial faz rollback onDescarregado (sem órfão): ' + eventos);
  await assert.rejects(() => c.ensureReadyAt([10, 0, 10], { timeoutMs: NaN }),
    /timeoutMs inválido/);
  // Overflow do setTimeout (>= 2^31 vira ~1 ms): inválido nomeado.
  await assert.rejects(() => c.ensureReadyAt([10, 0, 10], { timeoutMs: 2 ** 31 }),
    /timeoutMs inválido/);
  assert.throws(() => c.registrarHooks(null), /hooks inválidos/);
  ok(distanciaBoundsXZ({ x: 0, z: 0 }, [0, 0, NaN, 1]) === Infinity &&
     distanciaBoundsXZ({ x: 0, z: 0 }, [10, 0, 0, 1]) === Infinity,
     'bounds malformados: distância infinita, nunca NaN');
  // Bounds esparso gigante não materializa no gate (spread levava
  // 18,6 s com 50M) e revogado/hostil vale Infinity/null declarado,
  // sem lançar; são segue exato nos dois formatos.
  const gigante = new Array(50_000_000);
  gigante[0] = 0; gigante[1] = 0; gigante[2] = 10; gigante[3] = 10;
  const revogavel = Proxy.revocable([0, 0, 10, 10], {}); revogavel.revoke();
  const hostil = [0, 0, 10, 10];
  Object.defineProperty(hostil, '1', { get() { throw new Error('boom'); } });
  ok(normalizarBoundsXZ({ bounds_xz: gigante }) === null &&
     !setoresStreamingValidos([{ id: 'a', bounds_xz: gigante }]) &&
     distanciaBoundsXZ({ x: 5, z: 5 }, revogavel.proxy) === Infinity &&
     distanciaBoundsXZ({ x: 5, z: 5 }, hostil) === Infinity &&
     normalizarBoundsXZ({ bounds_xz: [0, 0, 10, 10] }).join() === '0,0,10,10' &&
     normalizarBoundsXZ({ bounds: [[0, 5, 0], [10, 9, 10]] }).join() === '0,0,10,10' &&
     distanciaBoundsXZ({ x: 15, z: 5 }, [0, 0, 10, 10]) === 5,
     'bounds gigante/revogado/hostil: ilegível declarado, são exato');
  c.dispose();
  const vazio = criarControladorSetores({
    setores: [setor('a', 0)], carregar: async () => null, descarregar: () => {},
  });
  await assert.rejects(() => vazio.ensureReadyAt([10, 0, 10]),
    /recurso vazio/);
  ok(!vazio.stats().residentes.length, 'recurso vazio não vira residente');
  vazio.dispose();
}

// --- críticos novos: bounds/bytes/opções finitos absurdos
{
  const base = { setores: [setor('a', 0)], carregar: async () => ({}), descarregar: () => {} };
  // Bounds ±1e308 continham qualquer ponto: prontoEm mentia longe.
  assert.throws(() => criarControladorSetores({ ...base,
    setores: [{ id: 'gigante', bounds_xz: [-1e308, -1e308, 1e308, 1e308] }] }),
    /sem id\/bounds/);
  assert.throws(() => criarControladorSetores({ ...base,
    setores: [{ id: 'gigante', bounds: [[-1e308, 0, 0], [1e308, 0, 256]] }] }),
    /sem id\/bounds/);
  assert.equal(distanciaBoundsXZ({ x: 0, z: 0 }, [-1e308, -1e308, 1e308, 1e308]),
    Infinity, 'bounds absurdos: distância infinita, nunca contém');
  assert.throws(() => criarControladorSetores({ ...base,
    setores: [{ id: 'pesado', bounds_xz: [0, 0, 256, 256], bytes: 1e308 }] }),
    /bytes inválidos/);
  assert.throws(() => criarControladorSetores({ ...base, raioCargaM: 1e308, raioDescargaM: 1e308 }),
    /raios inválidos/);
  assert.throws(() => criarControladorSetores({ ...base, concorrencia: 1e9 }),
    /concorrencia inválida/);
  assert.throws(() => criarControladorSetores({ ...base, permanenciaMinimaMs: 1e308 }),
    /permanenciaMinimaMs inválida/);
  assert.throws(() => criarControladorSetores({ ...base, retryBackoffMs: [1e308] }),
    /retryBackoffMs inválido/);
  // Tetos exatos seguem válidos (dado real bem abaixo).
  const c = criarControladorSetores({ ...base,
    setores: [{ id: 'teto', bounds_xz: [-50000, -50000, 50000, 50000], bytes: 1_000_000_000 }] });
  c.dispose();
  ok(true, 'bounds/bytes/opções absurdos reprovam nomeados; tetos exatos válidos');
}

// Id de setor não-texto: 1 e '1' são distintos no Map, mas colidem
// nas chaves de texto de colisão/visual dos consumidores — a
// descarga de um removia a colisão do outro residente.
{
  const base = { setores: [setor('a', 0)], carregar: async () => ({}), descarregar: () => {} };
  for (const id of [1, true, {}, '', null])
    assert.throws(() => criarControladorSetores({ ...base,
      setores: [{ id, bounds_xz: [0, 0, 256, 256] }] }), /sem id\/bounds/);
  assert.throws(() => criarControladorSetores({ ...base,
    setores: [{ id: 1, bounds_xz: [0, 0, 256, 256] },
              { id: '1', bounds_xz: [0, 0, 256, 256] }] }), /sem id\/bounds/);
  const c = criarControladorSetores({ ...base,
    setores: [{ id: '1', bounds_xz: [0, 0, 256, 256] }] });
  c.dispose();
  ok(true, 'id de setor não-texto reprova nomeado; id texto segue válido');
}

// incluirRaioCarga coagido: 'false' (string truthy) carregava o
// raio inteiro num restore que declarou só o ponto; só true liga.
{
  for (const valor of ['false', 1, []]) {
    const c = criarControladorSetores({
      setores: [{ id: 'a', bounds_xz: [0, 0, 10, 10] },
                { id: 'b', bounds_xz: [100, 0, 110, 10] }],
      carregar: async (s) => ({ id: s.id }), descarregar: () => {},
    });
    const ids = await c.ensureReadyAt([5, 0, 5], { incluirRaioCarga: valor });
    assert.deepEqual([...ids], ['a'], 'incluirRaioCarga=' + String(valor));
    assert.deepEqual(c.stats().residentes, ['a']);
    c.dispose();
  }
  const c = criarControladorSetores({
    setores: [{ id: 'a', bounds_xz: [0, 0, 10, 10] },
              { id: 'b', bounds_xz: [100, 0, 110, 10] }],
    carregar: async (s) => ({ id: s.id }), descarregar: () => {},
  });
  const ids = await c.ensureReadyAt([5, 0, 5], { incluirRaioCarga: true });
  assert.deepEqual([...ids].sort(), ['a', 'b'], 'true de verdade segue incluindo o raio');
  c.dispose();
  ok(true, "incluirRaioCarga 'false'/1/[] não liga o raio; true segue ligando");
}

// retryBackoffMs esparso: some() pulava o buraco e a espera lia
// undefined ?? 0 — 101 cargas imediatas com new Array(100), sem
// backoff nenhum. Buraco reprova nomeado; mutação posterior da
// lista do chamador não envenena a espera validada.
{
  const base = { setores: [setor('a', 0)], carregar: async () => ({}), descarregar: () => {} };
  for (const retryBackoffMs of [new Array(100), [2000, , 5000], [,]])
    assert.throws(() => criarControladorSetores({ ...base, retryBackoffMs }),
      /retryBackoffMs inválido/);
  let agora = 0, chamadas = 0;
  const backoff = [2000];
  const c = criarControladorSetores({
    setores: [{ id: 'a', bounds_xz: [0, 0, 10, 10] }],
    carregar: async () => { chamadas++; throw new Error('falha'); },
    descarregar: () => {}, agora: () => agora, retryBackoffMs: backoff,
  });
  backoff[0] = 0; backoff.length = 100; // mutação pós-construção
  c.update([5, 0, 5]); await tick(); await tick();
  assert.equal(chamadas, 1, 'backoff validado segura a retentativa imediata');
  agora += 2000; c.update([5, 0, 5]); await tick(); await tick();
  assert.equal(chamadas, 2, 'cumprido o backoff, retenta uma vez');
  c.dispose();
  ok(true, 'retryBackoffMs esparso reprova; cópia validada imune à mutação');
}

// Residente antigo exigido pelo restore: a permanência desde o
// carregadoEm já venceu, então o update do interesse antigo
// descarregava o destino enquanto os outros controladores do
// restore ainda esperavam (mesma proteção já fechada na cidade).
// ensureReadyAt renova a graça a partir do pedido; expirada longe
// descarrega, e interesse que chega devolve a regra normal.
{
  let agora = 0;
  const c = criarControladorSetores({
    setores: [setor('a', 0), setor('b', 512)],
    carregar: async (s) => ({ id: s.id }), descarregar: () => {},
    agora: () => agora, permanenciaMinimaMs: 5000,
  });
  await c.ensureReadyAt([10, 0, 10]);
  agora = 60000; // residente antigo, permanência vencida
  await c.ensureReadyAt([10, 0, 10]); // destino do restore
  c.update([600, 0, 10]); await tick(); // interesse antigo longe
  ok(c.stats().residentes.includes('a') && c.prontoEm([10, 0, 10]).pronto,
     'residente antigo do restore sobrevive ao update longe na graça');
  agora += 5001;
  c.update([600, 0, 10]); await tick();
  ok(!c.stats().residentes.includes('a'),
     'graça expirada longe descarrega (sem setor pinado para sempre)');
  // Interesse chegou: proteção sai e a saída descarrega sem graça
  // (residente antigo de novo: só a proteção seguraria).
  await c.ensureReadyAt([10, 0, 10]);
  agora += 60000;
  await c.ensureReadyAt([10, 0, 10]);
  c.update([10, 0, 10]); await tick();
  c.update([600, 0, 10]); await tick();
  ok(!c.stats().residentes.includes('a'),
     'interesse chegou e saiu: descarga normal sem esperar a graça');
  c.dispose();
}

// Identidade mutante/ilegível: id era lido 3x (validava 'b',
// conferia duplicado 'b', gravava 'a' por cima do setor 'a'), e
// getter que lança derrubava o gate em vez de cair no fallback.
{
  let leituras = 0;
  const mutante = { bounds_xz: [1000, 0, 1256, 256], bytes: 10,
    get id() { leituras++; return leituras < 3 ? 'b' : 'a'; } };
  const c = criarControladorSetores({
    setores: [setor('a', 0, 10), mutante],
    carregar: async () => ({ ok: true }), descarregar: () => {},
  });
  ok(leituras === 1 && c.prontoEm([10, 0, 10]).contendo.join() === 'a' &&
     c.prontoEm([1010, 0, 10]).contendo.join() === 'b',
     'id mutante lido 1x: setores a/b distintos, sem sobrescrever');
  await c.ensureReadyAt([10, 0, 10]);
  ok(c.stats().residentes.join() === 'a' && c.stats().bytesResidentes === 10,
     'residente/bytes pela fotografia do estado');
  c.dispose();
  let leiturasGate = 0;
  const mutanteGate = { bounds_xz: [0, 0, 10, 10],
    get id() { leiturasGate++; return leiturasGate === 1 ? 'a' : 'b'; } };
  ok(!setoresStreamingValidos([{ id: 'a', bounds_xz: [0, 0, 10, 10] }, mutanteGate]) &&
     leiturasGate === 1, 'gate: duplicado mutante reprova lendo 1x');
  const boom = () => { throw new Error('boom'); };
  ok(!setoresStreamingValidos([{ get id() { boom(); }, bounds_xz: [0, 0, 10, 10] }]) &&
     !setoresStreamingValidos([{ id: 'a', get bounds_xz() { boom(); } }]) &&
     !setoresStreamingValidos([{ id: 'a', bounds_xz: [0, 0, 10, 10], get bytes() { boom(); } }]) &&
     setoresStreamingValidos([{ id: 'a', bounds_xz: [0, 0, 10, 10], bytes: 10 }]),
     'gate: getter hostil cai no fallback (false), válido segue true');
  assert.throws(() => criarControladorSetores({
    setores: [{ get id() { boom(); }, bounds_xz: [0, 0, 10, 10] }],
    carregar: async () => ({}),
  }), /setor sem id\/bounds/);
  ok(true, 'controlador: id ilegível reprova nomeado, sem vazar o getter');
}

{
  // Getter hostil nas opções do controlador/espera/hooks: padrão do
  // campo ou reprovação nomeada, nunca o erro cru nem campo são apagado.
  const boom = () => { throw new Error('boom'); };
  assert.throws(() => criarControladorSetores({
    get setores() { boom(); }, carregar: async () => ({}),
  }), /setores deve ser array/);
  assert.throws(() => criarControladorSetores({
    setores: [setor('a', 0)], get carregar() { boom(); },
  }), /carregar é obrigatório/);
  const c = criarControladorSetores({
    setores: [setor('a', 0)], carregar: async () => ({ id: 'a' }),
    get raioCargaM() { boom(); }, concorrencia: 3,
  });
  const backoffHostil = [];
  Object.defineProperty(backoffHostil, '0', { get() { boom(); } });
  backoffHostil.length = 1;
  assert.throws(() => criarControladorSetores({
    setores: [setor('a', 0)], carregar: async () => ({}),
    retryBackoffMs: backoffHostil,
  }), /retryBackoffMs inválido/);
  ok(c.stats().raioCargaM === 160 && c.stats().concorrencia === 3,
     'opção hostil vale o padrão; campo são ao lado segue valendo');
  await c.ensureReadyAt([10, 0, 10], { get timeoutMs() { boom(); } });
  await c.ensureReadyAt([10, 0, 10], null);
  ok(c.stats().residentes.join() === 'a',
     'ensureReadyAt: timeout hostil/opções null valem o padrão');
  assert.throws(() => c.registrarHooks({ get onCarregado() { boom(); } }),
    /hooks inválidos/);
  let leiturasHook = 0;
  const desregistrar = c.registrarHooks({
    get onCarregado() { leiturasHook++; return () => {}; },
    onDescarregado: () => {},
  });
  ok(leiturasHook === 1, 'hook mutante lido 1x: fotografia registrada manda');
  desregistrar();
  c.dispose();
}

console.log(n + '/' + n + ' verdes');
