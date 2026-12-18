// Atropelamento jogador->NPC (V1): detector puro de batidaPedestreCore.js.
// Dimensoes explicitas de fixture declarada; heading 0 = frente +z.
import { criarDetectorAtropelamento, passoDetectorAtropelamento,
  snapshotDetectorAtropelamento, criarDetectorBatidaPedestre,
  passoDetectorBatidaPedestre, snapshotDetectorBatidaPedestre,
  contatoCarroPedestre, resolverDespenetracaoJogador }
  from '../src/batidaPedestreCore.js';
let ok = 0, bad = 0; const check = (n, c) => { c ? ok++ : bad++; console.log(c ? 'ok' : 'FAIL', n); };
const DIM = { comprimento: 5.125, largura: 2.05 };
const carro = (velocidade) => ({ p: [0, 0, 0], heading: 0, velocidade });

// 1. contato frontal a 8 m/s: 1 evento, edge-trigger em 60 passos
{
  const det = criarDetectorAtropelamento(DIM);
  const ped = [{ id: 'npc-1', p: [0, 0, 2] }];
  const ev = passoDetectorAtropelamento(det, { carro: carro(8), pedestres: ped });
  check('frontal 8 m/s: 1 evento com pedestreId certo',
    ev?.pedestreId === 'npc-1' && ev.velocidade === 8 && det.eventos === 1);
  for (let i = 0; i < 60; i++) passoDetectorAtropelamento(det, { carro: carro(8), pedestres: ped });
  check('60 passos sobreposto: continua 1 (edge-trigger)', det.eventos === 1);
  check('snapshot registra evento e contato',
    snapshotDetectorAtropelamento(det).ultimoEvento?.pedestreId === 'npc-1'
    && snapshotDetectorAtropelamento(det).pedestresEmContato === 1);
}
// 2. lateral fora do envelope: 0
{
  const det = criarDetectorAtropelamento(DIM);
  const ev = passoDetectorAtropelamento(det,
    { carro: carro(8), pedestres: [{ id: 'npc-2', p: [2, 0, 0] }] });
  check('lateral fora do envelope: 0 eventos', ev === null && det.eventos === 0);
}
// 3. encostar devagar nao dispara; acelerar dentro dispara
{
  const det = criarDetectorAtropelamento(DIM);
  const ped = [{ id: 'npc-3', p: [0, 0, 2] }];
  check('encostar a 0,3 m/s: 0 eventos',
    passoDetectorAtropelamento(det, { carro: carro(0.3), pedestres: ped }) === null
    && det.eventos === 0);
  const ev = passoDetectorAtropelamento(det, { carro: carro(3), pedestres: ped });
  check('acelerar a 3 m/s ainda dentro: 1 evento', ev?.pedestreId === 'npc-3' && det.eventos === 1);
}
// 4. re sobre pedestre atras: direcao oposta a frente
{
  const det = criarDetectorAtropelamento(DIM);
  const ev = passoDetectorAtropelamento(det,
    { carro: carro(-2), pedestres: [{ id: 'npc-4', p: [0, 0, -2] }] });
  check('re -2 m/s atras: 1 evento, direcao oposta a frente',
    ev?.pedestreId === 'npc-4' && Math.abs(ev.direcao[0]) < 1e-9 && ev.direcao[1] < -0.99);
}
// 5. ativo:false limpa; reativar sobreposto parado nao gera fantasma
{
  const det = criarDetectorAtropelamento(DIM);
  const ped = [{ id: 'npc-5', p: [0, 0, 2] }];
  passoDetectorAtropelamento(det, { carro: carro(0.3), pedestres: ped });
  passoDetectorAtropelamento(det, { ativo: false });
  const ev = passoDetectorAtropelamento(det, { carro: carro(0), pedestres: ped });
  check('reativar sobreposto a 0 m/s: 0 eventos', ev === null && det.eventos === 0);
}
// 6. sem dimensao do asset: lanca (sem default de outro carro)
{
  let lancou = false;
  try { criarDetectorAtropelamento({}); } catch { lancou = true; }
  check('criarDetectorAtropelamento({}) lanca', lancou);
}
// 7. dois NPCs no mesmo quadro: contador conta os dois
{
  const det = criarDetectorAtropelamento(DIM);
  const ev = passoDetectorAtropelamento(det, { carro: carro(8),
    pedestres: [{ id: 'a', p: [0, 0, 2] }, { id: 'b', p: [0.5, 0, 1] },
      { p: [-0.5, 0, 1] }] });
  check('3 NPCs no mesmo quadro (1 sem id): eventos=3, 1 evento devolvido',
    ev !== null && det.eventos === 3);
}
// 8. dado quebrado nao gera evento fantasma nem marca contato
{
  const det = criarDetectorAtropelamento(DIM);
  const ped = [{ id: 'npc-8', p: [0, 0, 2] }];
  check('velocidade NaN: 0 eventos',
    passoDetectorAtropelamento(det,
      { carro: { p: [0, 0, 0], heading: 0, velocidade: NaN }, pedestres: ped }) === null
    && det.eventos === 0);
  check('heading NaN: 0 eventos',
    passoDetectorAtropelamento(det,
      { carro: { p: [0, 0, 0], heading: NaN, velocidade: 8 }, pedestres: ped }) === null
    && det.eventos === 0);
  check('pedestre com y NaN: 0 eventos (altura desconhecida nao presume)',
    passoDetectorAtropelamento(det,
      { carro: carro(8), pedestres: [{ id: 'npc-8b', p: [0, NaN, 2] }] }) === null
    && det.eventos === 0);
  const ev = passoDetectorAtropelamento(det, { carro: carro(8), pedestres: ped });
  check('dado valido depois do quebrado: contato dispara 1x',
    ev?.pedestreId === 'npc-8' && det.eventos === 1);
}
// 9. parametro invalido lanca na criacao (parado nao atropela)
{
  let lancou = 0;
  for (const parametros of [{ velMinAtropelamento: -1 },
    { velMinAtropelamento: NaN }, { raioJogador: 0 }, { alturaMax: -2 },
    // Limiar acima da velocidade maxima SSOT nunca dispara: detector
    // morto em silencio (batida a 20 m/s sem evento).
    { velMinAtropelamento: 1e308 }]) {
    try { criarDetectorAtropelamento({ ...DIM, parametros }); } catch { lancou++; }
  }
  try { criarDetectorBatidaPedestre({ ...DIM,
    parametros: { velMinDisparo: 81 } }); } catch { lancou++; }
  check('velMin/raio/alturaMax invalidos lancam', lancou === 6);
  check('velMin no teto SSOT (80) segue aceito',
    criarDetectorBatidaPedestre({ ...DIM,
      parametros: { velMinDisparo: 80 } }).parametros.velMinDisparo === 80);
}
// 10. batida recebida: carros IA sem id nao fundem; posicao NaN nao dispara
{
  const det = criarDetectorBatidaPedestre(DIM);
  const ev = passoDetectorBatidaPedestre(det, {
    carros: [{ p: [0, 0, 0], speed: 8, direction: [0, 0, 1] },
      { p: [0, 0, 0], speed: 9, direction: [0, 0, 1] }],
    posJogador: [0, 0, 2], dt: 1 / 60 });
  // Fila de shake devolve o mais rapido, mas o contador conta
  // as duas batidas (a missao le eventos como penalidade; mesma
  // regua dos 3 NPCs do atropelamento acima).
  check('2 carros sem id: o mais rapido vence, contador conta os dois',
    ev?.velocidade === 9 && det.eventos === 2);
  const det2 = criarDetectorBatidaPedestre(DIM);
  check('posJogador NaN: 0 eventos',
    passoDetectorBatidaPedestre(det2, {
      carros: [{ id: 'ia-1', p: [0, 0, 0], speed: 8, direction: [0, 0, 1] }],
      posJogador: [NaN, 0, 2], dt: 1 / 60 }) === null && det2.eventos === 0);
}
// 11. fronteira booleana/velocidade: 'false' nao ativa, speed coagido
// ou absurdo nao dispara (snapshot nunca Infinity), lista malformada
// nao lanca; caminho valido segue disparando depois.
{
  const ia = (speed) => [{ id: 'ia-11', p: [0, 0, 0], speed,
    direction: [0, 0, 1] }];
  for (const ativo of ['false', 1, []]) {
    const det = criarDetectorBatidaPedestre(DIM);
    check(`batida ativo=${JSON.stringify(ativo)}: 0 eventos`,
      passoDetectorBatidaPedestre(det, { carros: ia(10),
        posJogador: [0, 0, 2], dt: 1 / 60, ativo }) === null
      && det.eventos === 0);
    const detA = criarDetectorAtropelamento(DIM);
    check(`atropelamento ativo=${JSON.stringify(ativo)}: 0 eventos`,
      passoDetectorAtropelamento(detA, { carro: carro(10),
        pedestres: [{ id: 'npc-11', p: [0, 0, 2] }], ativo }) === null
      && detA.eventos === 0);
  }
  for (const speed of ['10', [10], true, 1e308, Infinity]) {
    const det = criarDetectorBatidaPedestre(DIM);
    check(`batida speed=${String(speed)}: 0 eventos`,
      passoDetectorBatidaPedestre(det, { carros: ia(speed),
        posJogador: [0, 0, 2], dt: 1 / 60 }) === null && det.eventos === 0);
  }
  const det = criarDetectorBatidaPedestre(DIM);
  passoDetectorBatidaPedestre(det, { carros: ia(1e308),
    posJogador: [0, 0, 2], dt: 1 / 60 });
  const ev = passoDetectorBatidaPedestre(det, { carros: ia(10),
    posJogador: [0, 0, 2], dt: 1 / 60 });
  check('speed real depois do absurdo, mesmo overlap: dispara 10 m/s',
    ev?.velocidade === 10 && det.eventos === 1);
  for (const velocidade of [1e308, -1e308]) {
    const detA = criarDetectorAtropelamento(DIM);
    check(`atropelamento velocidade=${velocidade}: 0 eventos`,
      passoDetectorAtropelamento(detA, { carro: carro(velocidade),
        pedestres: [{ id: 'npc-11b', p: [0, 0, 2] }] }) === null
      && detA.eventos === 0
      && snapshotDetectorAtropelamento(detA).ultimoEvento === null);
  }
  const detL = criarDetectorBatidaPedestre(DIM);
  check('carros nao-lista: 0 eventos sem lancar',
    passoDetectorBatidaPedestre(detL, { carros: {},
      posJogador: [0, 0, 2], dt: 1 / 60 }) === null && detL.eventos === 0);
  const detP = criarDetectorAtropelamento(DIM);
  check('pedestres nao-lista: 0 eventos sem lancar',
    passoDetectorAtropelamento(detP, { carro: carro(10),
      pedestres: {} }) === null && detP.eventos === 0);
}
// 12. getter hostil/mutante na fronteira: campo ilegivevel vale
// ausente/padrao dele sem derrubar o vizinho sao nem vazar o erro;
// dimensao ilegivevel reprova nomeado; mutante e lido 1x.
{
  const boom = () => { throw new Error('boom'); };
  let erro = null;
  try {
    criarDetectorBatidaPedestre({ get comprimento() { boom(); },
      largura: DIM.largura });
  } catch (e) { erro = e; }
  check('comprimento hostil: reprova nomeado, sem vazar boom',
    /exige comprimento\/largura/.test(erro?.message ?? ''));
  const detP = criarDetectorBatidaPedestre({ ...DIM, parametros: {
    get velMinDisparo() { boom(); }, get desconhecido() { boom(); },
    raioJogador: 0.5 } });
  check('parametro hostil/desconhecido: padrao + sao preservado',
    detP.parametros.velMinDisparo === 1.5
    && detP.parametros.raioJogador === 0.5
    && !('desconhecido' in detP.parametros));
  check('contato com p hostil: sem contato provado',
    contatoCarroPedestre({ get p() { boom(); }, direction: [1, 0, 0],
      ...DIM }, [0, 0, 0]) === null);
  const empurrao = resolverDespenetracaoJogador({
    carros: [{ get id() { boom(); }, p: [0, 0, 0], direction: [1, 0, 0] }],
    posJogador: [0, 0, 0], ...DIM });
  check('despenetracao com id hostil: empurra, carroId null',
    empurrao !== null && empurrao.carroId === null);
  // Id gigante nao ecoa: vale sem-id (indice/null), evento/empurrao
  // seguem, snapshot pequeno; id no teto exato segue valendo.
  const idGigante = 'x'.repeat(100000);
  const detG = criarDetectorBatidaPedestre(DIM);
  const evG = passoDetectorBatidaPedestre(detG, { carros: [
    { id: idGigante, p: [0, 0, 0], direction: [0, 0, 1], speed: 10 }],
    posJogador: [0, 0, 0], dt: 1 / 60 });
  const empG = resolverDespenetracaoJogador({
    carros: [{ id: idGigante, p: [0, 0, 0], direction: [0, 0, 1] }],
    posJogador: [0, 0, 0], ...DIM });
  const idTeto = 'y'.repeat(160);
  const detT = criarDetectorBatidaPedestre(DIM);
  const evT = passoDetectorBatidaPedestre(detT, { carros: [
    { id: idTeto, p: [0, 0, 0], direction: [0, 0, 1], speed: 10 }],
    posJogador: [0, 0, 0], dt: 1 / 60 });
  check('id gigante vale sem-id sem eco; teto exato vale',
    evG?.carroId === 'sem-id:0' && empG !== null && empG.carroId === null
    && JSON.stringify(snapshotDetectorBatidaPedestre(detG)).length < 1000
    && evT?.carroId === idTeto);
  const det = criarDetectorBatidaPedestre(DIM);
  const ev = passoDetectorBatidaPedestre(det, { carros: [
    { id: 1, p: [0, 0, 0], direction: [0, 0, 1],
      get speed() { boom(); } },
    { id: 2, p: [0, 0, 0], direction: [0, 0, 1], speed: 10 }],
    posJogador: [0, 0, 2], dt: 1 / 60 });
  check('speed hostil nao derruba o carro sao ao lado',
    ev?.carroId === 2 && ev.velocidade === 10
    && snapshotDetectorBatidaPedestre(det).eventos === 1);
  check('passo/snapshot com estado null: null/zeros sem lancar',
    passoDetectorBatidaPedestre(null, {}) === null
    && passoDetectorAtropelamento(null, {}) === null
    && snapshotDetectorBatidaPedestre(null).eventos === 0
    && snapshotDetectorAtropelamento(null).pedestresEmContato === 0);
  let leituras = 0;
  const carroMutante = { p: [0, 0, 0], heading: 0 };
  Object.defineProperty(carroMutante, 'velocidade',
    { get() { leituras++; return leituras === 1 ? 10 : 1e308; } });
  const detA = criarDetectorAtropelamento(DIM);
  const evA = passoDetectorAtropelamento(detA, { carro: carroMutante,
    pedestres: [{ id: 'npc-12', p: [0, 0, 2] }] });
  check('velocidade mutante lida 1x: evento com o valor conferido',
    evA?.velocidade === 10 && leituras === 1);
  const detC = Object.freeze(criarDetectorBatidaPedestre(DIM));
  check('estado congelado: passo devolve evento sem lancar',
    passoDetectorBatidaPedestre(detC, {
      carros: [{ id: 3, p: [0, 0, 0], direction: [0, 0, 1], speed: 10 }],
      posJogador: [0, 0, 2], dt: 1 / 60 })?.velocidade === 10);
}

console.log(`${ok}/${ok + bad} checks`);
process.exit(bad ? 1 : 0);
