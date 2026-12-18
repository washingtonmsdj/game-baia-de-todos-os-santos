// Aceite prep-14 fatia B: grounding pitch/roll do dirigível (núcleo puro).
import assert from 'node:assert/strict';
import { apoiarVeiculo, posicoesApoio, suavizarGrounding }
  from '../src/veiculoGroundingCore.js';
import * as THREE from 'three';
import { configureGroundSurface } from '../src/terrain.js';
import { groundVehicle, measureWheelContacts }
  from '../src/vehicleGrounding.js';

let n = 0;
const check = (nome, cond) => { assert.ok(cond, nome); n++; };
const perto = (a, b, tol) => Math.abs(a - b) <= tol;
const base = { x: 0, z: 0, yCentro: 10, heading: 0, distanciaEixos: 2.7, largura: 2.05 };

// Plano: pitch/roll 0 exatos, yVisual = chão.
{
  const r = apoiarVeiculo({ ...base, sampleGround: () => 10 });
  check('plano pitch/roll zero', r.pitch === 0 && r.roll === 0);
  check('plano yVisual', r.yVisual === 10 && r.apoiosValidos === 4);
}
// Ladeira de 15° subindo para +Z (heading 0 = frente +Z): nariz sobe.
{
  const incl = Math.tan(15 * Math.PI / 180);
  const r = apoiarVeiculo({ ...base, yCentro: 10, sampleGround: (x, z) => 10 + z * incl });
  check('ladeira 15 pitch', perto(r.pitch, 15 * Math.PI / 180, 0.5 * Math.PI / 180));
  check('ladeira roll zero', perto(r.roll, 0, 0.1 * Math.PI / 180));
  check('ladeira yVisual centro', perto(r.yVisual, 10, 0.02));
  // Descendo de ré (heading π): nariz desce no referencial do carro.
  const r2 = apoiarVeiculo({ ...base, heading: Math.PI, sampleGround: (x, z) => 10 + z * incl });
  check('ladeira invertida pitch negativo', perto(r2.pitch, -15 * Math.PI / 180, 0.01));
}
// Rampa lateral 10°: esquerda (x<0 com heading 0) mais alta → roll > 0.
{
  const incl = Math.tan(10 * Math.PI / 180);
  const r = apoiarVeiculo({ ...base, sampleGround: (x) => 10 - x * incl });
  check('rampa lateral roll', perto(r.roll, 10 * Math.PI / 180, 0.5 * Math.PI / 180));
  check('rampa lateral pitch zero', perto(r.pitch, 0, 0.01));
}
// Apoios faltantes: borda de pista (null) não inventa chão.
{
  const r = apoiarVeiculo({ ...base, sampleGround: (x, z) => (z > 0 ? null : 9) });
  check('2 apoios validos', r.apoiosValidos === 2);
  check('apoio faltante finito/clamp', Number.isFinite(r.pitch) && Math.abs(r.pitch) <= 0.35);
  const r0 = apoiarVeiculo({ ...base, sampleGround: () => null });
  check('0 apoios plano no centro', r0.pitch === 0 && r0.roll === 0 && r0.yVisual === 10);
  const rSem = apoiarVeiculo({ ...base, sampleGround: null });
  check('sem sampleGround plano', rSem.apoiosValidos === 0 && rSem.yVisual === 10);
}
// Degrau absurdo: clamp ±0,35 rad, sem NaN.
{
  const r = apoiarVeiculo({ ...base, sampleGround: (x, z) => (z > 0 ? 13 : 10) });
  check('degrau clamp pitch', r.pitch === 0.35);
  check('degrau sem NaN', [r.yVisual, r.pitch, r.roll].every(Number.isFinite));
}
// Apoios casam com distanciaEixos (não com ±1,71 do placeholder antigo).
{
  const p = posicoesApoio({ x: 0, z: 0, heading: 0, distanciaEixos: 2.7, largura: 2.05 });
  check('apoio frente z=1,35', perto(p[0][1], 1.35, 1e-9) && perto(p[2][1], -1.35, 1e-9));
  check('apoio lateral inset', perto(Math.abs(p[0][0]), 2.05 / 2 - 0.15, 1e-9));
}
// Suavização: sem dt = snap; com dt persegue sem passar do alvo.
{
  const alvo = { yVisual: 11, pitch: 0.2, roll: -0.1, apoiosValidos: 4, alturas: [] };
  check('suavizar snap', suavizarGrounding(null, alvo, 0.016).pitch === 0.2);
  const meio = suavizarGrounding({ yVisual: 10, pitch: 0, roll: 0 }, alvo, 1 / 60);
  check('suavizar parcial', meio.pitch > 0 && meio.pitch < 0.2 && meio.yVisual > 10);
  // dt coagido/infinito = snap declarado, nao passo zero com metadado
  // do alvo; apoios/alturas crus nao vazam p/ o snapshot.
  const atual = { yVisual: 10, pitch: 0, roll: 0, apoiosValidos: 4, alturas: [10, 10, 10, 10] };
  check('dt invalido snap exato',
    [Infinity, '0.1', true, NaN, -1].every((dt) => {
      const s = suavizarGrounding(atual, alvo, dt);
      return s.yVisual === 11 && s.pitch === 0.2 && s.apoiosValidos === 4;
    }));
  const lixo = suavizarGrounding(atual,
    { ...alvo, apoiosValidos: 'false', alturas: 'lixo' }, 1 / 60);
  check('metadado cru saneado', lixo.apoiosValidos === 0
    && Array.isArray(lixo.alturas) && lixo.alturas.length === 0);
  const altLixo = suavizarGrounding(atual,
    { ...alvo, alturas: [11, 'x', 1e308, null] }, 0);
  check('alturas saneadas', JSON.stringify(altLixo.alturas)
    === JSON.stringify([11, null, null, null]));
}
// Parametros/geometria invalidos: plano declarado, sem NaN p/ mesh.
{
  const r = apoiarVeiculo({ ...base, sampleGround: (x) => 10 + x,
    parametros: { clampRad: NaN, insetLateralM: NaN } });
  check('clamp/inset NaN pitch/roll finitos',
    [r.yVisual, r.pitch, r.roll].every(Number.isFinite));
  const rInv = apoiarVeiculo({ ...base, heading: NaN, sampleGround: () => 10 });
  check('heading NaN plano declarado',
    rInv.pitch === 0 && rInv.roll === 0 && rInv.apoiosValidos === 0);
  const s = suavizarGrounding({ yVisual: 10, pitch: 0, roll: 0 },
    { yVisual: 11, pitch: 0.2, roll: 0, apoiosValidos: 4, alturas: [] },
    1 / 60, NaN);
  check('taxa NaN suaviza finito', [s.yVisual, s.pitch].every(Number.isFinite));
}
// Altura/dimensao absurdas (finito nao basta): amostra 1e307 virava
// yVisual 1e307/Infinity e pitch/roll NaN p/ mesh; agora apoio
// invalido (semantica do null) e geometria fora dos tetos SSOT do
// veiculoCore reprova plano declarado, sem amostar longe do carro.
{
  const rAbs = apoiarVeiculo({ ...base, sampleGround: () => 1e307 });
  check('amostra absurda apoio invalido',
    rAbs.apoiosValidos === 0 && rAbs.yVisual === 10
    && rAbs.pitch === 0 && rAbs.roll === 0);
  const rParcial = apoiarVeiculo({ ...base,
    sampleGround: (x, z) => (z > 0 ? 1e308 : 10) });
  check('frente absurda nao envenena',
    rParcial.apoiosValidos === 2
    && [rParcial.yVisual, rParcial.pitch, rParcial.roll]
      .every(Number.isFinite) && rParcial.yVisual === 10);
  let amostrouLonge = false;
  const rDim = apoiarVeiculo({ ...base, distanciaEixos: 1e308,
    largura: 1e308,
    sampleGround: (x, z) => { amostrouLonge = true; return 10; } });
  check('dimensao absurda plano sem amostar',
    rDim.apoiosValidos === 0 && rDim.yVisual === 10 && !amostrouLonge);
  const rCentro = apoiarVeiculo({ ...base, yCentro: 1e308,
    sampleGround: () => null });
  check('yCentro absurdo plano saneado', rCentro.yVisual === 0);
  const sAbs = suavizarGrounding({ yVisual: 10, pitch: 0, roll: 0 },
    { yVisual: 1e307, pitch: 0, roll: 0, apoiosValidos: 4, alturas: [] }, 0);
  check('suavizar alvo absurdo mantem atual', sAbs.yVisual === 10);
  const sPitch = suavizarGrounding(null,
    { yVisual: 10, pitch: 1e308, roll: 0, apoiosValidos: 4, alturas: [] }, 0);
  check('suavizar pitch absurdo plano', sPitch.pitch === 0);
  // Teto exato segue valido (alturaMaxM do SSOT).
  const rTeto = apoiarVeiculo({ ...base, sampleGround: () => 5000 });
  check('altura no teto valida',
    rTeto.apoiosValidos === 4 && rTeto.yVisual === 5000);
  // Sampler que lanca num apoio (setor malformado) ou nao-funcao:
  // apoio invalido contado fora, sem derrubar o grounding inteiro.
  const rLanca = apoiarVeiculo({ ...base,
    sampleGround: (x) => { if (x < 0) throw new Error('setor'); return 10; } });
  check('sampler que lanca degrada p/ apoios bons',
    rLanca.apoiosValidos === 2 && rLanca.yVisual === 10
    && [rLanca.pitch, rLanca.roll].every(Number.isFinite));
  const rNaoFuncao = apoiarVeiculo({ ...base, sampleGround: 'chao' });
  check('sampleGround nao-funcao plano declarado',
    rNaoFuncao.apoiosValidos === 0 && rNaoFuncao.yVisual === 10);
}
// Grounding instanciado do trafego (vehicleGrounding.js): contato
// degenerado/chao absurdo devolvia supported=true com posicao e
// quaternion NaN; pneu sem geometria media contato (NaN, Inf, NaN).
{
  let altura = 10;
  configureGroundSurface({ sample: () => altura });
  const c = (x, z) => new THREE.Vector3(x, 0, z);
  const bons = [c(-1, 2), c(1, 2), c(-1, -2), c(1, -2)];
  const frente = new THREE.Vector3(0, 0, 1);
  const tentar = (heading, contacts) => {
    const p = new THREE.Vector3(1, 2, 3);
    const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(0.1, 0.2, 0.3));
    const qAntes = q.clone();
    const ok = groundVehicle(p, q, heading, contacts);
    return { ok, p, q, intacto: p.y === 2 && q.equals(qAntes) };
  };
  const normal = tentar(frente, bons);
  check('trafego plano apoiado', normal.ok && normal.p.y === 10
    && [normal.q.x, normal.q.y, normal.q.z, normal.q.w]
      .every(Number.isFinite));
  const zero = tentar(new THREE.Vector3(0, 0, 0), bons);
  check('heading zero sem apoio e intacto', !zero.ok && zero.intacto);
  const xZero = tentar(frente, [c(0, 2), c(0, 2), c(0, -2), c(0, -2)]);
  check('contatos x=0 sem apoio e intacto', !xZero.ok && xZero.intacto);
  const zIgual = tentar(frente, [c(-1, 0), c(1, 0), c(-1, 0), c(1, 0)]);
  check('contatos mesmo z sem apoio e intacto', !zIgual.ok && zIgual.intacto);
  const umLado = tentar(frente, [c(1, 2), c(2, 2), c(1, -2), c(2, -2)]);
  check('contatos de um lado so sem apoio', !umLado.ok && umLado.intacto);
  altura = 1e308;
  const absurdo = tentar(frente, bons);
  check('chao absurdo sem apoio e intacto', !absurdo.ok && absurdo.intacto);
  altura = null;
  const semChao = tentar(frente, bons);
  check('sem chao sem apoio e intacto', !semChao.ok && semChao.intacto);
  altura = 10;
  const raizVazia = new THREE.Group();
  for (let i = 0; i < 4; i++) {
    const m = new THREE.Mesh(new THREE.BufferGeometry(),
      new THREE.MeshBasicMaterial());
    m.name = `pneu${i}`;
    raizVazia.add(m);
  }
  check('pneu sem geometria nao mede contato',
    (() => { try { measureWheelContacts(raizVazia); return false; }
      catch { return true; } })());
  const raiz = new THREE.Group();
  for (const [x, z] of [[-1, 2], [1, 2], [-1, -2], [1, -2]]) {
    const m = new THREE.Mesh(new THREE.BoxGeometry(0.4, 0.8, 0.4),
      new THREE.MeshBasicMaterial());
    m.name = 'pneu';
    m.position.set(x, 0.4, z);
    raiz.add(m);
  }
  const medidos = measureWheelContacts(raiz);
  check('pneus reais medem 4 contatos finitos', medidos.length === 4
    && medidos.every((p) => [p.x, p.y, p.z].every(Number.isFinite)));
  // Contato plain {x,y,z} apoia (sem exigir Vector3.clone); destino
  // quebrado/congelado e lista esparsa/gigante reprovam sem lancar e
  // sem mutar position.y pela metade.
  const plain = tentar(frente, [
    { x: -1, y: 0, z: 2 }, { x: 1, y: 0, z: 2 },
    { x: -1, y: 0, z: -2 }, { x: 1, y: 0, z: -2 }]);
  check('contato plain apoia', plain.ok && plain.p.y === 10);
  const pQuebrado = new THREE.Vector3(1, 2, 3);
  check('quaternion sem copy reprova intacto',
    groundVehicle(pQuebrado, {}, frente, bons) === false
    && pQuebrado.y === 2);
  const pCongelado = Object.freeze(new THREE.Vector3(1, 2, 3));
  check('position congelada reprova sem lancar',
    groundVehicle(pCongelado, new THREE.Quaternion(), frente, bons)
      === false && pCongelado.y === 2);
  const esparso = tentar(frente,
    [c(-1, 2), , c(1, -2), c(-1, -2), c(1, 2)]);
  check('contatos esparsos sem apoio e intacto',
    !esparso.ok && esparso.intacto);
  const gigante = tentar(frente,
    Array.from({ length: 100000 }, (_, i) => bons[i % 4]));
  check('contatos gigantes sem apoio e intacto (sem estourar pilha)',
    !gigante.ok && gigante.intacto);
  // Degrau de costura/borda entre eixos (10 m): sem o clampRad SSOT
  // do nucleo do dirigivel o onibus apoiava a 86-89 graus declarado
  // supported; inclinacao fica no teto de 0,35 rad e ladeira real
  // de 15 graus segue exata.
  const inclinacao = (q) => Math.acos(Math.min(1, Math.max(-1,
    new THREE.Vector3(0, 1, 0).applyQuaternion(q).y)));
  configureGroundSurface({ sample: (x, z) => (z > 3 ? 20 : 10) });
  const degrauPitch = tentar(frente, bons);
  check('degrau pitch clampado no clampRad',
    degrauPitch.ok && inclinacao(degrauPitch.q) <= 0.35 + 1e-6);
  configureGroundSurface({ sample: (x) => (x > 1 ? 20 : 10) });
  const degrauRoll = tentar(frente, bons);
  check('degrau roll clampado no clampRad',
    degrauRoll.ok && inclinacao(degrauRoll.q) <= 0.35 + 1e-6);
  configureGroundSurface({
    sample: (x, z) => 10 + (z - 3) * Math.tan(15 * Math.PI / 180) });
  const ladeira = tentar(frente, bons);
  check('ladeira real 15 graus segue exata',
    ladeira.ok && perto(inclinacao(ladeira.q), 15 * Math.PI / 180, 0.01)
    && perto(ladeira.p.y, 10, 0.02));
  configureGroundSurface({ sample: () => altura });
  // Getter hostil/mutante no adaptador: contato/posicao/heading/
  // quaternion crus derrubavam o grounding do trafego com o erro
  // cru, e o mutante era relido 8x entre validar e amostrar.
  const boom = () => { throw new Error('boom'); };
  const contatoHostil = tentar(frente,
    [{ get x() { boom(); }, y: 0, z: 2 }, ...bons.slice(1)]);
  check('contato hostil sem apoio e intacto',
    !contatoHostil.ok && contatoHostil.intacto);
  let leiturasContato = 0;
  const contatoMutante = tentar(frente, [
    { get x() { return leiturasContato++ ? 1e308 : -1; }, y: 0, z: 2 },
    ...bons.slice(1)]);
  check('contato mutante lido 1x apoia no validado',
    contatoMutante.ok && contatoMutante.p.y === 10
    && leiturasContato === 1);
  check('posicao hostil sem apoio sem lancar',
    groundVehicle({ get x() { boom(); }, y: 2, z: 3 },
      new THREE.Quaternion(), frente, bons) === false);
  let leiturasRumo = 0;
  const rumoMutante = tentar(
    { get x() { return leiturasRumo++ ? 1e308 : 0; }, z: 1 }, bons);
  check('heading mutante lido 1x apoia no validado',
    rumoMutante.ok && rumoMutante.p.y === 10 && leiturasRumo === 1);
  check('quaternion copy hostil sem apoio sem lancar',
    groundVehicle(new THREE.Vector3(1, 2, 3),
      { get copy() { boom(); } }, frente, bons) === false);
  // Nome Symbol/hostil de mesh derrubava a medicao na RegExp;
  // mesh ilegivel vale ausente e o erro segue o declarado.
  const raizNomeQuebrado = new THREE.Group();
  const meshSymbol = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1),
    new THREE.MeshBasicMaterial());
  meshSymbol.name = Symbol('pneu');
  raizNomeQuebrado.add(meshSymbol);
  check('nome Symbol/hostil mede sem lancar erro cru',
    (() => { try { measureWheelContacts(raizNomeQuebrado); return false; }
      catch (e) { return /Pneus ausentes/.test(e.message); } })()
    && (() => { try { measureWheelContacts(null); return false; }
      catch (e) { return /Pneus ausentes/.test(e.message); } })());
}
// Opcoes null: plano declarado/sem apoio, nao TypeError opaco.
{
  const r = apoiarVeiculo(null);
  check('apoiarVeiculo null plano declarado',
    r.apoiosValidos === 0 && r.pitch === 0 && r.roll === 0);
  check('posicoesApoio null/invalido sem apoio provado',
    posicoesApoio(null).length === 0
    && posicoesApoio({ x: 0, z: 0, heading: NaN, distanciaEixos: 2.7,
      largura: 2 }).length === 0
    && posicoesApoio({ ...base }).length === 4);
}
// Getter hostil/mutante na fronteira: desestruturacao/spread crus
// derrubavam posicoes/apoiar (inclusive chave desconhecida de
// parametros) e o snapshot validava um yVisual e publicava 1e308.
{
  const boom = () => { throw new Error('boom'); };
  check('posicoes x hostil sem apoio provado',
    posicoesApoio({ get x() { boom(); }, z: 0, heading: 0,
      distanciaEixos: 2.7, largura: 2 }).length === 0);
  const rParam = apoiarVeiculo({ ...base, sampleGround: () => 10,
    parametros: { get desconhecido() { boom(); },
      get clampRad() { boom(); } } });
  check('parametro hostil/desconhecido cai no padrao com sao ao lado',
    rParam.apoiosValidos === 4 && rParam.yVisual === 10
    && rParam.pitch === 0);
  let leituras = 0;
  const alvoMutante = { get yVisual() { return leituras++ ? 1e308 : 11; },
    pitch: 0.2, roll: 0, apoiosValidos: 4, alturas: [11, 11, 11, 11] };
  const sMut = suavizarGrounding(null, alvoMutante, 0);
  check('alvo mutante lido 1x publica o validado',
    sMut.yVisual === 11 && leituras === 1);
  const altHostil = [11, 11, 11, 11];
  Object.defineProperty(altHostil, '1', { get() { boom(); } });
  const sAlt = suavizarGrounding(null,
    { yVisual: 11, pitch: 0, roll: 0, apoiosValidos: 4,
      alturas: altHostil }, 0);
  check('altura hostil vale null sem apagar as sas',
    JSON.stringify(sAlt.alturas) === JSON.stringify([11, null, 11, 11]));
  const revogado = Proxy.revocable([], {});
  revogado.revoke();
  const sRev = suavizarGrounding(null,
    { yVisual: 11, pitch: 0, roll: 0, apoiosValidos: 4,
      alturas: revogado.proxy }, 0);
  check('alturas revogadas valem vazias sem lancar',
    sRev.yVisual === 11 && sRev.alturas.length === 0);
}
console.log(`test-veiculo-grounding: ${n} OK`);
