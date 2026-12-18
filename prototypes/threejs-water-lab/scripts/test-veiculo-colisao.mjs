// Envelope de colisao do carro dirigivel (prep-14, fatia A): nucleo
// puro veiculoColisaoCore (OBB x AABB/OBB com MTV, deslizamento,
// impacto, nasceu-sobreposto, subpassos anti-tunel, broadphase) +
// cenarios simulados replicando a fiacao do adaptador (passoVeiculo +
// resolverContatosEnvelope por subpasso, contador de impacto com
// histerese, batida recebida edge-trigger) + contrato de fonte do
// adaptador (Three/Rapier nao rodam em Node aqui).
// Dimensoes = fixture declarada do asset (car-v14.json), como nos
// demais testes da frente. Inset de 0,05 m/semi-extensao: contato
// lateral entre carros a <1,95 m e longitudinal a <5,025 m (a prep
// citava 2,0/5,125 m sem descontar o inset que ela mesma recomenda).
import { readFileSync } from 'node:fs';
import { criarVeiculo, entrar, passoVeiculo } from '../src/veiculoCore.js';
import { PARAMETROS_COLISAO_VEICULO, criarEnvelope, cantosEnvelope,
  colisaoObbAabb, colisaoObbObb, resolverDeslizamento,
  resolverContatosEnvelope, indexarObstaculos, contatosEnvelope,
  subpassosColisao } from '../src/veiculoColisaoCore.js';
let ok = 0, bad = 0; const check = (n, c) => { c ? ok++ : bad++; console.log(c ? 'ok' : 'FAIL', n); };
const COMP = 5.125, LARG = 2.05, ALT = 1.514, dt = 1 / 60;
const env = (x, z, heading = 0) => criarEnvelope({ x, z, heading, comprimento: COMP, largura: LARG });

// Harness minimo do adaptador (mesma ordem do update()).
function simular({ pos, heading, velocidade = 0, entrada = {}, obstaculos = [],
  carrosIA = [], passos, pararAoSair = false }) {
  const v = criarVeiculo({ x: pos[0], y: 0, z: pos[1], heading, comprimento: COMP, largura: LARG, altura: ALT });
  entrar(v); v.velocidade = velocidade;
  const indice = indexarObstaculos(obstaculos);
  const contatosEm = (p, h) => contatosEnvelope({ x: p.x, y: 0, z: p.z, heading: h,
    comprimento: COMP, largura: LARG, altura: ALT, obstaculosIndexados: indice, carrosIA });
  let collisions = 0, bloqueiosContados = new Map(), batidas = 0, overlapAntes = new Set();
  let ultimoTipo = 'livre', maiorProfundidadeDepois = 0, tipos = new Set();
  for (let i = 0; i < passos; i++) {
    const prevVel = v.velocidade;
    const n = subpassosColisao(v.velocidade, dt), dtSub = dt / n;
    const overlapAgora = new Set();
    for (let s = 0; s < n; s++) {
      const antes = contatosEm(v.pos, v.heading);
      const r = passoVeiculo(v, entrada, dtSub, () => 0);
      if (!r.ok) break;
      const res = resolverContatosEnvelope({ pos: { x: v.pos.x, z: v.pos.z },
        heading: v.heading, velocidade: v.velocidade, dt: dtSub,
        contatosAntes: antes, contatosEm: p => contatosEm(p, v.heading) });
      v.pos.x = res.pos.x; v.pos.z = res.pos.z; v.velocidade = res.velocidade;
      ultimoTipo = res.tipo; tipos.add(res.tipo);
      for (const c of Object.values(res.contatosDepois))
        maiorProfundidadeDepois = Math.max(maiorProfundidadeDepois, c.profundidade);
      for (const id of Object.keys(res.contatosIniciais))
        if (id.startsWith('carro-ia:')) overlapAgora.add(id.slice(9));
      if (res.tipo === 'impacto' && res.contatoId) {
        const onde = bloqueiosContados.get(res.contatoId);
        if (!onde || Math.hypot(v.pos.x - onde[0], v.pos.z - onde[1]) > 2) {
          collisions++; bloqueiosContados.set(res.contatoId, [v.pos.x, v.pos.z]); }
      }
    }
    if (Math.abs(prevVel) < 3) for (const id of overlapAgora)
      if (!overlapAntes.has(id)) batidas++;
    overlapAntes = overlapAgora;
    if (pararAoSair && i > 0 && Object.keys(contatosEm(v.pos, v.heading)).length === 0)
      return { v, collisions, batidas, ultimoTipo, tipos, maiorProfundidadeDepois, passosUsados: i + 1 };
  }
  return { v, collisions, batidas, ultimoTipo, tipos, maiorProfundidadeDepois, passosUsados: passos };
}
const paredeFrente = [{ bounds: [[-10, 0, 10], [10, 5, 12]] }];

// 0. geometria pura: cantos, SAT, normal, toque exato nao colide
{
  const cantos = cantosEnvelope(env(0, 0));
  check('cantos nas semi-extensoes com inset',
    cantos.every(([x, z]) => Math.abs(Math.abs(x) - 0.975) < 1e-9
      && Math.abs(Math.abs(z) - 2.5125) < 1e-9));
  const c = colisaoObbAabb(env(0, 7.6), paredeFrente[0].bounds);
  check(`frente penetrando: profundidade ~0,11 e normal -Z (${c?.profundidade.toFixed(3)})`,
    c && Math.abs(c.profundidade - 0.1125) < 1e-9 && c.normal[0] === 0 && c.normal[1] === -1);
  check('centro a 2,6 m da parede: livre (frente nao alcanca)',
    colisaoObbAabb(env(0, 7.4), paredeFrente[0].bounds) === null);
  check('bounds degenerado nao colide',
    colisaoObbAabb(env(0, 0), [[0, 0, 0], [0, 5, 2]]) === null);
  const livre = resolverDeslizamento({ pos: { x: 1, z: 2 }, heading: 0, velocidade: 5, colisao: null });
  check('resolver sem colisao = livre sem tocar', livre.tipo === 'livre' && livre.velocidade === 5);
  check('subpassos: 28 m/s a 1/60 = 2; parado = 1; dt grande limitado a 4',
    subpassosColisao(28, dt) === 2 && subpassosColisao(0, dt) === 1
    && subpassosColisao(28, 0.1) === PARAMETROS_COLISAO_VEICULO.subpassosMax);
}

// 1. penetracao de frente: contato com o centro ainda longe da parede
{
  const r = simular({ pos: [0, 0], heading: 0, velocidade: 8, obstaculos: paredeFrente, passos: 90 });
  check(`contato de frente com centro a >=2,4 m da parede (z=${r.v.pos.z.toFixed(2)})`,
    10 - r.v.pos.z >= 2.4 && 10 - r.v.pos.z <= 2.6);
  check('profundidade apos resolucao <=0,01 m', r.maiorProfundidadeDepois <= 0.01);
}

// 2. raspagem lateral com deslizamento (10 graus, 8 m/s, 60 passos)
{
  const paredeLateral = [{ bounds: [[3, 0, -50], [5, 5, 50]] }];
  const r = simular({ pos: [1.2, 0], heading: 10 * Math.PI / 180, velocidade: 8,
    obstaculos: paredeLateral, passos: 60 });
  check(`raspagem avancou >=6 m ao longo da parede (z=${r.v.pos.z.toFixed(2)})`, r.v.pos.z >= 6);
  check(`raspagem manteve velocidade >4 m/s (${r.v.velocidade.toFixed(2)})`, r.v.velocidade > 4);
  check('raspagem nao conta collisions nem impacto',
    r.collisions === 0 && !r.tipos.has('impacto') && r.tipos.has('deslizou'));
  check('raspagem profundidade <=0,01 m em todos os passos', r.maiorProfundidadeDepois <= 0.01);
}

// 3. impacto frontal: zera, conta 1x, segurar W nao reconta
{
  const r = simular({ pos: [0, 7.4], heading: 0, velocidade: 10,
    entrada: { acelerar: true }, obstaculos: paredeFrente, passos: 180 });
  check(`impacto frontal: collisions=1 segurando W 3 s (${r.collisions})`, r.collisions === 1);
  check('impacto frontal: fora da parede, profundidade <=0,01',
    r.v.pos.z < 7.5 && r.maiorProfundidadeDepois <= 0.01);
  const so = simular({ pos: [0, 7.4], heading: 0, velocidade: 10, obstaculos: paredeFrente, passos: 10 });
  check('impacto zera a velocidade', so.v.velocidade === 0 && so.tipos.has('impacto'));
}

// 4. carro de IA lado a lado: sem falso positivo do circulo antigo
{
  check('lado a lado a 3,0 m: sem colisao', colisaoObbObb(env(0, 0), env(3, 0)) === null);
  check('lado a lado a 2,0 m: sem colisao (inset)', colisaoObbObb(env(0, 0), env(2, 0)) === null);
  const c = colisaoObbObb(env(0, 0), env(1.9, 0));
  check('lado a lado a 1,9 m: colisao com normal lateral',
    !!c && Math.abs(c.normal[0]) === 1 && Math.abs(c.profundidade - 0.05) < 1e-9);
  const ia = [{ id: 7, p: [3, 0, 0], direction: [0, 0, 1], speed: 5 }];
  const r = simular({ pos: [0, 0], heading: 0, velocidade: 0, carrosIA: ia, passos: 60 });
  check('parado a 3,0 m da IA: sem batida recebida nem empurrao',
    r.batidas === 0 && r.v.pos.x === 0 && r.v.pos.z === 0);
}

// 5. batida de para-choque longitudinal
{
  check('centros a 5,0 m longitudinais: colisao', !!colisaoObbObb(env(0, 0), env(0, 5)));
  check('centros a 5,3 m longitudinais: livre', colisaoObbObb(env(0, 0), env(0, 5.3)) === null);
}

// 6. anti-tunel: 28 m/s contra parede de 0,3 m
{
  const fina = [{ bounds: [[-10, 0, 10], [10, 5, 10.3]] }];
  const r = simular({ pos: [0, 7], heading: 0, velocidade: 28,
    entrada: { acelerar: true }, obstaculos: fina, passos: 30 });
  check(`28 m/s nao atravessa parede de 0,3 m (z=${r.v.pos.z.toFixed(2)})`,
    r.v.pos.z < 7.5 && r.collisions === 1);
}

// 7. nasceu sobreposto: sai dirigindo, parado nao e empurrado, p/ dentro bloqueia
{
  const ia = [{ id: 1, p: [0, 0, 0], direction: [0, 0, 1], speed: 0 }];
  const sai = simular({ pos: [0, -4.525], heading: Math.PI, entrada: { acelerar: true },
    carrosIA: ia, passos: 120, pararAoSair: true });
  check(`sobreposto 0,5 m sai em <=2 s (${sai.passosUsados} passos)`,
    sai.passosUsados <= 120 && sai.collisions === 0 && !sai.tipos.has('impacto'));
  const parado = simular({ pos: [0, -4.525], heading: 0, carrosIA: ia, passos: 60 });
  check('sobreposto parado: sem empurrao nem batida repetida',
    parado.v.pos.z === -4.525 && parado.batidas <= 1);
  const dentro = simular({ pos: [0, -4.525], heading: 0, entrada: { acelerar: true },
    carrosIA: ia, passos: 120 });
  check(`sobreposto dirigindo p/ dentro nao avanca (z=${dentro.v.pos.z.toFixed(2)})`,
    dentro.v.pos.z <= -4.525 + 0.05);
}

// 8. re contra parede: impacto e raspagem simetricos
{
  const paredeTras = [{ bounds: [[-10, 0, -12], [10, 5, -10]] }];
  const r = simular({ pos: [0, -7.4], heading: 0, velocidade: -6,
    entrada: { frear: true }, obstaculos: paredeTras, passos: 30 });
  check(`re de impacto para fora da parede (z=${r.v.pos.z.toFixed(2)}, v=${r.v.velocidade.toFixed(2)})`,
    r.v.pos.z >= -7.5 && Math.abs(r.v.velocidade) < 0.5 && r.collisions === 1);
  const paredeLateral = [{ bounds: [[3, 0, -50], [5, 5, 50]] }];
  const rasp = simular({ pos: [1.2, 0], heading: -10 * Math.PI / 180, velocidade: -6,
    entrada: { frear: true }, obstaculos: paredeLateral, passos: 60 });
  check(`raspagem de re desliza p/ tras sem contar colisao (z=${rasp.v.pos.z.toFixed(2)}, v=${rasp.v.velocidade.toFixed(2)})`,
    rasp.v.pos.z <= -4 && rasp.v.velocidade < -3 && rasp.collisions === 0);
}

// 9. custo: 500 AABBs, 600 passos de contatos (broadphase)
{
  const obstaculos = [];
  for (let i = 0; i < 500; i++)
    obstaculos.push({ bounds: [[(i % 25) * 20 - 250, 0, Math.floor(i / 25) * 20 - 200],
      [(i % 25) * 20 - 240, 10, Math.floor(i / 25) * 20 - 190]] });
  const indice = indexarObstaculos(obstaculos);
  // Melhor de 3 repeticoes identicas, em tempo de CPU do processo
  // (nao parede): a 1a aquece o JIT (runtime real roda quente) e o
  // relogio de parede mede contencao da VM compartilhada — ja deu
  // 86 ms sob carga com o broadphase igual. CPU mede o trabalho.
  let ms = Infinity, contatos = 0;
  for (let rep = 0; rep < 3; rep++) {
    const cpu0 = process.cpuUsage(); contatos = 0;
    for (let i = 0; i < 600; i++)
      contatos += Object.keys(contatosEnvelope({ x: Math.sin(i / 50) * 30, y: 0,
        z: i / 10 - 30, heading: i / 100, comprimento: COMP, largura: LARG, altura: ALT,
        obstaculosIndexados: indice })).length;
    const cpu = process.cpuUsage(cpu0);
    ms = Math.min(ms, (cpu.user + cpu.system) / 1000);
  }
  check(`custo 500 AABBs x 600 passos <50 ms CPU (${ms.toFixed(1)} ms, ${contatos} contatos)`, ms < 50);
}

// 10. contrato do adaptador (fonte): envelope fiado, snapshot aditivo,
// sem o contato antigo (ponto central/circulo)
{
  const fonte = readFileSync(new URL('../src/veiculoDirigivel.js', import.meta.url), 'utf8');
  check('adaptador importa o nucleo de colisao',
    fonte.includes("from './veiculoColisaoCore.js'"));
  check('adaptador usa subpassos + resolverContatosEnvelope',
    fonte.includes('subpassosColisao(') && fonte.includes('resolverContatosEnvelope('));
  check('snapshot expoe colisao aditivo',
    fonte.includes('colisao:{envelopeM') && fonte.includes('deslizando'));
  check('vocabulario raspagem no lastBlock',
    fonte.includes("'raspagem-obstaculo'") && fonte.includes("'raspagem-carro-ia'"));
  check('contato antigo removido (sem circulo comprimento*.82 nem encolhimento .3)',
    !fonte.includes('comprimento*.82') && !fonte.includes('lo[0]+.3'));
}
// 11. entrada invalida nao vira contato infinito nem posicao NaN
{
  const a = env(0, 0);
  check('OBB x envelope NaN = sem colisao',
    colisaoObbObb(a, { x: NaN, z: 0, semiComprimento: 2, semiLargura: 1,
      frente: [0, 1], lado: [1, 0] }) === null);
  check('indexar bounds malformado nao lanca nem entra',
    indexarObstaculos([{ bounds: [[0, 0, 0]] },
      { bounds: [[0, 0, 0], [Infinity, 2, 2]] },
      // Nao-lista lancava na desestruturacao (bounds is not iterable).
      { bounds: {} }, { bounds: 42 }, { bounds: true }]).length === 0);
  check('colisaoObbAabb bounds nao-lista = sem colisao (sem lancar)',
    colisaoObbAabb(a, {}) === null && colisaoObbAabb(a, 42) === null
    && colisaoObbAabb(a, true) === null);
  const contatos = contatosEnvelope({ x: 0, y: 0, z: 0, heading: 0,
    comprimento: COMP, largura: LARG, altura: ALT,
    carrosIA: [{ id: 1 }, { id: 2, p: [0, 0, 0], direction: [NaN, 0, NaN] }] });
  check('carro IA invalido/direction NaN sem contato infinito',
    Object.values(contatos).every(c => Number.isFinite(c.profundidade)
      && c.normal.every(Number.isFinite)));
  const desl = resolverDeslizamento({ pos: { x: 0, z: 0 }, heading: 0,
    velocidade: 5, colisao: { profundidade: NaN, normal: [NaN, 0] }, dt: NaN });
  check('deslizamento contato NaN = livre finito',
    desl.tipo === 'livre' && desl.pos.x === 0 && Number.isFinite(desl.velocidade));
  // Só a direção da normal importa: magnitude extrema transbordava o
  // hypot p/ Infinity (empurrão 0 e impacto lido como raspagem) e
  // magnitude ínfima era descartada apesar da direção válida.
  for (const normal of [[1.5e308, 1.5e308], [1e-200, 1e-200]]) {
    const impacto = resolverDeslizamento({ pos: { x: 0, z: 0 }, heading: 0,
      velocidade: -5, colisao: { profundidade: 1, normal }, dt });
    check(`normal diagonal escala ${normal[0]} empurra e classifica impacto`,
      impacto.tipo === 'impacto' && impacto.velocidade === 0
      && Math.abs(impacto.pos.x - 1.001 / Math.SQRT2) < 1e-9
      && Math.abs(impacto.pos.z - 1.001 / Math.SQRT2) < 1e-9
      && Math.abs(impacto.velocidadeNormal + 5 / Math.SQRT2) < 1e-9);
  }
  const contatoEscape = { profundidade: 0.2, normal: [1.5e308, 1.5e308],
    tipo: 'obstaculo' };
  const escape = resolverContatosEnvelope({ pos: { x: 0, z: 0 }, heading: 0,
    velocidade: 1, dt, contatosAntes: { parede: contatoEscape },
    contatosEm: (p) => (p.x < 0.1 ? { parede: contatoEscape } : {}) });
  check('escape com normal extrema conclui a saída diagonal',
    escape.tipo === 'escapando'
    && Math.abs(escape.pos.x - 0.201 / Math.SQRT2) < 1e-9
    && Math.abs(escape.pos.z - 0.201 / Math.SQRT2) < 1e-9);
  const res = resolverContatosEnvelope({ pos: { x: 0, z: 0 }, heading: 0,
    velocidade: 5, contatosEm: () => ({ a: { profundidade: NaN, normal: [1, 0] } }) });
  check('resolver contato NaN nao empurra',
    res.tipo === 'livre' && res.pos.x === 0 && res.pos.z === 0);
  check('subpassos velocidade NaN = 1', subpassosColisao(NaN, dt) === 1);
  // Finito absurdo do dado nao teleporta o carro: bounds gigante gerava
  // profundidade de 1e9 m e o resolver empurrava a posicao p/ 1e9.
  check('indexar bounds absurdo nao entra',
    indexarObstaculos([{ bounds: [[-1e9, 0, -1e9], [1e9, 5, 1e9]] },
      { bounds: [[-1e308, 0, -1e308], [1e308, 5, 1e308]] }]).length === 0);
  check('colisaoObbAabb bounds absurdo = sem colisao',
    colisaoObbAabb(a, [[-1e9, 0, -1e9], [1e9, 5, 1e9]]) === null);
  const resAbsurdo = resolverContatosEnvelope({ pos: { x: 0, z: 0 }, heading: 0,
    velocidade: 5, contatosEm: () => ({ a: { profundidade: 1e9, normal: [1, 0] } }) });
  check('resolver profundidade absurda nao teleporta',
    resAbsurdo.tipo === 'livre' && resAbsurdo.pos.x === 0 && resAbsurdo.pos.z === 0);
  // Contato real do produtor acima do teto antigo de 100 m: carro no
  // centro do maior obstaculo aceito (2000x2000) emite profundidade
  // ~1001 m; o resolver descartava como invalido e declarava 'livre'
  // dentro do predio. Agora resolve e empurra p/ fora; o absurdo
  // 1e9 acima segue descartado sem teleportar.
  {
    const indiceGrande = indexarObstaculos([
      { bounds: [[-1000, 0, -1000], [1000, 10, 1000]] }]);
    const contatosGrande = (p) => contatosEnvelope({ x: p.x, y: 0, z: p.z,
      heading: 0, comprimento: COMP, largura: LARG, altura: ALT,
      obstaculosIndexados: indiceGrande, carrosIA: [] });
    const produzido = contatosGrande({ x: 0, z: 0 });
    const resGrande = resolverContatosEnvelope({ pos: { x: 0, z: 0 },
      heading: 0, velocidade: 5, dt, contatosAntes: {},
      contatosEm: contatosGrande });
    check('profundidade real >100 do produtor resolve (nao livre)',
      Object.values(produzido)[0]?.profundidade > 100
      && resGrande.tipo !== 'livre' && resGrande.profundidade > 100
      && resGrande.pos.x > 1000);
  }
  let lancou = false;
  try { criarEnvelope({ x: 0, z: 0, comprimento: 1e308, largura: LARG }); }
  catch { lancou = true; }
  check('envelope dimensao absurda reprova nomeado', lancou);
  check('contatos posicao absurda = sem contato (sem lancar)',
    Object.keys(contatosEnvelope({ x: 1e308, y: 0, z: 0, heading: 0,
      comprimento: COMP, largura: LARG, altura: ALT })).length === 0);
  // Opcoes null nas fronteiras publicas: padrao/declarado, nao
  // TypeError opaco; criarEnvelope null reprova nomeado (dimensao).
  let erroNomeado = false;
  try { criarEnvelope(null); } catch (e) {
    erroNomeado = /exige comprimento/.test(e.message);
  }
  check('criarEnvelope null reprova nomeado', erroNomeado);
  check('contatos/resolver null = livre sem contato',
    Object.keys(contatosEnvelope(null)).length === 0
    && resolverDeslizamento(null).tipo === 'livre'
    && resolverContatosEnvelope(null).tipo === 'livre'
    && cantosEnvelope(null).length === 0);
  // Lista nao-array (simulation.cars quebrado) nao derruba o quadro.
  check('carrosIA/obstaculos nao-lista = sem contato provado',
    Object.keys(contatosEnvelope({ x: 0, y: 0, z: 0, heading: 0,
      comprimento: COMP, largura: LARG, altura: ALT,
      carrosIA: {}, obstaculosIndexados: {} })).length === 0);
  // Lista esparsa absurda (length de 50 milhoes) nao trava indexar/
  // contatos fotografando buraco: leitura para no teto e o sao
  // dentro dele segue exato (obstaculo no indice 0 contata).
  const esparsaObs = []; esparsaObs.length = 50_000_000;
  esparsaObs[0] = { bounds: [[-2, 0, -2], [2, 5, 2]] };
  const esparsaCarros = []; esparsaCarros.length = 50_000_000;
  esparsaCarros[0] = { id: 'ia0', p: [0, 0, 0], direction: [0, 0, 1] };
  const indiceEsparso = indexarObstaculos(esparsaObs);
  const contatosEsparsos = contatosEnvelope({ x: 0, y: 0, z: 0,
    heading: 0, comprimento: COMP, largura: LARG, altura: ALT,
    obstaculosIndexados: indiceEsparso, carrosIA: esparsaCarros });
  check('lista esparsa absurda para no teto e sao contata exato',
    indiceEsparso.length === 1
    && contatosEsparsos['obstaculo:0']?.tipo === 'obstaculo'
    && contatosEsparsos['carro-ia:ia0']?.tipo === 'carro-ia'
    && Object.keys(contatosEsparsos).length === 2);
  // Carros IA sem id: identidade pelo indice (mesma regra do detector
  // de batida) — undefined compartilhado fundia os dois num contato
  // so e o mais profundo (centro coincidente) sumia atras do raso.
  const semId = contatosEnvelope({ x: 0, y: 0, z: 0, heading: 0,
    comprimento: COMP, largura: LARG, altura: ALT,
    carrosIA: [{ p: [0, 0, 0], direction: [0, 0, 1] },
      { p: [0.5, 0, 0], direction: [0, 0, 1] },
      { id: 7, p: [-0.5, 0, 0], direction: [0, 0, 1] }] });
  check('carros IA sem id geram contatos distintos (sem-id:indice)',
    Object.keys(semId).length === 3
    && semId['carro-ia:sem-id:0'].profundidade
      > semId['carro-ia:sem-id:1'].profundidade
    && semId['carro-ia:7'].tipo === 'carro-ia');
  // Id invalido (Symbol/objeto hostil/''/NaN) vale sem-id, mesma
  // regua do detector de batida: Symbol/toString hostil lancava na
  // interpolacao da chave e derrubava o update; ''/NaN fundiam
  // carros distintos. Obstaculo idem: chave Symbol era invisivel
  // p/ Object.keys e o contato sumia do resolver.
  const idInvalido = contatosEnvelope({ x: 0, y: 0, z: 0, heading: 0,
    comprimento: COMP, largura: LARG, altura: ALT,
    carrosIA: [{ id: Symbol('x'), p: [0, 0, 0], direction: [0, 0, 1] },
      { id: { toString() { throw new Error('boom'); } },
        p: [0.5, 0, 0], direction: [0, 0, 1] },
      { id: '', p: [-0.5, 0, 0], direction: [0, 0, 1] },
      { id: NaN, p: [0, 0, 0.5], direction: [0, 0, 1] }] });
  check('carro IA id invalido = sem-id:indice, sem lancar nem fundir',
    Object.keys(idInvalido).length === 4
    && idInvalido['carro-ia:sem-id:0'].tipo === 'carro-ia'
    && idInvalido['carro-ia:sem-id:3'].tipo === 'carro-ia');
  const obsSemId = (id) => ({ id, lo: [-2, 0, -2], hi: [2, 5, 2],
    cx: 0, cz: 0, raio: 3, bounds: [[-2, 0, -2], [2, 5, 2]] });
  const obsInvalido = contatosEnvelope({ x: 0, y: 0, z: 0, heading: 0,
    comprimento: COMP, largura: LARG, altura: ALT,
    obstaculosIndexados: [obsSemId(Symbol('o')), obsSemId('')] });
  check('obstaculo id invalido = obstaculo:indice visivel ao resolver',
    Object.keys(obsInvalido).length === 2
    && obsInvalido['obstaculo:0'].tipo === 'obstaculo'
    && obsInvalido['obstaculo:1'].tipo === 'obstaculo');
  // Id '__proto__': na atribuicao comum virava o prototipo do mapa
  // e o contato sumia (carro atravessava); no resolver, idem no
  // mapa do callback. Chave propria, prototipo intacto.
  const obsProto = contatosEnvelope({ x: 0, y: 0, z: 0, heading: 0,
    comprimento: COMP, largura: LARG, altura: ALT,
    obstaculosIndexados: [obsSemId('__proto__')] });
  const mapaProto = JSON.parse('{"__proto__":{"profundidade":0.5,'
    + '"normal":[1,0],"tipo":"obstaculo"}}');
  const resProto = resolverContatosEnvelope({ pos: { x: 0, z: 0 },
    heading: 0, velocidade: 0, dt, contatosAntes: {},
    contatosEm: (p) => (p.x < 0.5 ? mapaProto : {}) });
  check("contato id '__proto__' e chave propria e resolve",
    Object.hasOwn(obsProto, '__proto__')
    && obsProto['__proto__'].tipo === 'obstaculo'
    && Object.getPrototypeOf(obsProto) === Object.prototype
    && resProto.tipo === 'deslizou' && resProto.pos.x === 0.501
    && Object.hasOwn(resProto.contatosIniciais, '__proto__')
    && ({}).profundidade === undefined);
  // Getter hostil/mutante nas opcoes: mesma regua dos nucleos
  // irmaos — campo ilegivel vale ausente/padrao, sem derrubar o
  // passo; contato mutante e lido 1x (validado = resolvido).
  const boom = () => { throw new Error('boom'); };
  let erroNomeadoHostil = false;
  try {
    criarEnvelope({ get x() { boom(); }, z: 0, comprimento: COMP, largura: LARG });
  } catch (e) { erroNomeadoHostil = /exige x\/z\/heading/.test(e.message); }
  check('envelope x hostil reprova nomeado (sem boom)', erroNomeadoHostil);
  check('deslizamento pos hostil = livre sem lancar',
    resolverDeslizamento({ pos: { get x() { boom(); }, z: 0 }, heading: 0,
      velocidade: 5, colisao: { profundidade: 0.2, normal: [0, -1] } }).tipo === 'livre');
  const impactoHostil = resolverDeslizamento({ pos: { x: 0, z: 0 }, heading: 0,
    velocidade: 5, colisao: { profundidade: 0.2, normal: [0, -1] },
    parametros: { get limiarImpactoMS() { boom(); } } });
  check('parametro hostil cai no padrao e impacto sao segue',
    impactoHostil.tipo === 'impacto' && impactoHostil.pos.z === -0.201);
  check('contatosEm que lanca = livre sem contato provado',
    resolverContatosEnvelope({ pos: { x: 0, z: 0 }, heading: 0, velocidade: 5,
      contatosEm: () => { boom(); } }).tipo === 'livre');
  check('contatos x hostil/bounds hostil = sem contato, sem lancar',
    Object.keys(contatosEnvelope({ get x() { boom(); }, y: 0, z: 0, heading: 0,
      comprimento: COMP, largura: LARG, altura: ALT })).length === 0
    && indexarObstaculos([{ get bounds() { boom(); } }]).length === 0
    && subpassosColisao(28, dt, { get passoMaxSubpassoM() { boom(); } }) === 2);
  let leituras = 0;
  const mutante = resolverDeslizamento({ pos: { x: 0, z: 0 }, heading: 0,
    velocidade: 1, colisao: { get profundidade() {
      leituras++; return leituras === 1 ? 0.2 : 50;
    }, normal: [0, -1] } });
  check('contato mutante lido 1x, empurra o validado exato',
    leituras === 1 && mutante.pos.z === -0.201);
  // Lista/bounds/normal revogados: Array.isArray cru lancava.
  const revogado = (o) => { const r = Proxy.revocable(o, {}); r.revoke(); return r.proxy; };
  check('lista/bounds/normal revogados = sem contato, sem lancar',
    indexarObstaculos(revogado([])).length === 0
    && colisaoObbAabb(criarEnvelope({ x: 0, z: 0, comprimento: COMP, largura: LARG }),
      revogado([])) === null
    && resolverDeslizamento({ pos: { x: 0, z: 0 }, heading: 0, velocidade: 5,
      colisao: { profundidade: 0.2, normal: revogado([0, -1]) } }).tipo === 'livre');
}
console.log(`${ok}/${ok + bad} checks`);
process.exit(bad ? 1 : 0);
