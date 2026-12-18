"""Valida contrato de vias e bloqueia promoção de tráfego sem evidência completa."""
import argparse
import json
import math
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[2]))
from tools.runtime.json_estrito import carregar_json_estrito


def _flag(errors, valor, nome):
    """Flag de aprovação/prontidão só vale booleano de verdade.

    ``"false"``/``1``/``[]`` são truthy: lidos por truthiness,
    ``approved:"false"`` declarava ``production_ready:"false"``
    (truthy) e ``traffic_ready``/``bus_ready:"false"`` contavam
    segmento declarado não-pronto como pronto, sem pendência
    (sonda 18/12). Não-booleano reprova nomeado e vale desligado.
    """
    if not isinstance(valor, bool):
        errors.append(f"{nome} não é booleano: {valor!r}")
        return False
    return valor


def validate(network):
    errors = []
    pending = []
    if not isinstance(network, dict):
        network = {}
        errors.append('rede não é objeto JSON')
    collections = {}
    for nome in ('roads', 'segments', 'issues', 'bus_routes'):
        valor = network.get(nome)
        if not isinstance(valor, list) or not all(
                isinstance(item, dict) for item in valor or []):
            errors.append(f'{nome} não é lista de objetos')
            valor = [item for item in valor if isinstance(item, dict)] \
                if isinstance(valor, list) else []
        collections[nome] = valor
    # Gate vácuo: rede sem via/segmento nenhum não tem o que aprovar;
    # sem esta régua, approved=true sobre listas vazias declarava
    # production_ready sem conferir uma única via (sonda 18/12).
    if not collections['roads']:
        errors.append('rede sem vias: nada a aprovar')
    if not collections['segments']:
        errors.append('rede sem segmentos: nada a aprovar')
    approved = _flag(errors, network.get('approved'), 'approved da rede')
    bus_policy = network.get('bus_policy')
    if not isinstance(bus_policy, dict):
        errors.append('bus_policy não é objeto')
        bus_policy = {}
    roads = {r.get('osm_way_id'): r for r in collections['roads']}
    if len(roads) != len(collections['roads']):
        errors.append('OSM way duplicada')
    edges = {e.get('id'): e for e in collections['segments']}
    if len(edges) != len(collections['segments']):
        errors.append('Segmento duplicado')
    for edge in collections['segments']:
        road = roads.get(edge.get('osm_way_id'))
        if road is None:
            errors.append(f"{edge.get('id')}: via sem fonte")
            continue
        direction = edge.get('direction_confirmed_from_source')
        if direction != road.get('direction'):
            errors.append(f"{edge['id']}: sentido diverge da fonte")
        if direction is None:
            pending.append(f"{edge['id']}: sentido sem evidência")
        lanes = edge.get('lane_preview')
        if not isinstance(lanes, list) or not all(
                isinstance(lane, dict) for lane in lanes or []):
            errors.append(f"{edge['id']}: lane_preview não é lista de objetos")
            lanes = [lane for lane in lanes if isinstance(lane, dict)] \
                if isinstance(lanes, list) else []
        for lane in lanes:
            if lane.get('direction') != direction:
                errors.append(f"{edge['id']}: faixa fora do sentido registrado")
            offset = lane.get('offset_osm_right_m')
            if isinstance(offset, bool) or not isinstance(offset, (int, float)) \
                    or not math.isfinite(offset):
                errors.append(f"{edge['id']}: offset não finito")
            index = lane.get('index_from_driver_right')
            if isinstance(index, bool) or not isinstance(index, int) or index < 1:
                errors.append(f"{edge['id']}: índice de faixa inválido")
                index = None
            bus_preferred = _flag(
                errors, lane.get('bus_preferred'),
                f"{edge['id']}: bus_preferred da faixa")
            if bus_preferred and index != 1:
                errors.append(f"{edge['id']}: preferência de ônibus fora da direita")
            if _flag(errors, lane.get('approved'),
                     f"{edge['id']}: approved da faixa"):
                errors.append(
                    f"{edge['id']}: guia candidata promovida a faixa aprovada")
        traffic_ready = _flag(
            errors, edge.get('traffic_ready'), f"{edge['id']}: traffic_ready")
        bus_ready = _flag(
            errors, edge.get('bus_ready'), f"{edge['id']}: bus_ready")
        support_issues = edge.get('support_issues')
        if not isinstance(support_issues, dict):
            errors.append(f"{edge['id']}: support_issues não é objeto")
            support_issues = {'invalido': 1}
        if traffic_ready:
            if direction is None or support_issues:
                errors.append(f"{edge['id']}: tráfego pronto com sentido/apoio pendente")
            if road.get('width_status') not in {
                    'survey_verified', 'documented_gameplay_adaptation'}:
                errors.append(f"{edge['id']}: tráfego pronto sem largura justificada")
            if road.get('lanes_allocation_status') not in {
                    'verified', 'documented_gameplay_adaptation'}:
                errors.append(
                    f"{edge['id']}: tráfego pronto sem distribuição de faixas validada")
        if bus_ready and (
                bus_policy.get('boarding_side_asset_verified') is not True
                or bus_policy.get('asset_front_axis_verified') is not True):
            errors.append(
                f"{edge['id']}: lado das portas ou eixo dianteiro do asset não conferido")
        if bus_ready and not traffic_ready:
            errors.append(f"{edge['id']}: ônibus aprovado sem tráfego aprovado")
        if not traffic_ready:
            pending.append(f"{edge['id']}: tráfego candidato")
    issue_ids = [i.get('issue_id') for i in collections['issues']]
    if len(issue_ids) != len(set(map(repr, issue_ids))):
        errors.append('IDs de falha duplicados')
    for route in collections['bus_routes']:
        route_approved = _flag(
            errors, route.get('approved'),
            f"Rota {route.get('osm_relation_id')}: approved")
        missing = []
        for nome in ('missing_member_way_ids', 'missing_stop_member_ids'):
            valor = route.get(nome)
            if not isinstance(valor, list):
                errors.append(
                    f"Rota {route.get('osm_relation_id')}: {nome} não é lista")
                valor = [nome]
            missing.extend(valor)
        if route_approved and missing:
            errors.append(
                f"Rota {route.get('osm_relation_id')} aprovada com lacunas")
        if not route_approved:
            pending.append(f"Rota {route.get('osm_relation_id')} não validada")
        runs = route.get('clipped_way_runs')
        if not isinstance(runs, list):
            errors.append(
                f"Rota {route.get('osm_relation_id')}: clipped_way_runs não é lista")
            runs = []
        for run in runs:
            if not isinstance(run, list) or not all(
                    isinstance(member, dict) for member in run):
                errors.append('Membro de itinerário não é objeto')
                continue
            order = [m.get('source_member_index') for m in run]
            if any(isinstance(i, bool) or not isinstance(i, int) for i in order):
                errors.append('Índice de membro do itinerário inválido')
            elif order != sorted(order):
                errors.append('Ordem de membros do itinerário alterada')
    return {'schema': 'boas/transport-gate-v1', 'schema_errors': errors,
            'pending_checks': len(pending),
            'contract_consistent': not errors,
            'production_ready': not errors and not pending and approved,
            'checked_ways': len(roads), 'checked_segments': len(edges),
            'status': 'error' if errors else 'needs_review' if pending else 'candidate',
            'note': 'Contrato consistente não equivale a aprovação das medidas, ruas ou rotas.'}


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--network', type=Path, required=True)
    parser.add_argument('--output', type=Path, required=True)
    parser.add_argument('--require-production-ready', action='store_true')
    args = parser.parse_args()
    try:
        # Parser estrito SSOT: chave duplicada ("approved":false,
        # depois true) fazia a última vencer no json.loads cru e o
        # gate lia aprovação que o dado revisado não declara.
        network = carregar_json_estrito(args.network.read_text(encoding='utf8'))
    except (OSError, ValueError) as exc:
        print(f'ERRO rede ilegível: {exc}', file=sys.stderr)
        raise SystemExit(1) from None
    result = validate(network)
    args.output.parent.mkdir(parents=True, exist_ok=True)
    args.output.write_text(
        json.dumps(result, ensure_ascii=False, indent=2) + '\n', encoding='utf8')
    print(json.dumps(result, ensure_ascii=False))
    raise SystemExit(
        1 if result['schema_errors']
        else 2 if args.require_production_ready and not result['production_ready']
        else 0)
