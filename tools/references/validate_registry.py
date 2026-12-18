#!/usr/bin/env python3
"""Valida o catálogo de referências do Bay of All Saints sem dependências externas."""

from __future__ import annotations

import argparse
import json
import math
import re
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[2]))
from tools.runtime.json_estrito import carregar_json_estrito

VALID_MODEL_STATUS = {"not_started", "proxy", "blockout", "modeling", "review", "approved", "needs_rework", "deprecated"}
VALID_REFERENCE_STATUS = {"missing", "partial", "sufficient", "verified"}
# Classes canônicas únicas (SSOT): docs/DATA_PROVENANCE.md define a política;
# este conjunto é a única lista executável. TEMPORARIA é classe só de mídia
# catalogada (referência controlada removível), nunca de fonte de produção.
VALID_USAGE_CLASS = {"PRODUCAO_APROVADA", "PRODUCAO_COM_ATRIBUICAO", "REFERENCIA_INTERNA", "PENDENTE_VERIFICACAO", "TEMPORARIA", "PROIBIDO_PRODUCAO"}
# Só estas classes sustentam asset/vista de produção. REFERENCIA_INTERNA,
# PENDENTE_VERIFICACAO, TEMPORARIA e PROIBIDO_PRODUCAO nunca sustentam.
PRODUCTION_MEDIA = {"PRODUCAO_APROVADA", "PRODUCAO_COM_ATRIBUICAO"}
SOURCE_REGISTRY_SCHEMA = "bay-of-all-saints/source-registry-v1"
# Espelho dos enums de view dos schemas (media inclui side/oblique_front
# de veículo; location/candidates são subconjunto de lugar).
VALID_VIEWS = {"front", "rear", "left", "right", "oblique_left", "oblique_right", "roof", "access", "street_context", "waterfront_context", "detail", "panorama", "map", "side", "oblique_front"}
VALID_CANDIDATE_STATUS = {"candidate", "accepted", "rejected", "imported"}


# Área é id do registro, nunca caminho: "../" leria manifesto fora de
# world/areas/ nos consumidores (gaps/galeria/validador). Slug único
# (SSOT), fail-closed antes de tocar o disco.
AREA_RE = re.compile(r"^[a-z0-9][a-z0-9_-]*$")


def validar_area(area: str) -> str:
    if not isinstance(area, str) or not AREA_RE.match(area):
        raise SystemExit(f"área inválida (esperado slug [a-z0-9_-]): {area!r}")
    return area


def load_json(path: Path):
    try:
        return carregar_json_estrito(path.read_text(encoding="utf-8"))
    except FileNotFoundError:
        raise ValueError(f"arquivo ausente: {path}")
    except ValueError as exc:
        raise ValueError(f"JSON inválido em {path}: {exc}") from exc


def texto_ok(valor) -> bool:
    return isinstance(valor, str) and bool(valor.strip())


def lista_textos_ok(valor, *, nao_vazia=False) -> bool:
    return (isinstance(valor, list)
            and (bool(valor) or not nao_vazia)
            and all(texto_ok(item) for item in valor))


def inteiro_ok(valor) -> bool:
    # bool é subclasse de int: priority/osm id/schema_version True
    # passavam como 1 (sonda 17/12).
    return isinstance(valor, int) and not isinstance(valor, bool)


def numero_ok(valor) -> bool:
    return (isinstance(valor, (int, float))
            and not isinstance(valor, bool) and math.isfinite(valor))


# Licença-placeholder não sustenta produção: "PENDENTE"/"unknown"/"TBD"
# é texto não vazio e passava nos dois gates (Python e JS). Idem a
# ausência de licença com outro nome — "Proprietary"/"UNLICENSED"/
# "todos os direitos reservados"/"uso interno" aprovavam produção
# (sonda 18/12): não é licença que autorize distribuir. Idem a
# licença ainda por confirmar/especificar — "a confirmar"/"to be
# confirmed"/"not specified"/"não especificada"/"indefinida"/"TBA"/
# "a verificar" aprovavam produção nos dois gates (sonda 18/12).
# Idem a que proíbe redistribuir ou só autoriza avaliação/demo:
# "Not for redistribution"/"Evaluation only"/"Trial version" não
# autorizam distribuir no jogo nem de graça, e aprovavam produção
# nos dois gates (sonda 18/12). Idem a licença ainda não concedida:
# "Permission required"/"License to be negotiated"/"sob consulta"/
# "permissão necessária" descrevem permissão a pedir, não licença
# obtida, e aprovavam produção nos dois gates (sonda 18/12).
# "no permission required" é o contrário e segue valendo.
# Idem a que proíbe obra derivada/modificação ("CC BY-ND 4.0",
# "Attribution-NoDerivatives", "modification prohibited", "sem
# obras derivadas"): o pipeline adapta o ativo e distribui a
# adaptação no jogo, exatamente o que ND veda — e aprovava
# produção sem flag para declarar a restrição (sonda 18/12).
# Idem o ativo só de prévia/comp/mockup ou proibido publicar/usar em
# produção ("Watermarked comp — preview only", "FPO", "Not for
# production use", "imagem com marca d'água, apenas prévia"): forma
# de stock/referência da avaliação/demo já fechada, aprovava produção
# e mídia utilizável nos dois gates (sonda 18/12). Negação explícita
# ("no watermark", "sem marca d'água", "watermark removed") vale.
# Idem a licença de assento/usuário único ou que veda transferir/
# sublicenciar ("Single-user license", "Non-sublicensable, non-
# transferable", "licença de usuário único, intransferível"): só
# autoriza quem adquiriu a usar o ativo, não embutir e distribuir
# a cada jogador (sonda 18/12). Permitido segue valendo.
# Idem a licença com prazo/subscrição ("Subscription license",
# "License expires 2027", "valid for one year", "licença por
# assinatura anual"): aprovava produção e mídia utilizável sem
# campo de vencimento para declarar quando a autorização acaba
# (sonda 18/12). Perpétua/sem expiração segue valendo.
# Idem a licença condicionada a território ou teto de faturamento
# ("License valid only in Brazil", "Territory: Brazil only",
# "valid while annual revenue is under USD 100,000", "licença
# válida apenas no Brasil", "faturamento de até R$ 500 mil"):
# aprovava produção e mídia utilizável sem campo de território/
# teto para declarar a condição (sonda 18/12). Mundial/sem teto
# segue valendo.
# Idem a licença copyleft/share-alike ("GPL-3.0-only", "AGPL-3.0",
# "CC BY-SA 4.0", "MPL-2.0", "obras derivadas sob a mesma
# licença"): aprovava produção e mídia utilizável sem campo
# nenhum para declarar o cumprimento (fonte oferecida, obra
# derivada sob a mesma licença) — a obrigação sumia do gate
# (sonda 18/12). Uso copyleft deliberado exige declarar o
# cumprimento no contrato. ODbL fica fora: é a licença do OSM já
# governada por atribuição/créditos, e obra produzida não herda
# a licença da base. Sem copyleft segue valendo.
# Idem a licença source-available restritiva pelo próprio nome
# ("BUSL-1.1", "Elastic License 2.0", "SSPL-1.0", "Commons
# Clause", "PolyForm Shield", "FSL-1.1"): não é open source —
# veda ou condiciona uso em produção/comercial/distribuição —
# e aprovava produção e mídia utilizável sem flag nenhuma para
# declarar a restrição (sonda 18/12). Uso deliberado exige
# declarar no contrato. Boost ("BSL-1.0"/"Boost Software
# License", permissiva) não é BUSL e segue valendo.
# Idem a licença limitada em escopo quantitativo ("Licensed for
# one project only", "Single-project", "Up to 500,000 copies",
# "Licença para até 500 mil cópias", "até 5 usuários"): aprovava
# produção e mídia utilizável sem campo nenhum para declarar o
# teto — o jogo é escalável para todos os jogadores e distribuir
# além do teto (projeto/cópias/usuários) ultrapassaria a licença
# em silêncio (sonda 18/12). Uso deliberado dentro do teto exige
# declarar o limite no contrato. Ilimitado/sem limite segue
# valendo.
# Idem a licença travada em outra engine ou que veda uso em
# jogo ("Unreal Engine only", "Only for use with RPG Maker",
# "Unity Asset Store license", "Not for use in video games",
# "uso em jogos proibido"): aprovava produção e mídia
# utilizável sem campo nenhum para declarar a trava — o jogo
# é Three.js para todos os jogadores, e ativo de outra
# engine/jogo proibido entraria em silêncio (sonda 18/12).
# Uso deliberado exige declarar a trava no contrato.
# Qualquer engine/jogos permitidos segue valendo.
# Idem a licença com royalties/participação na receita
# ("Royalty-bearing", "5% royalty on gross revenue", "Revenue
# share: 10%", "per-unit fee", "licença com royalties de 5%",
# "participação na receita"): aprovava produção e mídia
# utilizável sem campo nenhum para declarar o pagamento devido
# a cada venda — a obrigação financeira sumia do gate (sonda
# 18/12). Uso deliberado exige declarar o pagamento no
# contrato. Royalty-free/sem royalties segue valendo.
# Idem a licença revogável a qualquer tempo ou o uso sem
# licença por fair use ("Revocable license", "may be revoked
# at any time", "licença revogável", "Fair use"): aprovava
# produção e mídia utilizável sem campo nenhum para declarar
# que a autorização pode sumir depois de distribuído a todos
# os jogadores — ou que nem licença há, só defesa jurídica a
# provar caso a caso (sonda 18/12). Uso deliberado exige
# declarar no contrato. Irrevogável segue valendo.
# Idem a licença que veda streaming/transmissão ("Streaming
# prohibited", "no broadcasting", "streaming rights not
# included", "transmissão ao vivo proibida"): aprovava
# produção e mídia utilizável sem campo nenhum para declarar
# a trava — o jogo é para todos os jogadores, que transmitem
# gameplay, e ativo (sobretudo música) sem direito de
# transmissão entraria em silêncio (sonda 18/12). Uso
# deliberado exige declarar a trava no contrato. Streaming
# permitido/sem restrição segue valendo.
# Idem a licença travada em outra plataforma ("Windows only",
# "Licensed for mobile use only", "Console only", "somente
# para celular", "uso exclusivo em PC"): aprovava produção e
# mídia utilizável sem campo nenhum para declarar a trava —
# o jogo é web (Three.js) para todos os jogadores, e ativo
# de plataforma alheia entraria em silêncio (sonda 18/12). É
# o elo da trava de engine já fechada. Uso deliberado exige
# declarar a trava no contrato. Todas as plataformas/
# cross-platform segue valendo; web segue valendo, como
# Three.js na trava de engine.
# Idem a licença travada em meio/modo incompatível com jogo
# web em tempo real ("Offline use only", "Online use
# prohibited", "Print only", "Rendering only", "Arch-viz
# only", "Real-time use prohibited", "uso offline apenas",
# "somente para renderização"): aprovava produção e mídia
# utilizável sem campo nenhum para declarar a trava — ativo
# só de mídia impressa/render/archviz ou vedado online/tempo
# real entraria no jogo distribuído a todos em silêncio
# (sonda 18/12). É o elo da trava de plataforma/engine. Uso
# deliberado exige declarar a trava no contrato. Online/
# tempo real permitidos segue valendo.
# Idem a licença que exige licença estendida/adicional/separada
# para o uso pretendido ("Extended license required for games",
# "Game license sold separately", "Interactive use requires
# extended license", "licença adicional exigida para uso
# interativo"): a licença registrada não cobre o jogo — falta
# adquirir a outra — e aprovava produção e mídia utilizável
# sem campo nenhum para declarar a aquisição pendente (sonda
# 18/12). É o elo da permissão ainda por obter já fechada. Uso
# deliberado exige declarar a licença adquirida no contrato.
# Estendida incluída/sem licença adicional segue valendo.
# Idem a licença que só autoriza o ativo incorporado ao produto
# final e veda uso/distribuição avulsa ou extraível ("Not for
# standalone use", "End product only", "Assets must not be
# extractable", "uso avulso proibido", "somente produto
# final"): aprovava produção e mídia utilizável sem campo
# nenhum para declarar como o ativo fica incorporado/protegido
# — no jogo web distribuído a todos os jogadores, arquivos do
# pacote são acessíveis e a trava sumia do gate (sonda 18/12).
# Uso deliberado exige declarar a incorporação no contrato.
# Uso avulso permitido/sem restrição segue valendo.
# Idem a licença restrita por elegibilidade do licenciado
# ("Students only", "Indie developers only", "Small teams
# only", "somente para estudantes", "licença estudantil"):
# aprovava produção e mídia utilizável sem campo nenhum para
# declarar quem pode licenciar — jogo para todos os
# jogadores, com equipe/faturamento crescendo, pode sair da
# elegibilidade e a trava sumia do gate (sonda 18/12). É o
# elo do teto quantitativo/território já fechados. Uso
# deliberado exige declarar a elegibilidade no contrato.
# Estudantes e profissionais/qualquer tamanho segue valendo.
# Idem o ativo sem liberação de direitos de terceiros
# ("Model release not obtained", "Property release required",
# "Sample clearance required", "uncleared samples",
# "autorização de imagem não obtida"): a licença do arquivo
# não cobre pessoa/propriedade/sample retratado, e aprovava
# produção e mídia utilizável sem campo nenhum para declarar
# a liberação (sonda 18/12). Uso deliberado exige declarar a
# liberação obtida no contrato. Liberação obtida/samples
# liberados segue valendo.
# Idem a licença ainda dependente de aprovação ("Approval
# required before distribution", "Licensor approval required",
# "Subject to licensor approval", "aprovação do licenciante
# exigida", "uso sujeito à aprovação"): aprovava produção e
# mídia utilizável sem campo nenhum para declarar que a
# aprovação foi obtida — é o elo restante da permissão ainda
# por obter já fechada, e a trava sumia do gate (sonda
# 18/12). Uso deliberado exige declarar a aprovação obtida
# no contrato. Aprovação não exigida/obtida segue valendo.
# Idem a licença com restrição de conteúdo incompatível
# com o jogo ("No use in violent games", "Gambling use
# prohibited", "uso em jogos violentos proibido"): aprovava
# produção e mídia utilizável sem campo nenhum para declarar
# a trava — jogo de ação/crime para todos os jogadores
# (sonda 18/12). Uso deliberado exige declarar a trava no
# contrato. Conteúdo violento/apostas permitidos segue valendo.
# Idem a licença travada em outro campo de uso ("For film and
# television only", "Advertising use only", "Social media
# only", "somente para publicidade"): aprovava produção e
# mídia utilizável sem campo nenhum para declarar a trava — o
# jogo é web interativo para todos os jogadores, não filme/
# publicidade/rede social/apresentação (sonda 18/12). É o elo
# da trava de engine/plataforma/meio já fechada. Uso
# deliberado exige declarar a trava no contrato. Cinema/
# publicidade e jogos permitidos segue valendo.
# Idem a licença que veda código aberto ou só autoriza
# projeto fechado ("Not for use in open-source projects",
# "Closed-source use only", "uso em código aberto
# proibido", "somente para projeto fechado"): aprovava
# produção e mídia utilizável sem campo nenhum para
# declarar a trava — o repositório do jogo é público
# (sonda 18/12). É o elo da trava de campo/meio já
# fechada. Uso deliberado exige declarar a trava no
# contrato. Código aberto permitido segue valendo.
# Idem o ativo sem os direitos que o jogo exerce ("Sync
# license required", "Master rights not included", "public
# performance rights not granted", "direitos de
# sincronização não incluídos"): música/áudio sem sync/
# master/execução pública não pode tocar no jogo, e
# aprovava produção e mídia utilizável sem campo nenhum
# para declarar a falta (sonda 18/12). É o elo da
# liberação de direitos de terceiros já fechada. Uso
# deliberado exige declarar os direitos obtidos no
# contrato. Direitos incluídos segue valendo.
# Idem a licença genérica ou com termos externos ao
# registro ("Creative Commons license" sem variante,
# "Custom license", "Subject to EULA", "See license
# terms on our website", "licença personalizada",
# "consulte os termos no site"): o campo não diz qual
# licença vale — variante CC muda tudo (BY/NC/ND/SA) e
# termo de site/EULA pode mudar ou esconder trava — e
# aprovava produção e mídia utilizável (sonda 18/12). É
# o elo da licença ainda por especificar já fechada. Uso
# deliberado exige nomear a licença/termos no contrato.
# Variante nomeada (CC BY/CC0/Attribution) e licença
# nomeada (MIT/Apache) segue valendo.
# Idem a licença restrita a audiência adulta ("Adults
# only (18+)", "Not suitable for minors", "somente para
# adultos", "proibido para menores de 18 anos"): aprovava
# produção e mídia utilizável sem campo nenhum para
# declarar a classificação etária — o jogo é para todos
# os jogadores, e ativo só para adultos entraria em
# silêncio (sonda 18/12). Uso deliberado exige declarar
# a restrição no contrato. Todas as idades/sem restrição
# etária segue valendo.
# Idem a licença travada num modelo de monetização ("No
# microtransactions", "Free-to-play games only", "Premium
# games only", "somente para jogos gratuitos", "apenas jogos
# pagos"): aprovava produção e mídia utilizável sem campo
# nenhum para declarar o modelo do jogo — vender, ser
# gratuito ou ter microtransação/loot box pode violar a
# trava em silêncio (sonda 18/12). Uso deliberado exige
# declarar o modelo no contrato. Qualquer modelo/
# microtransação permitida segue valendo.
# Espelho de LICENCA_PLACEHOLDER em validar-licencas-build.mjs.
LICENCA_PLACEHOLDER = re.compile(
    r"pendente|pending|desconhecid|unknown|tbd|\btba\b|a definir|"
    r"to be determined|a confirmar|to be confirmed|a verificar|"
    r"em verifica|under verification|needs verification|"
    r"verification needed|aguardando|awaiting|not specified|"
    r"unspecified|n[ãa]o especificad|indefinid|undetermined|"
    r"not determined|licen[cs]e missing|missing licen[cs]e|"
    r"licen[çc]a ausente|sem informa[çc][ãa]o|"
    r"sem licen[çc]a|n[ãa]o verificad|not verified|unverified|"
    r"propriet|unlicensed|not licensed|"
    r"n[ãa]o licenciad|no licen[cs]e|see licen[cs]e in|"
    r"all rights reserved|direitos reservados|sem direitos|"
    r"uso proibido|uso interno|internal use only|"
    r"not for redistribution|"
    r"redistribution (?:is )?(?:prohibited|forbidden|not (?:allowed|permitted))|"
    r"no redistribution|do not (?:re)?distribute|"
    r"distribution (?:is )?(?:prohibited|forbidden)|"
    r"proibida a redistribui[çc][ãa]o|redistribui[çc][ãa]o proibida|"
    r"n[ãa]o redistribuir|sem (?:direito de )?redistribui[çc][ãa]o|"
    r"evaluation (?:use |licen[cs]e )?only|evaluation licen[cs]e|"
    r"for evaluation purposes only|trial (?:version|licen[cs]e|use)|"
    r"demo (?:version|only)|for review (?:purposes )?only|"
    r"somente (?:para )?avalia[çc][ãa]o|apenas (?:para )?avalia[çc][ãa]o|"
    r"vers[ãa]o de (?:demonstra[çc][ãa]o|avalia[çc][ãa]o)|"
    r"uso em demonstra[çc][ãa]o apenas|"
    r"(?<!\bno )permission (?:is )?required"
    r"(?!\s*:\s*(?:no|false)\b)|"
    r"permission must be (?:obtained|requested|sought)|"
    r"(?:ask|seek|request|obtain) (?:the )?(?:author|owner|permission)|"
    r"contact (?:the )?(?:author|owner|rights holder) "
    r"for (?:licensing|permission|use)|"
    r"(?:licen[cs]e|licensing|terms) to be (?:negotiated|agreed)|"
    r"permiss[ãa]o (?:necess[áa]ria|exigida)|"
    r"autoriza[çc][ãa]o (?:necess[áa]ria|exigida)|sob consulta|"
    r"\ba negociar\b|"
    r"(?:pedir|solicitar) (?:autoriza[çc][ãa]o|permiss[ãa]o)|"
    r"mediante (?:autoriza[çc][ãa]o|permiss[ãa]o) pr[ée]via|"
    r"(?<!\bno )(?<!\bnot )(?:licensor |author |"
    r"final (?:product )?|quality[-\s]control |"
    r"prior written )approval (?:is )?"
    r"(?:required|necessary|needed)"
    r"(?!\s*:\s*(?:no|false)\b)|"
    r"(?<!\bno )(?<!\bnot )(?<!licensor )(?<!author )"
    r"(?<!final )(?<!product )(?<!written )(?<!control )"
    r"approval (?:is )?(?:required|necessary|needed)"
    r"(?!\s*:\s*(?:no|false)\b)|"
    r"approval must be (?:obtained|requested|sought)|"
    r"(?:obtain|seek|request) (?:prior )?(?:written )?"
    r"(?:licensor |author )?approval\b|"
    r"(?<!not )subject to (?:licensor |author |final |"
    r"quality[-\s]control )?approval\b|"
    r"(?<!sem )(?<!não )(?<!nao )aprova[çc][ãa]o "
    r"(?:pr[ée]via |final )?(?:do (?:licenciante|autor) )?"
    r"(?:é )?(?:exigida|necess[áa]ria|requerida)|"
    r"(?<!não )(?<!nao )sujeit[oa] (?:à|a) "
    r"aprova[çc][ãa]o\b|"
    r"mediante aprova[çc][ãa]o pr[ée]via|"
    r"(?:obter|solicitar|pedir) aprova[çc][ãa]o\b|"
    r"\bCC[-\s]BY(?:[-\s]NC)?[-\s]ND(?:[-\s]|\b)|"
    r"Attribution(?:[-\s]NonCommercial)?[-\s]NoDerivatives|"
    r"no derivatives?\b(?!\s+required)|"
    r"derivative works? (?:are )?(?:prohibited|forbidden|"
    r"not (?:allowed|permitted))|no derivative works?|"
    r"modifications? (?:are )?(?:prohibited|forbidden|"
    r"not (?:allowed|permitted))|do not modify|"
    r"no modifications?\b(?!\s+required)|"
    r"(?:use|distribute|redistribute) (?:only )?un(?:modified|altered)|"
    r"unmodified (?:use )?only|sem obras derivadas|"
    r"obras derivadas (?:proibidas|vedadas)|"
    r"proibid[ao] a? ?(?:modifica[çc][ãa]o|altera[çc][ãa]o)|"
    r"n[ãa]o modificar|sem (?:modifica[çc][ãa]o|altera[çc][ãa]o)|"
    r"vedada a (?:modifica[çc][ãa]o|altera[çc][ãa]o)|"
    r"(?<!\bno )(?<!without )(?<!sem )watermark(?:ed)?\b"
    r"(?!\s+removed\b)(?![- ]free\b)|"
    r"(?<!sem )marca d['’]? ?[áa]gua"
    r"(?!\s+(?:removida|retirada)\b)|"
    r"\bcomp (?:image|only|use|licen[cs]e)\b|imagem (?:de )?comp\b|"
    r"for comp(?:ing)? (?:use |purposes )?only|"
    r"comping (?:only|licen[cs]e)|\bFPO\b|"
    r"for (?:position|placement) only|preview only|"
    r"for preview (?:purposes )?only|mockup (?:only|purposes)|"
    r"for mockup (?:purposes )?only|do not publish|"
    r"not for publication|"
    r"publication (?:is )?(?:prohibited|forbidden|"
    r"not (?:allowed|permitted))|not for production(?: use)?|"
    r"production use (?:is )?(?:prohibited|forbidden|"
    r"not (?:allowed|permitted))|n[ãa]o publicar|"
    r"proibida a publica[çc][ãa]o|publica[çc][ãa]o proibida|"
    r"n[ãa]o (?:usar|utilizar) em produ[çc][ãa]o|"
    r"proibid[ao] (?:o )?uso em produ[çc][ãa]o|"
    r"uso em produ[çc][ãa]o proibido|"
    r"(?:somente|apenas|s[óo]) (?:para )?"
    r"(?:pr[ée]via|posicionamento|layout|mockup|maquete)|"
    r"pr[ée]via (?:apenas|somente)|vers[ãa]o de pr[ée]via|"
    r"single[-\s](?:user|seat)\b|one (?:named )?user only|"
    r"named user only|non[-\s]?transferable|"
    r"non[-\s]?sublicens\w*|no sublicens\w*|"
    r"sublicens\w* (?:is )?(?:prohibited|forbidden|"
    r"not (?:allowed|permitted))|"
    r"(?:transfer|sublicens\w*) (?:is )?(?:prohibited|forbidden)|"
    r"cannot be (?:transferred|sublicensed)|"
    r"(?:usu[áa]rio|assento) [úu]nico|um [úu]nico usu[áa]rio|"
    r"somente um usu[áa]rio|intransfer[íi]vel|"
    r"n[ãa]o transfer[íi]vel|n[ãa]o sublicenci[áa]vel|"
    r"sem sublicenciamento|"
    r"(?:sublicenciamento|transfer[êe]ncia) proibid[ao]|"
    r"proibid[ao] (?:sublicenciar|transferir)|"
    r"(?<!perpetual )subscription"
    r"(?![^.;]{0,40}\bperpetual\b)|"
    r"(?:annual|monthly) licen[cs]e|term[-\s]limited|"
    r"limited[-\s]term|licen[cs]e term\b|time[-\s]limited|"
    r"temporary licen[cs]e|"
    r"valid for (?:\d|one|two|three|six|twelve|"
    r"a (?:year|month)|the (?:term|subscription))|"
    r"valid (?:until|through)\b|"
    r"(?<!not )(?<!never )(?<!no )expir(?:es|ed|ing|y|ation)\b|"
    r"(?:renewal|renew) (?:is )?required|must renew|"
    r"requires renewal|"
    r"(?:licen[çc]a|plano) (?:por|de) assinatura|"
    r"assinatura (?:anual|mensal|recorrente)|"
    r"licen[çc]a (?:anual|mensal|tempor[áa]ria)|"
    r"por tempo (?:limitado|determinado)|"
    r"v[áa]lid[ao] por (?:\d|um|uma|dois|tr[êe]s|seis|doze)|"
    r"v[áa]lid[ao] at[ée](?![a-zà-ÿ])|vig[êe]ncia de\b|prazo de validade|"
    r"com prazo de\b|prazo determinado|data de vencimento|"
    r"vencimento da licen[çc]a|"
    r"(?<!não )(?<!nao )(?<!sem )(?<!nunca )"
    r"expira(?:ção|r| em)?\b|"
    r"renova[çc][ãa]o (?:necess[áa]ria|obrigat[óo]ria|exigida)|"
    r"\bterritory\s*:(?!\s*(?:worldwide\b|global\b|all countries\b|"
    r"unrestricted\b))|"
    r"\bterritorial(?:ly)? (?:limited|restricted|restriction)\b|"
    r"\blimited territory\b|"
    r"\bgeographic(?:al)?(?:ly)? "
    r"(?:limited|restricted|restriction)\b|"
    r"\b(?:valid|licensed) only in\b|\bonly valid in\b|"
    r"\bdistribution (?:is )?limited to\b|"
    r"\bterrit[óo]rio\s*:(?!\s*(?:mundial\b|global\b|todos\b|"
    r"irrestrito\b))|restri[çc][ãa]o territorial|"
    r"uso restrito ao territ[óo]rio|"
    r"limitad[ao] ao territ[óo]rio|"
    r"distribui[çc][ãa]o limitada (?:a|ao|à)\b|"
    r"v[áa]lid[ao] (?:apenas|somente|s[óo]) (?:no|na|em)\b|"
    r"(?<!no )(?<!without )revenue (?:cap|limit|ceiling)\b|"
    r"\brevenue (?:is )?"
    r"(?:below|under|up to|less than|does not exceed)\b|"
    r"\bwhile (?:your |annual )?revenue\b|"
    r"\bincome (?:cap|limit)\b|"
    r"faturamento (?:de )?at[ée](?![a-zà-ÿ])|"
    r"faturamento (?:abaixo|inferior|m[áa]ximo)\b|"
    r"(?<!sem )(?:teto|limite) de faturamento\b|"
    r"receita (?:anual )?(?:de )?at[ée](?![a-zà-ÿ])|"
    r"\b(?:AGPL|LGPL|GPL)(?:v\d|[-\s]|\b)|"
    r"GNU (?:Affero |Lesser )?General Public License|"
    r"\bGFDL\b|GNU Free Documentation License|"
    r"\bCC[-\s]BY(?:[-\s]NC)?[-\s]SA(?:[-\s]|\b)|"
    r"Attribution(?:[-\s]NonCommercial)?[-\s]ShareAlike|"
    r"(?<!\bno )(?<!non[-\s])(?<!sem )(?<!without )copyleft\b|"
    r"share[-\s]?alike\b|"
    r"\b(?:MPL|EPL|EUPL|CDDL|OSL)(?:[-\s]|\b)|"
    r"Mozilla Public License|Eclipse Public License|"
    r"European Union Public Licen[cs]e|"
    r"Common Development and Distribution License|"
    r"Open Software License|"
    r"derivative works? must be licen[cs]ed under the same "
    r"licen[cs]e|licen[cs]ed under the same licen[cs]e|"
    r"compartilha[-\s]igual|"
    r"obras derivadas sob a mesma licen[çc]a|"
    r"licenciar sob a mesma licen[çc]a|"
    r"\bBUSL(?:[-\s]|\b)|Business Source License|"
    r"Elastic License|\bSSPL(?:[-\s]|\b)|"
    r"Server Side Public License|Commons Clause|"
    r"\bPolyForm\b|Functional Source License|\bFSL-\d|"
    r"Fair Source License|Confluent Community License|"
    r"Redis Source Available License|\bRSAL(?:v\d|[-\s]|\b)|"
    r"single[-\s](?:project|title)\b|"
    r"one (?:single )?(?:project|title|game) only|"
    r"per[-\s](?:project|title)\b|"
    r"licensed for (?:a )?single (?:project|title|game)\b|"
    r"(?:up to|maximum of|max\.?|limited to|limit of|capped at) "
    r"(?:\d[\d.,]*\s*(?:k|m|million|thousand)?|one|two|three|"
    r"four|five|ten|twenty|fifty|hundred) "
    r"(?:copies|users|seats|installations|installs|devices|"
    r"impressions|downloads)\b|"
    r"(?<!no )(?<!without )"
    r"(?:copy|user|seat|installation|download) limit\b|"
    r"(?<!un)limited (?:number of )?"
    r"(?:copies|users|seats|installations)\b|"
    r"(?:projeto|t[íi]tulo) [úu]nico|"
    r"um [úu]nico (?:projeto|t[íi]tulo)|"
    r"(?:somente|apenas|s[óo]) (?:para )?um (?:projeto|t[íi]tulo)\b|"
    r"por (?:projeto|t[íi]tulo)\b|"
    r"(?:at[ée]|m[áa]ximo de|limitad[ao] a|limite de) "
    r"(?:\d[\d.,]*\s*(?:milh[õo]es|mil)?|um|uma|dois|duas|"
    r"tr[êe]s|cinco|dez|vinte|cinquenta|cem) "
    r"(?:c[óo]pias|usu[áa]rios|assentos|instala[çc][õo]es|"
    r"dispositivos|downloads|impress[õo]es)\b|"
    r"(?<!sem )limite de "
    r"(?:c[óo]pias|usu[áa]rios|assentos|instala[çc][õo]es)\b|"
    r"\b(?:unity|unreal(?: engine)?|godot|rpg maker|gamemaker|"
    r"cryengine|roblox)(?: engine)?[-\s]only\b|"
    r"\bonly (?:for )?(?:use )?(?:in|with|on) (?:the )?"
    r"(?:unity|unreal(?: engine)?|godot|rpg maker|gamemaker|"
    r"cryengine|roblox)\b|"
    r"\bfor (?:use )?(?:in|with) (?:the )?"
    r"(?:unity|unreal(?: engine)?|godot|rpg maker|gamemaker|"
    r"cryengine|roblox)(?: projects?)? only\b|"
    r"(?:somente|apenas|s[óo]|exclusivamente) "
    r"(?:para|no|na|com) (?:o |a )?"
    r"(?:unity|unreal(?: engine)?|godot|rpg maker|gamemaker|"
    r"cryengine|roblox)\b|"
    r"\b(?:unity|unreal(?: engine)?|godot|rpg maker|gamemaker) "
    r"(?:apenas|somente)\b|"
    r"unity asset store (?:licen[cs]e|eula)|"
    r"unreal(?: engine)? marketplace (?:licen[cs]e|eula)|"
    r"rpg maker rtp\b|"
    r"(?:not for|no) (?:use in )?"
    r"(?:video ?games?|games?|gaming)\b"
    r"(?!\s+restrictions?\b)|"
    r"(?:video ?games?|games?|gaming|interactive (?:media|use)) "
    r"(?:use )?(?:is )?"
    r"(?:prohibited|forbidden|not (?:allowed|permitted))|"
    r"prohibited (?:for|in) (?:video ?games?|games?)\b|"
    r"do not use in (?:video ?games?|games?)\b|"
    r"not (?:licensed|authorized|permitted) for "
    r"(?:video ?games?|games?)\b|"
    r"uso em jogos? (?:proibido|vedado|n[ãa]o permitido)|"
    r"proibid[ao] (?:o )?uso em jogos?\b|"
    r"n[ãa]o (?:usar|utilizar) em jogos?\b|"
    r"vedado para jogos?\b|"
    r"(?<!\bno )(?<!without )(?<!free of )(?<!sem )"
    r"(?<!livre de )(?<!isento de )royalt(?:y|ies)\b"
    r"(?![-\s]?free\b)|revenue[-\s]shar\w*|"
    r"share of (?:the )?(?:revenue|profits?|gross)\b|"
    r"profit[-\s]shar\w*|"
    r"per[-\s](?:unit|copy|download|installation) "
    r"(?:fee|charge|payment)\b|"
    r"participa[çc][ãa]o (?:na|de|em) "
    r"(?:receita|faturamento|lucros?)\b|"
    r"repasse de (?:receita|faturamento)\b|"
    r"(?:taxa|pagamento|valor) por "
    r"(?:c[óo]pia|unidade|download|instala[çc][ãa]o)\b|"
    r"(?<!ir)(?<!non-)(?<!non )(?<!não )(?<!nao )revocable\b|"
    r"may be revoked|can be revoked|"
    r"revocation at any time|"
    r"(?<!ir)(?<!não )(?<!nao )revog[áa]vel\b|"
    r"pode ser revogad|revoga[çc][ãa]o a qualquer|"
    r"fair[-\s]use\b|fair dealing\b|uso justo\b|"
    r"(?:streaming|broadcasting|broadcast|livestream\w*|"
    r"live[-\s]streaming) (?:is )?(?:prohibited|forbidden|"
    r"banned|not (?:allowed|permitted))|"
    r"no (?:streaming|broadcasting|livestream\w*)\b"
    r"(?!\s+restrictions?\b)|"
    r"do not (?:stream|broadcast)\b|"
    r"not for (?:streaming|broadcasting|livestream\w*)\b|"
    r"(?:streaming|broadcast\w*) rights (?:are )?"
    r"(?:not included|excluded|not granted)|"
    r"(?:streaming|transmiss[ãa]o(?: ao vivo)?) "
    r"(?:proibid[ao]|vedad[ao])|"
    r"proibid[ao] (?:o |a )?(?:streaming|transmiss[ãa]o)|"
    r"n[ãa]o transmitir\b|sem transmiss[ãa]o ao vivo\b|"
    r"direitos de transmiss[ãa]o n[ãa]o inclu[íi]dos|"
    r"\b(?:mobile|ios|android|windows|macos|mac|linux|pc|desktop|consoles?|playstation|xbox|nintendo(?: switch)?|steam|vr)"
    r"(?:\s+(?:platform|devices?|apps?|games?|use))?[-\s]only\b|"
    r"\bonly (?:for )?(?:use )?(?:in|with|on) (?:the )?"
    r"(?:mobile|ios|android|windows|macos|mac|linux|pc|"
    r"desktop|consoles?|playstation|xbox|nintendo|steam)\b|"
    r"\bexclusive(?:ly)? (?:to|for) (?:the )?"
    r"(?:mobile|ios|android|windows|macos|linux|pc|desktop|"
    r"consoles?|playstation|xbox|nintendo)\b|"
    r"\b(?:mobile|windows|android|ios|pc|desktop|consoles?) "
    r"exclusive\b|"
    r"(?:somente|apenas|s[óo]|exclusivamente) "
    r"(?:para|no|na|em|com) (?:o |a |os |as )?"
    r"(?:celular(?:es)?|smartphones?|windows|android|ios|pc|"
    r"desktop|consoles?|playstation|xbox|nintendo)\b|"
    r"uso exclusivo (?:em|no|na|para) (?:o |a )?"
    r"(?:celular|windows|android|ios|pc|desktop|consoles?)\b|"
    r"\b(?:celular|windows|android|ios|pc|consoles?) "
    r"(?:apenas|somente)\b|"
    r"\boffline(?: use)? only\b|"
    r"online use (?:is )?(?:prohibited|forbidden|"
    r"not (?:allowed|permitted))|"
    r"no online use\b(?!\s+restrictions?\b)|"
    r"not for online (?:use|distribution)\b|"
    r"online distribution (?:is )?(?:prohibited|forbidden)|"
    r"\bprint(?: media| use)? only\b|"
    r"for print (?:media|use) only\b|"
    r"\brendering only\b|"
    r"for rendering (?:purposes|use) only\b|"
    r"\barch[-\s]?viz only\b|"
    r"(?:for )?architectural visualization only\b|"
    r"\bpre[-\s]?rendered(?: use)? only\b|"
    r"real[-\s]?time use (?:is )?(?:prohibited|forbidden|"
    r"not (?:allowed|permitted))|"
    r"not for real[-\s]?time use\b|"
    r"no real[-\s]?time use\b(?!\s+restrictions?\b)|"
    r"uso offline (?:apenas|somente)\b|"
    r"(?:somente|apenas|s[óo]) (?:para )?uso offline\b|"
    r"uso online (?:proibido|vedado)\b|"
    r"proibid[ao] (?:o )?uso online\b|"
    r"(?:somente|apenas|s[óo]) (?:para )?"
    r"(?:impress[ãa]o|m[íi]dia impressa|"
    r"renderiza[çc][ãa]o|"
    r"visualiza[çc][ãa]o arquitet[ôo]nica)\b|"
    r"(?:impress[ãa]o|renderiza[çc][ãa]o) "
    r"(?:apenas|somente)\b|"
    r"uso em tempo real (?:proibido|vedado)\b|"
    r"proibid[ao] (?:o )?uso em tempo real\b|"
    r"(?<!\bno )(?<!\bnot )(?:extended|additional|separate|game) "
    r"licen[cs]e (?:is )?(?!not )(?:required|needed|necessary|"
    r"must be purchased|sold separately|"
    r"available separately)\b|"
    r"(?<!not )(?<!never )requires? (?:an? )?"
    r"(?:extended|additional|separate) licen[cs]e\b|"
    r"licen[çc]a (?:estendida|adicional|separada|extra) "
    r"(?:é )?(?!não )(?!nao )(?:necess[áa]ria|exigida|"
    r"requerida|vendida separadamente)\b|"
    r"licen[çc]a para jogos vendida separadamente\b|"
    r"(?<!não )(?<!nao )(?:requer|exige|necessita de) "
    r"licen[çc]a (?:estendida|adicional|separada|extra)\b|"
    r"standalone (?:use|redistribution|distribution|assets?|files?) "
    r"(?:is )?(?:prohibited|forbidden|not (?:allowed|permitted))|"
    r"not for standalone (?:use|redistribution|distribution)\b|"
    r"no standalone (?:use|redistribution|distribution|assets?)\b"
    r"(?!\s+restrictions?\b)|"
    r"do not (?:use|distribute|redistribute) "
    r"(?:it |them |the (?:asset|assets|content) )?standalone\b|"
    r"embedded use only|for embedded use only|"
    r"only (?:as|in) (?:an? )?(?:embedded|integrated) "
    r"(?:asset|component|part)\b|"
    r"end[-\s]products? only|for end[-\s]products? only|"
    r"only (?:in|as part of) (?:an? )?"
    r"(?:end|finished|final) product\b|"
    r"(?:assets?|files?|content) must not be "
    r"(?:extractable|extracted|separately "
    r"(?:accessible|downloadable))\b|"
    r"not (?:extractable|separately "
    r"(?:accessible|downloadable))\b|"
    r"no (?:asset )?extraction\b(?!\s+restrictions?\b)|"
    r"extraction (?:is )?(?:prohibited|forbidden|"
    r"not (?:allowed|permitted))|"
    r"(?:cannot|may not|must not) be "
    r"(?:included|distributed|redistributed|sold) (?:in|as) "
    r"(?:an? )?(?:asset packs?|asset librar(?:y|ies)|templates?|"
    r"stock (?:assets?|librar(?:y|ies))|bundles?)\b|"
    r"no asset packs?\b(?!\s+restrictions?\b)|"
    r"no asset[-\s]flipping\b|"
    r"asset[-\s]flipping (?:is )?(?:prohibited|forbidden|"
    r"not (?:allowed|permitted))|"
    r"uso avulso (?:proibido|vedado)|"
    r"proibid[ao] (?:o )?uso avulso|"
    r"distribui[çc][ãa]o avulsa (?:proibida|vedada)|"
    r"n[ãa]o (?:usar|distribuir|redistribuir) "
    r"(?:avulsamente|isoladamente)\b|"
    r"(?:somente|apenas|s[óo]) (?:para )?"
    r"(?:produto final|uso incorporado|uso embutido)\b|"
    r"(?:produto final|uso incorporado|uso embutido) "
    r"(?:apenas|somente)\b|"
    r"ativos? n[ãa]o (?:podem|pode) ser extra[íi]d[oa]s?\b|"
    r"extra[çc][ãa]o (?:de ativos )?(?:proibida|vedada)|"
    r"proibid[ao] extrair (?:os )?ativos?\b|"
    r"n[ãa]o (?:incluir|distribuir|vender) em "
    r"(?:pacotes? de ativos|biblioteca de ativos|templates?)\b|"
    r"pacotes? de ativos (?:proibidos|vedados)|"
    r"\b(?:students?|indie(?: developers?| devs?| studios?| "
    r"teams?)?|hobbyists?|small (?:teams?|studios?|"
    r"developers?)|academic institutions?|educational "
    r"institutions?|schools?|universities)(?: use)? only\b|"
    r"\bonly (?:for )?(?:students?|indie(?: developers?)?|"
    r"hobbyists?|small (?:teams?|studios?)|academic "
    r"institutions?)\b|"
    r"\bfor (?:student|indie|hobbyist) use only\b|"
    r"\b(?:student|academic) licen[cs]e\b|"
    r"\blicen[cs]ed (?:only )?to (?:students?|indie "
    r"developers?|small teams?)\b|"
    r"\b(?:somente|apenas|s[óo]|exclusivamente) (?:para )?"
    r"(?:estudantes|alunos|desenvolvedores indie|equipes "
    r"pequenas|hobbyistas|institui[çc][õo]es "
    r"(?:acad[êe]micas|educacionais)|escolas|"
    r"universidades)\b|"
    r"licen[çc]a (?:estudantil|acad[êe]mica|para "
    r"estudantes|indie)\b|"
    r"\b(?:estudantes|desenvolvedores indie|equipes "
    r"pequenas) (?:apenas|somente)\b|"
    r"(?<!no )(?:model|"
    r"property) release (?:is )?(?:not (?:obtained|"
    r"included|available)|required|missing|unavailable)\b|"
    r"no (?:model|property) release\b(?!\s+required\b)|"
    r"sample clearance (?:is )?(?:required|not obtained|"
    r"missing)\b|uncleared samples?\b|"
    r"samples? (?:are )?not cleared\b|"
    r"clearance (?:is )?not obtained\b|(?:personality|"
    r"publicity|privacy) rights (?:are )?not (?:cleared|"
    r"included)\b|"
    r"autoriza[çc][ãa]o de imagem (?:n[ãa]o (?:obtida|"
    r"inclu[íi]da)|exigida|necess[áa]ria)\b|"
    r"sem autoriza[çc][ãa]o de imagem\b|"
    r"direitos de imagem n[ãa]o (?:liberados|"
    r"autorizados)\b|libera[çc][ãa]o de (?:imagem|"
    r"samples?) (?:exigida|necess[áa]ria|n[ãa]o obtida)\b|"
    r"samples? n[ãa]o (?:liberados|autorizados)\b|"
    r"not for (?:use in )?(?:violent|adult|mature[-\s]rated|gambling|"
    r"military)\b|no use in (?:violent|adult|mature[-\s]rated|"
    r"gambling|military)\b|(?:violent|adult|mature|gambling|"
    r"military)(?:[-\s]rated)? (?:content|use|games?|"
    r"themes?) (?:is )?(?:prohibited|forbidden|not (?:allowed|permitted))|"
    r"no (?:violent|adult|gambling|military) (?:content|use|games?|"
    r"themes?)\b(?!\s+restrictions?\b)|use in (?:violent|adult|mature|"
    r"gambling|military)[^.;]{0,20}(?:prohibited|forbidden)|"
    r"uso em jogos? (?:violentos?|adultos?|de azar) (?:proibido|vedado)|"
    r"proibid[ao] (?:o )?uso em (?:jogos? (?:violentos?|adultos?|de azar)|"
    r"apostas|conte[úu]do (?:violento|adulto))|conte[úu]do (?:violento|"
    r"adulto) (?:proibido|vedado)|uso militar (?:proibido|vedado)|"
    r"sem uso militar\b|apostas (?:proibidas|vedadas)|"
    r"(?:film(?: and television|/tv)?|television|tv|cinema|"
    r"theatrical|advertising|social media|presentations?|"
    r"music videos?|youtube(?: videos?)?)(?: use)? only\b|"
    r"only for (?:film|television|cinema|advertising|"
    r"social media|presentations?)\b|"
    r"\b(?:somente|apenas|s[óo]|exclusivamente) (?:para )?"
    r"(?:uso )?(?:em )?(?:cinema(?: e televis[ãa]o)?|"
    r"televis[ãa]o|publicidade|uso publicit[áa]rio|"
    r"redes sociais|apresenta[çc][õo]es|"
    r"v[íi]deos do youtube)\b|"
    r"(?:uso publicit[áa]rio|publicidade|cinema|"
    r"redes sociais|apresenta[çc][õo]es) "
    r"(?:apenas|somente)\b|"
    r"not for (?:use in )?open[-\s]source\b|"
    r"no open[-\s]source (?:use|distribution|projects?)\b"
    r"(?!\s+restrictions?\b)|"
    r"open[-\s]source (?:use|distribution|projects?) "
    r"(?:is )?(?:prohibited|forbidden|not (?:allowed|permitted))|"
    r"closed[-\s]source (?:use |projects? )?only\b|"
    r"only for closed[-\s]source\b|"
    r"source code must not be (?:published|disclosed|released)|"
    r"do not publish (?:the )?source code|"
    r"source code (?:publication|disclosure) "
    r"(?:is )?(?:prohibited|forbidden)|"
    r"uso em c[óo]digo aberto (?:proibido|vedado)|"
    r"proibid[ao] (?:o )?uso em c[óo]digo aberto|"
    r"c[óo]digo aberto (?:proibido|vedado)|"
    r"\b(?:somente|apenas|s[óo]|exclusivamente) (?:para )?"
    r"(?:projeto|uso|c[óo]digo) fechado\b|"
    r"projeto fechado (?:apenas|somente)\b|"
    r"c[óo]digo-fonte n[ãa]o pode ser (?:publicado|divulgado)|"
    r"n[ãa]o publicar o c[óo]digo-fonte|"
    r"publica[çc][ãa]o do c[óo]digo-fonte (?:proibida|vedada)|"
    r"(?:sync(?:hronization)?|master(?:[- ]use)?|"
    r"public performance|mechanical) "
    r"(?:rights?|licen[cs]e) (?:are |is )?"
    r"(?:not (?:included|granted)|excluded)|"
    r"(?<!\bno )(?<!\bnot )"
    r"(?:sync(?:hronization)?|master(?:[- ]use)?) "
    r"licen[cs]e (?:is )?(?:required|needed|necessary)|"
    r"does not include (?:sync(?:hronization)?|master|"
    r"public performance|mechanical) rights?|"
    r"no (?:sync(?:hronization)?|master) rights?\b"
    r"(?!\s+restrictions?\b)|"
    r"direitos de (?:sincroniza[çc][ãa]o|"
    r"execu[çc][ãa]o p[úu]blica|master) "
    r"n[ãa]o inclu[íi]dos|"
    r"direitos mec[âa]nicos n[ãa]o inclu[íi]dos|"
    r"licen[çc]a de sincroniza[çc][ãa]o (?:é )?"
    r"(?:exigida|necess[áa]ria|requerida)|"
    r"sem direitos de (?:sincroniza[çc][ãa]o|"
    r"execu[çc][ãa]o p[úu]blica)|"
    r"creative commons (?:license|licence)\b"
    r"(?![^.;]{0,40}\b(?:cc[-\s]?by|cc0|attribution|zero)\b)|"
    r"licen[çc]a creative commons\b"
    r"(?![^.;]{0,40}\b(?:cc[-\s]?by|cc0|atribui))|"
    r"\b(?:custom|bespoke) licen[cs]e\b|"
    r"licen[çc]a (?:personalizada|customizada|pr[óo]pria)\b|"
    r"(?:subject to|governed by|under|see|per) "
    r"(?:the |our |an? )?"
    r"(?:end[-\s]user licen[cs]e agreement|eula)\b|"
    r"\b(?:eula|end[-\s]user licen[cs]e agreement) "
    r"(?:applies|terms)\b|"
    r"(?:sujeit[oa] (?:ao|a)|termos do) "
    r"(?:eula|contrato de licen[çc]a de usu[áa]rio final)\b|"
    r"(?:see|refer to|check) (?:the )?(?:licen[cs]e )?"
    r"(?:terms|conditions)\b[^.;]{0,40}\b(?:website|site|online)\b|"
    r"(?:licen[cs]e )?(?:terms|conditions) (?:are )?"
    r"(?:available )?(?:on|at) (?:our |the )?(?:website|site)\b|"
    r"(?:subject to|governed by|licensed under|under) "
    r"(?:our |the )?(?:standard )?"
    r"(?:terms(?: and conditions)?|terms of (?:use|service))\b"
    r"(?![^.;]{0,40}\b(?:mit|apache|bsd|cc0|cc[-\s]?by|gpl|odbl)\b)|"
    r"terms and conditions apply\b|standard terms apply\b|"
    r"(?:consulte|veja|verifique) (?:os )?"
    r"(?:termos|condi[çc][õo]es)\b[^.;]{0,40}\b(?:site|website|online)\b|"
    r"termos (?:de uso )?(?:dispon[íi]veis )?"
    r"(?:no|em nosso|no nosso) (?:site|website)\b|"
    r"sujeit[oa] aos termos\b|"
    r"termos e condi[çc][õo]es (?:aplic[áa]veis|se aplicam)\b|"
    r"licen[çc]a sob (?:nossos|os) termos\b|"
    r"adults? only\b|only for adults\b|(?:adult|"
    r"mature) audiences? only\b|only (?:adult|"
    r"mature) audiences?\b|18\+ only\b|only 18\+\b|"
    r"(?:users?|"
    r"players?) must be (?:at least )?18(?: years? old)?(?: or older)?\b|"
    r"must be 18 or older\b|not (?:for|suitable for|"
    r"intended for) (?:children|minors)\b|(?:children|"
    r"minors) (?:are )?(?:not (?:allowed|permitted)|"
    r"prohibited|forbidden)\b|"
    r"age[-\s]restricted to adults\b|(?:somente|apenas|"
    r"s[óo]|exclusivamente) (?:para )?(?:adultos|"
    r"p[úu]blico adulto|maiores de 18(?: anos)?)\b|"
    r"(?:adultos|p[úu]blico adulto|"
    r"maiores de 18(?: anos)?) (?:apenas|somente)\b|"
    r"conte[úu]do adulto (?:apenas|somente)\b|"
    r"(?:proibid[ao]|"
    r"vedad[ao]) para menores(?: de 18(?: anos)?)?\b|"
    r"menores de 18(?: anos)? (?:proibidos|vedados)\b|"
    r"no microtransactions?\b(?!\s+restrictions?\b)|"
    r"microtransactions? (?:are )?(?:prohibited|forbidden|"
    r"not (?:allowed|permitted))|"
    r"no loot[-\s]?box(?:es)?\b(?!\s+restrictions?\b)|"
    r"loot[-\s]?box(?:es)? (?:are )?(?:prohibited|forbidden|"
    r"not (?:allowed|permitted))|"
    r"free[-\s]to[-\s]play(?: games?| titles?)? only\b|"
    r"only for free[-\s]to[-\s]play\b|"
    r"for free[-\s]to[-\s]play(?: games?)? only\b|"
    r"(?:premium|paid)(?: games?| titles?)? only\b|"
    r"only for (?:premium|paid)(?: games?)?\b|"
    r"for (?:premium|paid)(?: games?)? only\b|"
    r"microtransa[çc][õo]es (?:proibidas|vedadas)|"
    r"(?:proibidas|vedadas) (?:as )?microtransa[çc][õo]es|"
    r"sem microtransa[çc][õo]es\b|"
    r"loot boxes (?:proibidas|vedadas)|sem loot boxes\b|"
    r"(?:somente|apenas|s[óo]|exclusivamente) (?:para )?"
    r"(?:jogos )?(?:gratuitos|free-to-play|premium|pagos)\b|"
    r"(?:jogos (?:gratuitos|premium|pagos)|free-to-play) "
    r"(?:apenas|somente)\b|"
    r"^\s*(?:none|n/?a)\s*$", re.IGNORECASE)


# Licença que exige atribuição pelo próprio nome/texto não pode
# depender só da flag attribution_required estar certa no registro:
# "CC BY 4.0"/"ODbL" como PRODUCAO_APROVADA com a flag falsa
# aprovavam os dois gates sem crédito nenhum (sonda 18/12). Idem o
# aviso de copyright das permissivas: MIT/BSD/Apache/ISC/Zlib com a
# flag falsa aprovavam sem crédito/aviso, embora exijam manter o
# aviso na redistribuição (sonda 18/12); MIT-0/0BSD/Unlicense/CC0
# não exigem e seguem livres. Dispensa explícita no texto
# ("attribution waived") vale como declaração do autor. Espelho de
# LICENCA_EXIGE_ATRIBUICAO em validar-licencas-build.mjs.
LICENCA_EXIGE_ATRIBUICAO = re.compile(
    r"(?:\bCC[-\s]BY(?:[-\s](?:NC|ND|SA))*(?:[-\s]|\b)|"
    r"\bCreative Commons Attribution\b|"
    r"\bAttribution(?:[-\s](?:ShareAlike|NonCommercial|NoDerivatives))+\b|"
    r"\bAttribution \d|\bODbL\b|\bOpen Database License\b|"
    r"\bODC[-\s]By\b|\bOpen Data Commons Attribution\b|"
    r"attribution (?:is )?required|requires attribution|"
    r"credit (?:is )?required|must (?:credit|attribute)|"
    r"atribui[çc][ãa]o (?:obrigat[óo]ria|exigida)|"
    r"exige (?:atribui[çc][ãa]o|cr[ée]dito)|cr[ée]dito obrigat[óo]rio|"
    r"\bMIT(?![-\s]?0\b)(?!\s+No Attribution\b)|\bBSD\b|"
    r"\bApache\b|\bISC\b|\bzlib\b)",
    re.IGNORECASE)
ATRIBUICAO_DISPENSADA = re.compile(
    r"(?:no attribution required|"
    r"attribution[^.;]{0,30}\b(?:waived|not required|dispensed)\b|"
    r"attribution required\s*:\s*(?:no|false)\b|"
    r"sem atribui[çc][ãa]o exigida|"
    r"atribui[çc][ãa]o[^.;]{0,30}\b(?:dispensada|n[ãa]o exigida)\b)",
    re.IGNORECASE)


def licenca_exige_atribuicao(licenca) -> bool:
    return (texto_ok(licenca)
            and bool(LICENCA_EXIGE_ATRIBUICAO.search(licenca))
            and not ATRIBUICAO_DISPENSADA.search(licenca))


# Status pendente com outro nome não sustenta produção: só "pendente"
# deixava "pending"/"aguardando verificação"/"unverified"/"em análise"
# aprovarem os dois gates (sonda 18/12). Status terminal idem:
# "revoked"/"expired"/"suspended"/"withdrawn" (e PT) aprovava fonte
# de produção — licença que já não vale não sustenta nada (sonda
# 18/12). Não aprovado/bloqueado/em espera idem: "unapproved"/
# "não aprovado"/"blocked"/"on hold"/"incomplete"/"open" aprovavam
# produção e interna nos dois gates (sonda 18/12). Espelho de
# STATUS_PENDENTE em
# prototypes/threejs-water-lab/scripts/validar-licencas-build.mjs.
STATUS_PENDENTE = re.compile(
    r"pendente|pending|aguardando|awaiting|a verificar|"
    r"por verificar|em verifica|to be verified|unverified|"
    r"n[ãa]o verificad|not verified|not yet verified|"
    r"needs verification|verification needed|em an[áa]lise|"
    r"under review|a confirmar|to be confirmed|em andamento|"
    r"in progress|ongoing|a revisar|to be reviewed|"
    r"revoked|revogad|expired|expirad|vencid|suspended|suspens|"
    r"withdrawn|cancell?ed|cancelad|invalid|inv[áa]lid|denied|"
    r"negad|rejected|rejeitad|unapproved|disapproved|"
    r"not (?:yet )?approved|n[ãa]o aprovad|reprovad|blocked|"
    r"bloquead|on hold|em espera|waiting|incomplete|incomplet|"
    r"missing|faltando|\bopen\b|\baberto\b|\btodo\b|a fazer",
    re.IGNORECASE)


def midia_producao_licenciada(item) -> bool:
    """Único predicado de mídia de produção utilizável (SSOT).

    Classe de produção só conta como vista disponível com licença
    verificada e nomeada (não-placeholder). Conjuntos locais
    divergentes em reference_gaps/build_gallery contavam
    PRODUCAO_APROVADA sem licença como pronta e ignoravam
    PRODUCAO_COM_ATRIBUICAO licenciada (sonda 17/12).
    """
    if not isinstance(item, dict):
        return False
    usage = item.get("usage_class")
    if not isinstance(usage, str) or usage not in PRODUCTION_MEDIA:
        return False
    provenance = item.get("provenance")
    if not isinstance(provenance, dict):
        return False
    license_text = provenance.get("license")
    # Mídia CC BY/ODbL declarada PRODUCAO_APROVADA (sem atribuição)
    # contava como vista utilizável: a obrigação some pela classe
    # errada, igual à fonte do registro (sonda 18/12).
    return (provenance.get("license_status") == "verified"
            and texto_ok(license_text)
            and not LICENCA_PLACEHOLDER.search(license_text)
            and not (licenca_exige_atribuicao(license_text)
                     and usage != "PRODUCAO_COM_ATRIBUICAO"))


def is_relative_safe(path: str) -> bool:
    # Separador Windows também é separador: "a\\..\\..\\x" escapava
    # no POSIX porque Path não parte em "\\".
    if not texto_ok(path) or "\\" in path or path.startswith(("/", "~/")):
        return False
    if re.match(r"^[A-Za-z]:", path):
        return False
    candidate = Path(path)
    return not candidate.is_absolute() and ".." not in candidate.parts


def validate_coverage(items, prefix, locations, primary, errors):
    if items is None:
        return []
    if not isinstance(items, list):
        errors.append(f"{prefix}: coverage deve ser lista")
        return []
    seen = {primary} if all(isinstance(x, str) for x in primary) else set()
    valid = []
    for index, item in enumerate(items):
        p = f"{prefix}.coverage[{index}]"
        if not isinstance(item, dict):
            errors.append(f"{p}: item inválido")
            continue
        pair = (item.get("location_id"), item.get("view"))
        # location_id lista/dict quebrava o set (unhashable) em vez de
        # reprovar nomeado.
        if not texto_ok(pair[0]) or pair[0] not in locations:
            errors.append(f"{p}: location_id inexistente: {pair[0]}")
        if not isinstance(pair[1], str) or pair[1] not in VALID_VIEWS:
            errors.append(f"{p}: view inválida: {pair[1]}")
        if all(isinstance(x, str) for x in pair):
            if pair in seen:
                errors.append(f"{p}: cobertura duplicada ou igual à cobertura principal")
            seen.add(pair)
            valid.append(pair)
    return valid


def validate_area(area, source, errors, warnings):
    if not isinstance(area, dict):
        errors.append(f"{source}: area deve ser objeto"); return
    area_id = area.get("area_id")
    if not inteiro_ok(area.get("schema_version")) or area.get("schema_version") != 1:
        errors.append(f"{source}: schema_version deve ser 1")
    if not texto_ok(area_id):
        errors.append(f"{source}: area_id ausente")
    bounds = area.get("bounds_wgs84")
    if bounds is not None and not isinstance(bounds, dict):
        errors.append(f"{source}: bounds_wgs84 deve ser objeto ou null")
        bounds = {}
    values = [(bounds or {}).get(k) for k in ("south", "west", "north", "east")]
    if all(v is None for v in values):
        warnings.append(f"{source}: bounds WGS84 ainda não fechados")
    elif any(v is None for v in values):
        errors.append(f"{source}: bounds devem estar todos preenchidos ou todos nulos")
    elif not all(numero_ok(v) for v in values):
        # String/bool/NaN em bounds quebrava a comparação (TypeError)
        # ou passava como número (True == 1).
        errors.append(f"{source}: bounds devem ser números finitos")
    else:
        south, west, north, east = values
        if not (-90 <= south < north <= 90): errors.append(f"{source}: latitude bounds inválida")
        if not (-180 <= west < east <= 180): errors.append(f"{source}: longitude bounds inválida")
    coord = area.get("coordinate_system")
    if coord is not None and not isinstance(coord, dict):
        errors.append(f"{source}: coordinate_system deve ser objeto ou null")
        coord = {}
    coord = coord or {}
    status = coord.get("world_anchor_status")
    if not isinstance(status, str) or status not in {"unknown", "candidate", "verified"}:
        errors.append(f"{source}: world_anchor_status inválido")
    if status == "verified":
        if any(v is None for v in values): errors.append(f"{source}: anchor verificado exige bounds completos")
        if not numero_ok(coord.get("meters_per_blender_unit")) or coord.get("meters_per_blender_unit") <= 0: errors.append(f"{source}: anchor verificado exige meters_per_blender_unit positivo")
        if not numero_ok(coord.get("rotation_true_north_deg")): errors.append(f"{source}: anchor verificado exige rotation_true_north_deg")


def validate_locations(data, source, errors, warnings):
    if not isinstance(data, dict):
        errors.append(f"{source}: documento deve ser objeto"); return {}, {}
    if not inteiro_ok(data.get("schema_version")) or data.get("schema_version") != 1: errors.append(f"{source}: schema_version deve ser 1")
    locations = data.get("locations")
    if not isinstance(locations, list):
        errors.append(f"{source}: locations deve ser uma lista"); return {}, {}
    by_id, required = {}, {}
    for index, loc in enumerate(locations):
        prefix = f"{source}: locations[{index}]"
        if not isinstance(loc, dict):
            errors.append(f"{prefix}: item inválido"); continue
        lid = loc.get("location_id")
        if not texto_ok(lid): errors.append(f"{prefix}: location_id ausente"); continue
        if lid in by_id: errors.append(f"{prefix}: location_id duplicado: {lid}")
        by_id[lid] = loc
        if not isinstance(loc.get("model_status"), str) or loc.get("model_status") not in VALID_MODEL_STATUS: errors.append(f"{prefix}: model_status inválido")
        if not isinstance(loc.get("reference_status"), str) or loc.get("reference_status") not in VALID_REFERENCE_STATUS: errors.append(f"{prefix}: reference_status inválido")
        if not isinstance(loc.get("fidelity_class"), str) or loc.get("fidelity_class") not in {"A", "B", "C"}: errors.append(f"{prefix}: fidelity_class inválida")
        priority = loc.get("priority")
        if not inteiro_ok(priority) or not 1 <= priority <= 5: errors.append(f"{prefix}: priority deve estar entre 1 e 5")
        views = loc.get("required_views", [])
        # Lista vazia/ausente aprovava por vacuidade: approved só com
        # referência interna e sufficient sem mídia passavam sem erro.
        if not isinstance(views, list) or not views or not all(isinstance(v, str) for v in views) or len(views) != len(set(views)): errors.append(f"{prefix}: required_views deve ser lista não vazia de textos sem duplicações"); views = []
        bad = set(views) - VALID_VIEWS
        if bad: errors.append(f"{prefix}: required_views inválidas: {', '.join(sorted(bad))}")
        required[lid] = set(views)
        osm = loc.get("osm")
        if osm is not None and (not isinstance(osm, dict) or not isinstance(osm.get("type"), str) or osm.get("type") not in {"node", "way", "relation"} or not inteiro_ok(osm.get("id"))): errors.append(f"{prefix}: referência OSM inválida")
        binding = loc.get("blender_binding")
        if binding is not None and (not isinstance(binding, dict) or binding.get("custom_property") != "boas_location_id"): errors.append(f"{prefix}: blender_binding deve usar boas_location_id")
        if loc.get("model_status") == "approved":
            if loc.get("reference_status") != "verified": errors.append(f"{prefix}: asset approved exige reference_status=verified")
            rules = loc.get("production_rules")
            if isinstance(rules, dict) and rules.get("manual_review_required"): warnings.append(f"{prefix}: asset approved ainda declara manual_review_required=true")
    return by_id, required


def validate_media(data, source, locations, errors, warnings):
    if not isinstance(data, dict):
        errors.append(f"{source}: documento deve ser objeto"); return {}
    if not inteiro_ok(data.get("schema_version")) or data.get("schema_version") != 1: errors.append(f"{source}: schema_version deve ser 1")
    media = data.get("media")
    if not isinstance(media, list): errors.append(f"{source}: media deve ser uma lista"); return {}
    by_location = {}; seen_ids = set()
    for index, item in enumerate(media):
        prefix = f"{source}: media[{index}]"
        if not isinstance(item, dict):
            errors.append(f"{prefix}: item inválido"); continue
        mid = item.get("media_id"); lid = item.get("location_id"); view = item.get("view")
        if not texto_ok(mid): errors.append(f"{prefix}: media_id ausente"); continue
        if mid in seen_ids: errors.append(f"{prefix}: media_id duplicado: {mid}")
        seen_ids.add(mid)
        if not texto_ok(lid) or lid not in locations: errors.append(f"{prefix}: location_id inexistente: {lid}")
        else: by_location.setdefault(lid, []).append((item, view))
        if not isinstance(view, str) or view not in VALID_VIEWS: errors.append(f"{prefix}: view inválida")
        for cov_lid, cov_view in validate_coverage(item.get("coverage"), prefix, locations, (lid, view), errors):
            if cov_lid in locations: by_location.setdefault(cov_lid, []).append((item, cov_view))
        usage = item.get("usage_class")
        if not isinstance(usage, str) or usage not in VALID_USAGE_CLASS: errors.append(f"{prefix}: usage_class inválida")
        storage = item.get("storage") if isinstance(item.get("storage"), dict) else {}; logical_path = storage.get("logical_path")
        if not isinstance(logical_path, str) or not is_relative_safe(logical_path): errors.append(f"{prefix}: logical_path deve ser relativo e não pode conter '..'")
        provenance = item.get("provenance") if isinstance(item.get("provenance"), dict) else {}; license_status = provenance.get("license_status")
        if isinstance(usage, str) and usage in PRODUCTION_MEDIA and license_status != "verified": errors.append(f"{prefix}: {usage} exige license_status=verified")
        if isinstance(usage, str) and usage in PRODUCTION_MEDIA and not texto_ok(provenance.get("license")): errors.append(f"{prefix}: {usage} exige provenance.license preenchida")
        if isinstance(usage, str) and usage in PRODUCTION_MEDIA and texto_ok(provenance.get("license")) and LICENCA_PLACEHOLDER.search(provenance["license"]): errors.append(f"{prefix}: {usage} com licença-placeholder: {provenance['license']}")
        if isinstance(usage, str) and usage in PRODUCTION_MEDIA and usage != "PRODUCAO_COM_ATRIBUICAO" and licenca_exige_atribuicao(provenance.get("license")): errors.append(f"{prefix}: licença exige atribuição mas a classe não declara: {provenance['license']}")
        if "sha256" in storage and storage["sha256"] is not None and not (isinstance(storage["sha256"], str) and re.fullmatch(r"[0-9a-f]{64}", storage["sha256"])): errors.append(f"{prefix}: storage.sha256 malformado")
        if usage == "PROIBIDO_PRODUCAO": warnings.append(f"{prefix}: mídia proibida para produção está catalogada apenas como referência controlada")
    return by_location


def validate_candidates(data, source, area_id, locations, errors, warnings):
    if not isinstance(data, dict):
        errors.append(f"{source}: documento deve ser objeto"); return
    if not inteiro_ok(data.get("schema_version")) or data.get("schema_version") != 1: errors.append(f"{source}: schema_version deve ser 1")
    if data.get("area_id") != area_id: errors.append(f"{source}: area_id diverge dos demais arquivos")
    candidates = data.get("candidates")
    if not isinstance(candidates, list): errors.append(f"{source}: candidates deve ser uma lista"); return
    seen = set()
    for index, item in enumerate(candidates):
        prefix = f"{source}: candidates[{index}]"
        if not isinstance(item, dict):
            errors.append(f"{prefix}: item inválido"); continue
        cid = item.get("candidate_id"); lid = item.get("location_id"); view = item.get("suggested_view")
        if not texto_ok(cid): errors.append(f"{prefix}: candidate_id ausente"); continue
        if cid in seen: errors.append(f"{prefix}: candidate_id duplicado: {cid}")
        seen.add(cid)
        if not texto_ok(lid) or lid not in locations: errors.append(f"{prefix}: location_id inexistente: {lid}")
        if item.get("provider") != "wikimedia_commons": errors.append(f"{prefix}: provider não suportado")
        title = item.get("file_title")
        if not isinstance(title, str) or not title.startswith("File:"): errors.append(f"{prefix}: file_title precisa começar com File:")
        page_url = item.get("page_url")
        if not isinstance(page_url, str) or not page_url.startswith("https://commons.wikimedia.org/"): errors.append(f"{prefix}: page_url precisa apontar para commons.wikimedia.org")
        if not isinstance(view, str) or view not in VALID_VIEWS: errors.append(f"{prefix}: suggested_view inválida")
        validate_coverage(item.get("coverage"), prefix, locations, (lid, view), errors)
        if not isinstance(item.get("status"), str) or item.get("status") not in VALID_CANDIDATE_STATUS: errors.append(f"{prefix}: status inválido")
        if item.get("status") == "candidate" and not item.get("expected_license"): warnings.append(f"{prefix}: candidato sem expectativa de licença registrada")


def validate_cross(area, loc_data, media_data, candidates_data, source_dir, errors, warnings):
    area_id = area.get("area_id") if isinstance(area, dict) else None
    loc_area = loc_data.get("area_id") if isinstance(loc_data, dict) else None
    media_area = media_data.get("area_id") if isinstance(media_data, dict) else None
    if loc_area != area_id or media_area != area_id: errors.append(f"{source_dir}: area_id diverge entre arquivos")
    locations, required = validate_locations(loc_data, source_dir / "locations.json", errors, warnings)
    media_by_location = validate_media(media_data, source_dir / "media-manifest.json", locations, errors, warnings)
    if candidates_data is not None: validate_candidates(candidates_data, source_dir / "reference-candidates.json", area_id, locations, errors, warnings)
    for lid, loc in locations.items():
        entries = media_by_location.get(lid, [])
        usable_views = {view for item, view in entries if midia_producao_licenciada(item) and isinstance(view, str)}
        if loc.get("reference_status") in {"sufficient", "verified"} and not entries: errors.append(f"{source_dir}: {lid} declara referência {loc.get('reference_status')} mas não possui mídia catalogada")
        if loc.get("model_status") == "approved":
            missing = sorted(required.get(lid, set()) - usable_views)
            if missing: errors.append(f"{source_dir}: {lid} approved sem vistas obrigatórias: {', '.join(missing)}")
        if loc.get("fidelity_class") == "A" and loc.get("reference_status") == "missing": warnings.append(f"{source_dir}: Hero/Classe A sem referência suficiente: {lid}")


def validate_area_dir(area_dir):
    errors, warnings = [], []
    try:
        area = load_json(area_dir / "area.json"); loc_data = load_json(area_dir / "locations.json"); media_data = load_json(area_dir / "media-manifest.json")
        cp = area_dir / "reference-candidates.json"; candidates_data = load_json(cp) if cp.is_file() else None
    except ValueError as exc: return [str(exc)], warnings
    validate_area(area, area_dir / "area.json", errors, warnings)
    validate_cross(area, loc_data, media_data, candidates_data, area_dir, errors, warnings)
    return errors, warnings


def validate_source_registry(data, source, errors, warnings):
    """Gate fail-closed sobre docs/references/SOURCE_REGISTRY.json.

    Erro (exit != 0): classe inválida, fonte de produção sem licença,
    fonte não-produção sustentando medição/asset aprovado, fonte proibida
    com finalidade declarada, pendente sem verification_required.
    Aviso: pendência declarada que bloqueia publicação mas não o dev
    interno (ex.: ortoimagem até a decisão D4) — listada na saída, nunca
    silenciosa. Publicação continua bloqueada pelo gate JS de build
    público (validar-licencas-build.mjs); este gate é de consistência.
    """
    if not isinstance(data, dict) or data.get("schema") != SOURCE_REGISTRY_SCHEMA:
        errors.append(f"{source}: schema deve ser {SOURCE_REGISTRY_SCHEMA}"); return 0
    sources = data.get("sources")
    if not isinstance(sources, list) or not sources:
        errors.append(f"{source}: sources deve ser lista não vazia"); return 0
    seen = set()
    for index, item in enumerate(sources):
        prefix = f"{source}: sources[{index}]"
        if not isinstance(item, dict): errors.append(f"{prefix}: item inválido"); continue
        sid = item.get("id")
        if not texto_ok(sid): errors.append(f"{prefix}: id ausente"); continue
        prefix = f"{source}: {sid}"
        if sid in seen: errors.append(f"{prefix}: id duplicado")
        seen.add(sid)
        if not texto_ok(item.get("name")) or not texto_ok(item.get("type")): errors.append(f"{prefix}: name e type são obrigatórios (texto não vazio)")
        if not texto_ok(item.get("notes")): errors.append(f"{prefix}: notes obrigatório (justificativa da classe)")
        # Tipos estritos: purpose como string solta, license só com
        # espaços, status "pendente" minúsculo e approved="true" já
        # passaram verdes neste gate (sonda 17/12) divergindo do gate JS.
        if "purpose" in item and not lista_textos_ok(item["purpose"]):
            errors.append(f"{prefix}: purpose deve ser lista de textos não vazios")
        if "license" in item and item["license"] is not None and not texto_ok(item["license"]):
            errors.append(f"{prefix}: license deve ser texto não vazio ou null declarado")
        if "status" in item and item["status"] is not None and not texto_ok(item["status"]):
            errors.append(f"{prefix}: status deve ser texto não vazio")
        for campo_bool in ("attribution_required", "commercial_use_prohibited"):
            if campo_bool in item and not isinstance(item[campo_bool], bool):
                errors.append(f"{prefix}: {campo_bool} deve ser booleano")
        if "attribution_text_exact" in item and item["attribution_text_exact"] is not None and not texto_ok(item["attribution_text_exact"]):
            errors.append(f"{prefix}: attribution_text_exact deve ser texto não vazio ou null pendente declarado")
        if "verification_required" in item and not lista_textos_ok(item["verification_required"]):
            errors.append(f"{prefix}: verification_required deve ser lista de textos não vazios")
        if "sha256" in item and not (isinstance(item["sha256"], str) and re.fullmatch(r"[0-9a-f]{64}", item["sha256"])):
            errors.append(f"{prefix}: sha256 malformado")
        if "size_bytes" in item and not (isinstance(item["size_bytes"], int) and not isinstance(item["size_bytes"], bool) and item["size_bytes"] > 0):
            errors.append(f"{prefix}: size_bytes deve ser inteiro positivo")
        derived = item.get("derived_measurements")
        if derived is not None and (not isinstance(derived, list) or any(
                not isinstance(d, dict)
                or ("approved" in d and not isinstance(d["approved"], bool))
                for d in derived)):
            errors.append(f"{prefix}: derived_measurements deve ser lista de objetos com approved booleano")
        usage = item.get("usage_class")
        if not isinstance(usage, str) or usage not in VALID_USAGE_CLASS:
            errors.append(f"{prefix}: usage_class inválida: {usage}"); continue
        if usage == "TEMPORARIA":
            errors.append(f"{prefix}: TEMPORARIA é classe só de mídia catalogada, nunca de fonte no registro"); continue
        status = item.get("status") if texto_ok(item.get("status")) else ""
        if usage in PRODUCTION_MEDIA:
            if not texto_ok(item.get("license")): errors.append(f"{prefix}: {usage} exige license preenchida")
            elif LICENCA_PLACEHOLDER.search(item["license"]): errors.append(f"{prefix}: {usage} com licença-placeholder: {item['license']}")
            if not lista_textos_ok(item.get("purpose"), nao_vazia=True): errors.append(f"{prefix}: {usage} exige purpose não vazio")
            if STATUS_PENDENTE.search(status): errors.append(f"{prefix}: fonte de produção com status pendente: {status}")
            if item.get("commercial_use_prohibited"): errors.append(f"{prefix}: fonte de produção com commercial_use_prohibited=true")
            if usage == "PRODUCAO_COM_ATRIBUICAO" and item.get("attribution_required") is not True:
                errors.append(f"{prefix}: PRODUCAO_COM_ATRIBUICAO exige attribution_required=true")
            if licenca_exige_atribuicao(item.get("license")) and item.get("attribution_required") is not True:
                errors.append(f"{prefix}: licença exige atribuição mas attribution_required não declara: {item['license']}")
            if item.get("attribution_required") is True and item.get("attribution_text_exact") is None and "attribution_text_exact" in item:
                errors.append(f"{prefix}: atribuição exigida com attribution_text_exact nulo")
            elif item.get("attribution_required") and not item.get("attribution_text_exact"):
                warnings.append(f"{prefix}: attribution_text_exact ainda não registrado; fechar nos créditos antes de publicar (exceção declarada)")
        else:
            for derived in (item.get("derived_measurements")
                            if isinstance(item.get("derived_measurements"), list)
                            else []):
                if isinstance(derived, dict) and derived.get("approved") is True:
                    errors.append(f"{prefix}: {usage} não pode sustentar medição/asset aprovado ({derived.get('revision')})")
        if usage == "PROIBIDO_PRODUCAO" and item.get("purpose"):
            errors.append(f"{prefix}: PROIBIDO_PRODUCAO com purpose declarado; finalidade de produção é proibida")
        if usage == "PENDENTE_VERIFICACAO":
            if not lista_textos_ok(item.get("verification_required"), nao_vazia=True): errors.append(f"{prefix}: PENDENTE_VERIFICACAO exige verification_required não vazio")
            warnings.append(f"{prefix}: PENDENTE_VERIFICACAO bloqueia publicação até verificação (exceção declarada)")
        if usage == "REFERENCIA_INTERNA" and STATUS_PENDENTE.search(status):
            if not lista_textos_ok(item.get("verification_required"), nao_vazia=True):
                errors.append(f"{prefix}: REFERENCIA_INTERNA pendente exige verification_required não vazio")
            warnings.append(f"{prefix}: REFERENCIA_INTERNA pendente ({status}) bloqueia publicação comercial (exceção declarada)")
        elif usage == "REFERENCIA_INTERNA" and not texto_ok(item.get("license")):
            warnings.append(f"{prefix}: REFERENCIA_INTERNA sem licença registrada; nunca sustenta produção (exceção declarada)")
        if item.get("attribution_required") is True and item.get("attribution_text_exact") is None and usage not in PRODUCTION_MEDIA:
            warnings.append(f"{prefix}: attribution_text_exact pendente da fonte primária (exceção declarada)")
    return len(sources)


def main():
    parser = argparse.ArgumentParser(description="Valida os catálogos de referência do Bay of All Saints.")
    parser.add_argument("--root", type=Path, default=Path(".")); parser.add_argument("--area")
    args = parser.parse_args(); areas_root = args.root.resolve() / "world" / "areas"
    area_dirs = [areas_root / validar_area(args.area)] if args.area else (sorted(p for p in areas_root.iterdir() if p.is_dir()) if areas_root.is_dir() else [])
    if not area_dirs: print("Nenhuma área encontrada em world/areas.", file=sys.stderr); return 2
    all_errors, all_warnings = [], []
    registry_path = args.root.resolve() / "docs" / "references" / "SOURCE_REGISTRY.json"
    try:
        source_count = validate_source_registry(load_json(registry_path), registry_path, all_errors, all_warnings)
    except ValueError as exc:
        # Fail-closed: registro ausente/ilegível reprova, nunca é pulado.
        all_errors.append(str(exc)); source_count = 0
    for area_dir in area_dirs:
        errors, warnings = validate_area_dir(area_dir); all_errors.extend(errors); all_warnings.extend(warnings)
    for warning in all_warnings: print(f"WARNING: {warning}")
    for error in all_errors: print(f"ERROR: {error}", file=sys.stderr)
    print(f"Áreas validadas: {len(area_dirs)} | fontes validadas: {source_count} | erros: {len(all_errors)} | avisos: {len(all_warnings)}")
    return 1 if all_errors else 0


if __name__ == "__main__":
    raise SystemExit(main())
