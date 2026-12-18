// Recorte da cidade visual sob a rede autoral: sensível a altura e inclinação.
// Uso: node scripts/test-recorte-altura.mjs
import {criarCoberturaExata, recortarTrianguloExato, RECORTE} from '../src/authoredStreets.js';

let falhas = 0;
const ok = (cond, msg) => { if (!cond) { falhas++; console.error('FALHA:', msg); } else console.log('ok   ', msg); };
const area = t => Math.abs((t[1][0] - t[0][0]) * (t[2][2] - t[0][2]) - (t[1][2] - t[0][2]) * (t[2][0] - t[0][0])) / 2;
const areaDe = lista => lista.reduce((a, t) => a + area(t), 0);

// cobertura: quadrado 20x20 m, y = 0 (dois triângulos)
const doc = {meshes: [{layer: 'collision', collision: 'ground',
  positions: [0, 0, 0, 20, 0, 0, 20, 0, 20, 0, 0, 20], indices: [0, 1, 2, 0, 2, 3]}]};
const cob = criarCoberturaExata(doc);
const T = (...v) => [[v[0], v[1], v[2]], [v[3], v[4], v[5]], [v[6], v[7], v[8]]];

// 1) terreno na mesma cota: recortado por inteiro
let r = recortarTrianguloExato(T(2, 0, 2, 8, 0, 2, 2, 0, 8), cob);
ok(r !== null && areaDe(r) < 1e-6, 'terreno na cota da pista é apagado');

// 2) terreno a +1,5 m (cota próxima, dentro da faixa): apagado
r = recortarTrianguloExato(T(2, 1.5, 2, 8, 1.5, 2, 2, 1.5, 8), cob);
ok(r !== null && areaDe(r) < 1e-6, 'terreno 1,5 m acima (corte) é apagado');

// 3) face de escarpa (vertical) sobre a cobertura: NÃO é recortada
r = recortarTrianguloExato(T(5, 0, 5, 12, 0, 5, 5, 30, 5.02), cob);
ok(r === null, 'face de escarpa (~90 graus) fica intacta');

// 4) terreno plano muito acima (> acima_m): fica
r = recortarTrianguloExato(T(2, RECORTE.acima_m + 3, 2, 8, RECORTE.acima_m + 3, 2, 2, RECORTE.acima_m + 3, 8), cob);
ok(r === null, 'terreno plano bem acima da pista fica');

// 5) terreno plano muito abaixo (> abaixo_m): fica (aterro / nível inferior)
r = recortarTrianguloExato(T(2, -(RECORTE.abaixo_m + 3), 2, 8, -(RECORTE.abaixo_m + 3), 2, 2, -(RECORTE.abaixo_m + 3), 8), cob);
ok(r === null, 'terreno plano bem abaixo da pista fica');

// 6) rampa suave (30 graus) que cruza a faixa: só some a parte dentro da faixa
//    y = 0 em z=2 subindo tg(30)=0,577 por metro: passa de acima_m (5) em z ~ 10,7
const tg = Math.tan(30 * Math.PI / 180);
const tri6 = T(2, 0, 2, 12, 0, 2, 2, tg * 16, 18);    // y = tg*(z-2)
r = recortarTrianguloExato(tri6, cob);
const a0 = area(tri6), restante = r === null ? a0 : areaDe(r);
ok(r !== null && restante > 0.05 * a0 && restante < 0.95 * a0, 'rampa que cruza a faixa: recorte parcial (resta ' + (100 * restante / a0).toFixed(0) + '% da área)');
// toda peça restante está fora da faixa de altura (acima de acima_m sobre a pista) ou fora da planta da pista
const pecasForaDaFaixa = (r || []).every(t => {
  const cx = (t[0][0] + t[1][0] + t[2][0]) / 3, cy = (t[0][1] + t[1][1] + t[2][1]) / 3, cz = (t[0][2] + t[1][2] + t[2][2]) / 3;
  const dentroPlanta = cx > 0 && cx < 20 && cz > 0 && cz < 20;
  return !dentroPlanta || cy > RECORTE.acima_m - 1e-6;
});
ok(pecasForaDaFaixa, 'nenhuma peça restante fica dentro da faixa sobre a pista');

// 7) fora da planta da cobertura: intocado
r = recortarTrianguloExato(T(40, 0, 40, 46, 0, 40, 40, 0, 46), cob);
ok(r === null, 'terreno fora da planta da pista fica intacto');

// 8) triângulo de cobertura gigante (20 km, válido no teto de 50 km):
// não itera ~100 milhões de células de 2 m na criação (travava o boot);
// vai p/ `grandes` e segue recortando dentro/fora/igual, sem célula.
const cobGrande = criarCoberturaExata({meshes: [{layer: 'collision', collision: 'ground',
  positions: [0, 0, 0, 20000, 0, 0, 0, 0, 20000], indices: [0, 1, 2]}]});
ok(cobGrande.grandes.length === 1 && cobGrande.cells.size === 0,
  'cobertura gigante vai p/ grandes, sem explodir células');
r = recortarTrianguloExato(T(10, 0, 10, 20, 0, 10, 10, 0, 20), cobGrande);
ok(r !== null && areaDe(r) < 1e-6, 'terreno dentro da cobertura gigante é apagado');
r = recortarTrianguloExato(T(30000, 0, 30000, 30010, 0, 30000, 30000, 0, 30010), cobGrande);
ok(r === null, 'terreno fora da cobertura gigante fica intacto');
r = recortarTrianguloExato(T(0, 0, 0, 20000, 0, 0, 0, 0, 20000), cobGrande);
ok(r !== null && areaDe(r) < 1e-6, 'terreno igual à cobertura gigante é apagado sem varrer células vazias');

// 9) grande + cobertura densa (caminho por células): o grande continua
// candidato em cada célula e o terreno dentro dele some.
const posDensa = [0, 0, 0, 20000, 0, 0, 0, 0, 20000], idxDensa = [0, 1, 2];
for (let i = 0; i < 100; i++) {
  const x = i % 10, z = (i / 10) | 0, b = posDensa.length / 3;
  posDensa.push(x, 0, z, x + 1, 0, z, x, 0, z + 1); idxDensa.push(b, b + 1, b + 2);
}
const cobDensa = criarCoberturaExata({meshes: [{layer: 'collision', collision: 'ground',
  positions: posDensa, indices: idxDensa}]});
r = recortarTrianguloExato(T(2, 0, 2, 8, 0, 2, 2, 0, 8), cobDensa);
ok(cobDensa.grandes.length === 1 && r !== null && areaDe(r) < 1e-6,
  'grande segue candidato no caminho denso por células');

console.log(falhas ? falhas + ' falha(s)' : 'OK: recorte sensível a altura e inclinação');
process.exit(falhas ? 1 : 0);
