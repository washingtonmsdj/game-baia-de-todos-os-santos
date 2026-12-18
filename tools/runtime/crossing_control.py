#!/usr/bin/env python3
"""Decisão de controle de travessia — contrato engine-neutro.

``boas/crossing-control-decision-v1``

O problema que este módulo fecha: ``signal_group=null`` sozinho é
ambíguo. Pode significar "não semaforizada", "ainda não conferido" ou
"gerador esqueceu". NPC/runtime não pode adivinhar: cada travessia
declarada carrega uma decisão explícita de controle, separando três
coisas que não se misturam:

1. **fato da cidade** (``fidelity_claim``) — só com evidência externa
   aceita (nó OSM de semáforo, tag explícita de travessia sem
   semáforo, ou registro de campo datado);
2. **regra de gameplay** (``npc_rule``/``vehicle_rule``) — o que o
   NPC e o carro fazem hoje, mesmo com o dado candidato;
3. **aprovação** (``approved``) — segue ``False`` até o gate do
   projeto; decisão de controle não aprova geometria nem suporte.

Tipos de controle:

- ``signalized_verified``: semáforo provado; NPC espera a fase ped.
- ``signalized_adaptation_candidate``: adaptação declarada
  (``ADAPT_LOCAL``) — a fase ped existe para o jogo ser seguro e
  jogável, mas **não** afirma que o semáforo real existe ali.
  ``location_verified=false``, ``fidelity_claim=false``.
- ``unsignalized_verified``: ausência de semáforo provada por tag
  explícita/campo; NPC usa aceitação de brecha (gap acceptance).
- ``unsignalized_candidate``: travessia declarada em braço de
  cruzamento sem grupo de sinal — tratada como não semaforizada para
  gameplay (brecha + preferência a quem já está na faixa), sem
  afirmar que a faixa real existe nem que não há semáforo.
- ``unsignalized_candidate`` também nasce de ``AUTHORED_ARM_MOUTH``
  (boca de braço da rede autoral, tarefa 8 da onda 2): a geometria
  declara, não uma pessoa — proveniência distinta de
  ``CANDIDATE_JUNCTION_ARM`` no dado, mesmo gameplay.
- ``unknown_fail_closed``: classificação/grupo contraditórios ou
  ausentes. NPC **não atravessa** (rota bloqueada declarada); nunca
  vira "não semaforizada" por omissão.

Reclassificação: evidência aceita de presença promove adaptação a
``signalized_verified``; evidência aceita de ausência (varredura OSM
completa do entorno sem nó de semáforo, ou campo) rebaixa a
adaptação a ``unsignalized_candidate``/``unsignalized_verified`` e a
fase ped deixa de ser regra — decisão registrada no dado, não edição
silenciosa de JSON.
"""
from __future__ import annotations

import math

SCHEMA = "boas/crossing-control-decision-v1"

# ---------------------------------------------------------------- timing
# Dono único do timing pedonal (onda 2, tarefa 8): sidewalk_network,
# signal_nodes e authored_streets importam daqui; nenhum recalcula por
# conta. Antes havia três números para a mesma travessia da Chile
# (13 s / 12 s / 10,33 s) por duas divergências: comprimento (cantos da
# calçada × pontos declarados do slice × endpoints do nav autoral) e
# fórmula (1,0 m/s com teto × 1,2 m/s contínuo).
#
# Fórmula: velocidade ped de projeto 1,2 m/s + folga 2 s (a que o gate
# de signal_nodes já usava para ped_minimum_s), ped_phase_min_s com
# teto inteiro. Brecha de gap_acceptance mantida como calibrada em
# 2026-12-15 (metade da travessia a 1,35 m/s + 2 s, A/B registrado em
# sidewalk_network.py) — não recalibrar sem novo A/B.
#
# Comprimento canônico de uma travessia declarada = distância entre os
# pontos declarados da origem (ex.: urban_slice.crossing.points da
# Chile, 10,0 m), gravada em ``timing_length_m`` quando difere do
# comprimento da aresta em cada grafo (``length_m``: cantos da calçada
# 10,239 m; endpoints do nav autoral 9,2 m). Usar os endpoints do nav
# como canônico criaria dependência circular (a rede de calçada é
# entrada do gerador autoral) e subestimaria a fase para o grafo da
# calçada; o comprimento declarado é a fonte da identidade da
# travessia e o timing resultante (11 s) cobre os três grafos com a
# fase vigente de 12 s. Decisão registrada na tarefa 8 da onda 2;
# confirmar com Ordax (D-A) se o canônico deve ser outro.
PED_SPEED_MPS = 1.2
PED_CLEARANCE_S = 2.0
GAP_DIVISOR_MPS = 2.7  # metade da travessia a 1,35 m/s
ESPERA_OBSERVACAO_S = 1  # observação no meio-fio (gap_acceptance)


def timing_travessia(length_m, *, sinalizada):
    """Timing pedonal único a partir do comprimento canônico.

    Retorna ``crossing_time_min_s`` (fase mínima se sinalizada, brecha
    mínima se não), ``ped_phase_min_s`` (só sinalizada; ``None`` nas
    demais, regra do validador) e ``ped_minimum_s`` contínuo
    (``length/1,2 + 2``, o mínimo que a fase vigente precisa cobrir).
    """
    if (not isinstance(length_m, (int, float))
            or isinstance(length_m, bool)
            or not math.isfinite(length_m) or length_m <= 0):
        raise ValueError(
            f"timing_travessia: length_m positivo finito é obrigatório, "
            f"veio {length_m!r}")
    ped_minimum_s = length_m / PED_SPEED_MPS + PED_CLEARANCE_S
    # Só booleano de verdade sinaliza: "false" (família URL/save) é
    # truthy e gerava fase ped de travessia declarada não semaforizada.
    if sinalizada is True:
        ped_phase_min_s = math.ceil(ped_minimum_s)
        return {"crossing_time_min_s": ped_phase_min_s,
                "ped_phase_min_s": ped_phase_min_s,
                "ped_minimum_s": ped_minimum_s,
                "espera_observacao_s": None}
    return {"crossing_time_min_s": math.ceil(length_m / GAP_DIVISOR_MPS) + 2,
            "ped_phase_min_s": None,
            "ped_minimum_s": ped_minimum_s,
            "espera_observacao_s": ESPERA_OBSERVACAO_S}

SIGNALIZED_VERIFIED = "signalized_verified"
SIGNALIZED_ADAPTATION = "signalized_adaptation_candidate"
UNSIGNALIZED_VERIFIED = "unsignalized_verified"
UNSIGNALIZED_CANDIDATE = "unsignalized_candidate"
UNKNOWN_FAIL_CLOSED = "unknown_fail_closed"

SIGNALIZED_TYPES = {SIGNALIZED_VERIFIED, SIGNALIZED_ADAPTATION}
UNSIGNALIZED_TYPES = {UNSIGNALIZED_VERIFIED, UNSIGNALIZED_CANDIDATE}
VERIFIED_TYPES = {SIGNALIZED_VERIFIED, UNSIGNALIZED_VERIFIED}

# Classificações de origem que já declaram ausência de semáforo com
# evidência (tag OSM explícita ou campo). "CANDIDATE_JUNCTION_ARM"
# NÃO entra: é declaração do gerador, não evidência da cidade.
UNSIGNALIZED_EVIDENCE_CLASSIFICATIONS = {
    "UNSIGNALIZED_VERIFIED",
    "OSM_CROSSING_UNCONTROLLED",
    "FIELD_UNSIGNALIZED",
}
SIGNALIZED_EVIDENCE_CLASSIFICATIONS = {
    "SIGNALIZED_VERIFIED",
    "OSM_TRAFFIC_SIGNALS",
    "FIELD_SIGNALIZED",
}


def _decision(control_type, *, signal_group, location_verified,
              fidelity_claim, npc_rule, vehicle_rule, evidence_required,
              reason):
    return {
        "schema": SCHEMA,
        "control_type": control_type,
        "signal_group": signal_group,
        "location_verified": location_verified is True,
        "fidelity_claim": fidelity_claim is True,
        "npc_rule": npc_rule,
        "vehicle_rule": vehicle_rule,
        "evidence_required": evidence_required,
        "reason": reason,
        "approved": False,
    }


def decide_crossing_control(classification=None, signal_group=None,
                            *, location_verified=False):
    """Decide o controle a partir da classificação de origem.

    Puro, sem I/O. Contradição (ex.: classificação de travessia sem
    semáforo com ``signal_group`` presente) não levanta exceção nem
    escolhe um lado: cai em ``unknown_fail_closed`` com o motivo.
    """
    # Fronteira de dado: classificação/grupo não-texto e
    # location_verified coagido ("false"/1) não são evidência.
    # Antes, location_verified="false" (truthy) promovia qualquer
    # travessia com grupo a signalized_verified com fidelity_claim,
    # classificação não-texto lançava AttributeError e grupo
    # numérico/lista era gravado como grupo verificado (sonda 18/12).
    cls = classification.strip() if isinstance(classification, str) else None
    cls = cls or None
    if signal_group is not None and not (
            isinstance(signal_group, str) and signal_group.strip()):
        return _unknown(
            f"signal_group inválido (esperado texto não vazio ou null): "
            f"{signal_group!r}")
    signal_group = signal_group.strip() if signal_group else None
    location_verified = location_verified is True

    if cls in UNSIGNALIZED_EVIDENCE_CLASSIFICATIONS:
        if signal_group:
            return _unknown(
                f"classificação {cls} (sem semáforo) contradiz "
                f"signal_group={signal_group!r}")
        return _decision(
            UNSIGNALIZED_VERIFIED, signal_group=None,
            location_verified=True, fidelity_claim=True,
            npc_rule="gap_acceptance",
            vehicle_rule="yield_to_pedestrian_in_crossing",
            evidence_required=None,
            reason=f"ausência de semáforo provada pela origem ({cls})")

    if cls in SIGNALIZED_EVIDENCE_CLASSIFICATIONS or location_verified:
        if not signal_group:
            return _unknown(
                "semáforo verificado sem signal_group: fase ped "
                "indefinida, não atravessar por omissão")
        return _decision(
            SIGNALIZED_VERIFIED, signal_group=signal_group,
            location_verified=True, fidelity_claim=True,
            npc_rule="wait_signal_phase",
            vehicle_rule="signal_phase",
            evidence_required=None,
            reason="localização semafórica verificada por evidência externa")

    if cls == "ADAPT_LOCAL":
        if not signal_group:
            return _unknown(
                "ADAPT_LOCAL sem signal_group: adaptação sem fase "
                "declarada é ambígua")
        return _decision(
            SIGNALIZED_ADAPTATION, signal_group=signal_group,
            location_verified=False, fidelity_claim=False,
            npc_rule="wait_signal_phase",
            vehicle_rule="signal_phase",
            evidence_required=(
                "nó OSM highway=traffic_signals/crossing=traffic_signals "
                "a <=25 m do centro, registro de campo datado, ou "
                "varredura completa do entorno provando ausência "
                "(reclassifica para não semaforizada)"),
            reason=(
                "fase ped é adaptação declarada de gameplay "
                "(ADAPT_LOCAL); não afirma semáforo real no ponto"))

    if cls == "AUTHORED_ARM_MOUTH":
        # Boca de braço/stub/reparo da rede autoral: ninguém declarou a
        # travessia — quem declara é a geometria da rede (calçadas dos
        # dois lados da pista). Mesmo gameplay do braço candidato
        # (brecha + cedência), proveniência distinta e honesta:
        # marking=unmarked no dado, fidelity_claim=false. Bloquear por
        # omissão derrubaria a maior componente pedonal de 99,56%
        # para 2,9% (medido na prep da tarefa 8); exclusão é pontual
        # e justificada (do_not_cross com motivo), nunca em massa.
        if signal_group:
            return _unknown(
                f"boca de braço autoral com signal_group={signal_group!r} "
                "sem evidência de semáforo")
        return _decision(
            UNSIGNALIZED_CANDIDATE, signal_group=None,
            location_verified=False, fidelity_claim=False,
            npc_rule="gap_acceptance",
            vehicle_rule="yield_to_pedestrian_in_crossing",
            evidence_required=(
                "conferir faixa/semáforo real no braço (OSM/campo); "
                "se houver semáforo ou faixa, reclassificar com evidência"),
            reason=(
                "boca de braço da rede autoral sem travessia no dado de "
                "controle: gameplay não semaforizado candidato declarado "
                "pela geometria, sem afirmar faixa real nem ausência de "
                "semáforo"))

    if cls == "CANDIDATE_JUNCTION_ARM":
        if signal_group:
            return _unknown(
                f"braço candidato com signal_group={signal_group!r} "
                "sem evidência de semáforo")
        return _decision(
            UNSIGNALIZED_CANDIDATE, signal_group=None,
            location_verified=False, fidelity_claim=False,
            npc_rule="gap_acceptance",
            vehicle_rule="yield_to_pedestrian_in_crossing",
            evidence_required=(
                "conferir faixa/semáforo real no braço (OSM/campo); "
                "se houver semáforo, reclassificar com evidência"),
            reason=(
                "travessia declarada em braço de cruzamento sem grupo "
                "de sinal: gameplay não semaforizado candidato, sem "
                "afirmar faixa real nem ausência de semáforo"))

    return _unknown(
        f"classificação de controle ausente ou desconhecida: {cls!r} "
        f"(signal_group={signal_group!r})")


def _unknown(reason):
    return _decision(
        UNKNOWN_FAIL_CLOSED, signal_group=None,
        location_verified=False, fidelity_claim=False,
        npc_rule="do_not_cross",
        vehicle_rule="unchanged",
        evidence_required="classificar o controle com evidência ou adaptação declarada",
        reason=reason)


def validate_crossing_control(crossing):
    """Valida uma travessia declarada contra a decisão embutida.

    Retorna lista de erros (vazia = ok). Regras duras:
    - decisão presente e do schema certo;
    - ``signal_group`` da travessia == o da decisão;
    - semaforizada exige ``ped_phase_min_s`` positivo;
    - não semaforizada/desconhecida **não** carrega fase ped
      (``ped_phase_min_s`` ausente ou null) — tempo de travessia vai
      em ``crossing_time_min_s``;
    - ``fidelity_claim``/``location_verified`` só em tipo verificado;
    - decisão nunca aprova (``approved`` da decisão é False);
    - quando presentes, ``length_m``/``width_m`` positivos e timing
      coerente com ``timing_travessia()`` sobre o comprimento
      canônico (``timing_length_m`` se declarado, senão ``length_m``)
      — timing adulterado ou de fórmula antiga reprova nomeando o
      campo. Travessia ``do_not_cross`` não carrega timing de brecha
      nem de fase (``crossing_time_min_s`` ausente/null ou o da
      fórmula, nunca um número inventado).
    """
    erros = []
    control = crossing.get("control") or {}
    if control.get("schema") != SCHEMA:
        return [f"control.schema ausente ou errado: {control.get('schema')!r}"]
    ctype = control.get("control_type")
    if ctype not in SIGNALIZED_TYPES | UNSIGNALIZED_TYPES | {UNKNOWN_FAIL_CLOSED}:
        erros.append(f"control_type desconhecido: {ctype!r}")
    if crossing.get("signal_group") != control.get("signal_group"):
        erros.append(
            f"signal_group diverge: travessia={crossing.get('signal_group')!r} "
            f"decisão={control.get('signal_group')!r}")
    grupo = control.get("signal_group")
    if grupo is not None and not (isinstance(grupo, str) and grupo.strip()):
        erros.append(f"signal_group inválido (texto não vazio ou null): {grupo!r}")
    ped_phase = crossing.get("ped_phase_min_s")
    if ctype in SIGNALIZED_TYPES:
        if not control.get("signal_group"):
            erros.append("semaforizada sem signal_group")
        if (not isinstance(ped_phase, (int, float))
                or isinstance(ped_phase, bool) or ped_phase <= 0):
            erros.append("semaforizada sem ped_phase_min_s positivo")
        if control.get("npc_rule") != "wait_signal_phase":
            erros.append("semaforizada deve esperar a fase ped")
    else:
        if ped_phase is not None:
            erros.append(
                "não semaforizada/desconhecida não carrega ped_phase_min_s "
                f"(veio {ped_phase!r}); use crossing_time_min_s")
        if control.get("signal_group"):
            erros.append("não semaforizada/desconhecida com signal_group")
    if ctype in UNSIGNALIZED_TYPES and control.get("npc_rule") != "gap_acceptance":
        erros.append("não semaforizada deve usar gap_acceptance")
    if ctype == UNKNOWN_FAIL_CLOSED and control.get("npc_rule") != "do_not_cross":
        erros.append("desconhecida deve ser fail-closed (do_not_cross)")
    # Booleano estrito: 0/"false" no dado não é o false do contrato
    # (o runtime lê === true/false); coagido reprova nomeado em vez
    # de passar como desligado — ou, truthy, como verificado.
    for campo in ("fidelity_claim", "location_verified"):
        if not isinstance(control.get(campo), bool):
            erros.append(f"{campo} deve ser booleano, veio {control.get(campo)!r}")
    if control.get("fidelity_claim") is True and ctype not in VERIFIED_TYPES:
        erros.append("fidelity_claim sem evidência verificada")
    if control.get("location_verified") is True and ctype not in VERIFIED_TYPES:
        erros.append("location_verified sem tipo verificado")
    if control.get("approved") is not False:
        erros.append("decisão de controle não aprova a travessia")
    for campo in ("length_m", "width_m", "timing_length_m"):
        valor = crossing.get(campo)
        if valor is not None and (not isinstance(valor, (int, float))
                                  or isinstance(valor, bool)
                                  or not math.isfinite(valor)
                                  or valor <= 0):
            erros.append(f"{campo} deve ser positivo finito, veio {valor!r}")
    canonico = crossing.get("timing_length_m") or crossing.get("length_m")
    if (isinstance(canonico, (int, float))
            and not isinstance(canonico, bool) and math.isfinite(canonico)
            and canonico > 0
            and ctype in SIGNALIZED_TYPES | UNSIGNALIZED_TYPES):
        esperado = timing_travessia(
            canonico, sinalizada=ctype in SIGNALIZED_TYPES)
        if crossing.get("crossing_time_min_s") != esperado["crossing_time_min_s"]:
            erros.append(
                f"crossing_time_min_s={crossing.get('crossing_time_min_s')!r} "
                f"diverge de timing_travessia({canonico})="
                f"{esperado['crossing_time_min_s']}")
        if ped_phase != esperado["ped_phase_min_s"]:
            erros.append(
                f"ped_phase_min_s={ped_phase!r} diverge de "
                f"timing_travessia({canonico})={esperado['ped_phase_min_s']}")
        espera = crossing.get("espera_observacao_s")
        if espera is not None and espera != esperado["espera_observacao_s"]:
            erros.append(
                f"espera_observacao_s={espera!r} diverge do contrato "
                f"({esperado['espera_observacao_s']!r})")
    return erros


def validate_crossing_collection(crossings):
    """Valida um conjunto de travessias: cada uma + ids únicos.

    Retorna lista de erros nomeando a travessia (id ou índice).
    Coleção vazia é erro: rede sem travessia declarada não passa por
    omissão.
    """
    erros = []
    if not crossings:
        return ["coleção de travessias vazia"]
    vistos = {}
    for i, crossing in enumerate(crossings):
        rotulo = crossing.get("id") or crossing.get("crossing_id") or f"#{i}"
        cid = crossing.get("id")
        if cid is not None:
            if cid in vistos:
                erros.append(f"id de travessia duplicado: {cid}")
            vistos[cid] = i
        erros.extend(f"{rotulo}: {e}"
                     for e in validate_crossing_control(crossing))
    return erros
