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

SCHEMA = "boas/crossing-control-decision-v1"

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
        "location_verified": bool(location_verified),
        "fidelity_claim": bool(fidelity_claim),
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
    cls = (classification or "").strip() or None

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
    - decisão nunca aprova (``approved`` da decisão é False).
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
    ped_phase = crossing.get("ped_phase_min_s")
    if ctype in SIGNALIZED_TYPES:
        if not control.get("signal_group"):
            erros.append("semaforizada sem signal_group")
        if not isinstance(ped_phase, (int, float)) or ped_phase <= 0:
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
    if control.get("fidelity_claim") and ctype not in VERIFIED_TYPES:
        erros.append("fidelity_claim sem evidência verificada")
    if control.get("location_verified") and ctype not in VERIFIED_TYPES:
        erros.append("location_verified sem tipo verificado")
    if control.get("approved") is not False:
        erros.append("decisão de controle não aprova a travessia")
    return erros
