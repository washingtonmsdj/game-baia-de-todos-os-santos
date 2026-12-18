// Contrato de travessias da rede autoral (onda 2, tarefa 8): o dado
// versionado (global.json do pacote network) é consumível SEM
// adaptação pelas funções reais do runtime — regraControleTravessia
// (npcGrafo.js) devolve regra válida para 100% das travessias e
// travessiasDeCedencia (urban.js) enxerga todas as gap_acceptance.
// Fecha o buraco do crossing_unmarked roteável sem regra: kind
// normalizado para crossing + marking=marked|unmarked.
// Headless e barato: leitura de JSON + laços, sem simulação.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {regraControleTravessia} from '../src/simulation/npcGrafo.js';
import {travessiasDeCedencia} from '../src/simulation/urban.js';

let n=0;const ok=(nome,fn)=>{fn();n++;console.log('ok',n,nome);};
const glob=JSON.parse(readFileSync(
  new URL('../public/data/authored-streets/network/global.json',
    import.meta.url),'utf8'));
const nav=glob.navigation;
const travessias=nav.edges.filter(e=>e.kind==='crossing');

ok('nenhuma crossing_unmarked sobra; toda travessia tem control',()=>{
  assert.equal(nav.edges.filter(e=>e.kind==='crossing_unmarked').length,0);
  assert.ok(travessias.length>0);
  for(const e of travessias){
    assert.ok(e.id,`travessia sem id: ${e.from}>${e.to}`);
    assert.ok(['marked','unmarked'].includes(e.marking),e.id);
    assert.equal(e.control?.schema,'boas/crossing-control-decision-v1',e.id);
    assert.equal(e.approved,false,e.id);
    assert.equal(e.control.approved,false,e.id);
    assert.ok(Array.isArray(e.conflict_lane_ids),e.id);
  }
  assert.equal(new Set(travessias.map(e=>e.id)).size,travessias.length);
  assert.equal(glob.crossing_gates.crossings_without_control,0);
  assert.equal(glob.approved,false);
});

ok('regraControleTravessia válida para 100%; nenhuma roteável sem regra',()=>{
  const regras={};
  for(const e of travessias){
    const r=regraControleTravessia(e);
    assert.equal(r.valido,true,`${e.id}: ${r.motivo}`);
    assert.notEqual(r.rule,null,e.id);
    regras[r.rule]=(regras[r.rule]??0)+1;
  }
  // 1 semaforizada candidata (Chile), resto brecha ou exclusão declarada
  assert.equal(regras.wait_signal_phase,1);
  assert.equal(regras.gap_acceptance,
    glob.crossing_gates.crossings_by_control_type.unsignalized_candidate);
  assert.equal(regras.do_not_cross,
    glob.crossing_gates.crossings_by_control_type.unknown_fail_closed);
  const chile=travessias.find(e=>e.crossing_id==='slice-crossing-chile');
  assert.equal(regraControleTravessia(chile).rule,'wait_signal_phase');
  assert.equal(chile.control.location_verified,false);
  assert.equal(chile.control.fidelity_claim,false);
  assert.equal(chile.ped_phase_min_s,11);
  // exclusão sempre com motivo no control, nunca silenciosa
  for(const e of travessias.filter(
      e=>e.control.control_type==='unknown_fail_closed'))
    assert.ok(e.control.reason?.length>10,e.id);
});

ok('travessiasDeCedencia enxerga todas as gap_acceptance',()=>{
  const cedencia=travessiasDeCedencia(nav);
  const brecha=travessias.filter(
    e=>e.control.npc_rule==='gap_acceptance');
  assert.equal(cedencia.length,brecha.length);
  assert.ok(cedencia.every(c=>c.width_m>0&&c.approved===false));
});

ok('dívida viária estruturada bate com o dado',()=>{
  const road=glob.road_network;
  const pendentes=road.connectors.filter(
    c=>c.turn_restrictions==='nao_aplicadas_pendente').length;
  assert.equal(road.debt.turn_restrictions.connectors_affected,pendentes);
  assert.equal(road.debt.turn_restrictions.connectors_total,
    road.connectors.length);
  assert.equal(road.debt.lane_width.lanes,road.lanes.length);
  assert.equal(road.debt.stubs_without_lanes.count,
    road.debt.stubs_without_lanes.chain_ids.length);
});

console.log(`travessias rede autoral: ${travessias.length} com regra `+
  `(${glob.crossing_gates.crossings_excluded} excluídas com motivo, `+
  `${glob.crossing_gates.crossings_without_conflict} sem conflito)`);
