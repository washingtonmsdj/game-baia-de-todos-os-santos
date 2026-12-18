#!/usr/bin/env python3
"""Gate de licenças fail-closed: registro de fontes + mídia de produção.

Casos negativos provam que fonte proibida/pendente/interna não sustenta
produção e que o registro real só passa com exceções declaradas (avisos).
"""
import copy
import json
import os
import sys
import unittest
from pathlib import Path

sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "tools", "references"))
import validate_registry as vr  # noqa: E402

ROOT = Path(__file__).resolve().parents[1]
REGISTRY = ROOT / "docs" / "references" / "SOURCE_REGISTRY.json"


def registro_real():
    return json.loads(REGISTRY.read_text(encoding="utf-8"))


def fonte(data, sid):
    return next(s for s in data["sources"] if s["id"] == sid)


def validar(data):
    errors, warnings = [], []
    vr.validate_source_registry(data, REGISTRY, errors, warnings)
    return errors, warnings


class TestSourceRegistry(unittest.TestCase):
    def test_registro_real_passa_com_excecoes_declaradas(self):
        errors, warnings = validar(registro_real())
        self.assertEqual(errors, [])
        texto = "\n".join(warnings)
        self.assertIn("prefeitura-salvador-ortoimagem", texto)
        self.assertIn("aleph-elevation-legacy-mvp", texto)

    def test_classe_invalida_reprova(self):
        data = registro_real(); fonte(data, "osm-geofabrik")["usage_class"] = "LIVRE"
        self.assertTrue(validar(data)[0])

    def test_temporaria_nao_e_classe_de_fonte(self):
        data = registro_real(); fonte(data, "osm-geofabrik")["usage_class"] = "TEMPORARIA"
        self.assertTrue(validar(data)[0])

    def test_proibida_com_finalidade_reprova(self):
        data = registro_real(); fonte(data, "aleph-google-satellite")["purpose"] = ["textura do jogo"]
        self.assertTrue(validar(data)[0])

    def test_interna_sustentando_aprovado_reprova(self):
        data = registro_real()
        fonte(data, "prefeitura-salvador-ortoimagem")["derived_measurements"][0]["approved"] = True
        self.assertTrue(validar(data)[0])

    def test_producao_sem_licenca_reprova(self):
        data = registro_real(); fonte(data, "osm-geofabrik")["license"] = None
        self.assertTrue(validar(data)[0])

    def test_producao_sem_purpose_reprova(self):
        data = registro_real(); fonte(data, "rapier3d-compat")["purpose"] = []
        self.assertTrue(validar(data)[0])

    def test_com_atribuicao_sem_atribuicao_reprova(self):
        # Contradição que os GLBs CC0 tinham: classe com atribuição e
        # attribution_required=false (CC0 sem atribuição é PRODUCAO_APROVADA).
        data = registro_real(); fonte(data, "glb-premium-saloon-cc0")["usage_class"] = "PRODUCAO_COM_ATRIBUICAO"
        self.assertTrue(validar(data)[0])

    def test_pendente_sem_verificacao_reprova(self):
        data = registro_real(); fonte(data, "aleph-elevation-legacy-mvp")["verification_required"] = []
        self.assertTrue(validar(data)[0])

    def test_producao_com_uso_comercial_proibido_reprova(self):
        data = registro_real(); fonte(data, "aleph-tool")["commercial_use_prohibited"] = True
        self.assertTrue(validar(data)[0])

    def test_id_duplicado_reprova(self):
        data = registro_real(); data["sources"].append(copy.deepcopy(data["sources"][0]))
        self.assertTrue(validar(data)[0])

    def test_tipos_frouxos_reprovam(self):
        # Sondas 17/12: cada mutação passava verde divergindo do gate JS.
        mutacoes = [
            ("purpose string solta", "osm-geofabrik", {"purpose": "vias"}),
            ("purpose só vazios", "osm-geofabrik", {"purpose": ["", " "]}),
            ("license só espaços", "osm-geofabrik", {"license": "   "}),
            ("status pendente minúsculo", "osm-geofabrik",
             {"status": "pendente_verificacao"}),
            ("exact só espaços", "osm-geofabrik",
             {"attribution_text_exact": "   "}),
            ("notes só espaços", "osm-geofabrik", {"notes": " "}),
            ("attribution_required string", "osm-geofabrik",
             {"attribution_required": "true"}),
            ("verification só espaços", "aleph-elevation-legacy-mvp",
             {"verification_required": [" "]}),
            ("approved string", "prefeitura-salvador-ortoimagem",
             {"derived_measurements": [{"approved": "true"}]}),
            ("sha256 malformado", "glb-premium-saloon-cc0",
             {"sha256": "abc"}),
        ]
        for nome, sid, campos in mutacoes:
            with self.subTest(nome):
                data = registro_real(); fonte(data, sid).update(campos)
                self.assertTrue(validar(data)[0], nome)

    def test_schema_errado_reprova(self):
        data = registro_real(); data["schema"] = "outro"
        self.assertTrue(validar(data)[0])

    def test_licenca_placeholder_em_producao_reprova(self):
        # Inclui a ausência de licença com outro nome (sonda 18/12):
        # "Proprietary"/"UNLICENSED"/"direitos reservados" aprovavam.
        for licenca in ("PENDENTE", "Pending verification",
                        "License pending", "To be determined",
                        "not verified", "unverified",
                        "unknown", "TBD", "a definir",
                        "Proprietary", "UNLICENSED", "not licensed",
                        "não licenciado", "no license",
                        "SEE LICENSE IN LICENSE.txt",
                        "All rights reserved",
                        "Todos os direitos reservados", "sem direitos de uso",
                        "uso proibido", "uso interno", "internal use only",
                        "none", "N/A",
                        # Licença ainda por confirmar/especificar
                        # (sonda 18/12).
                        "License to be confirmed", "licença a confirmar",
                        "TBA", "not specified", "unspecified",
                        "não especificada", "indefinida", "undetermined",
                        "license missing", "licença ausente",
                        "sem informação de licença", "a verificar",
                        "em verificação", "aguardando aprovação",
                        "awaiting approval",
                        # Proíbe redistribuir ou só avaliação/demo
                        # (sonda 18/12).
                        "Not for redistribution",
                        "Redistribution prohibited",
                        "Do not distribute", "No redistribution",
                        "Proibida a redistribuição", "Não redistribuir",
                        "Free for commercial use, no redistribution",
                        "Evaluation only", "Evaluation license",
                        "Trial version", "Demo only",
                        "For review purposes only",
                        "Somente avaliação", "Versão de demonstração",
                        # Licença ainda não concedida (sonda 18/12):
                        # permissão a pedir não é licença obtida.
                        "Permission required",
                        "Written permission is required",
                        "Permission must be obtained from the author",
                        "Ask author for permission",
                        "Contact owner for licensing",
                        "License to be negotiated",
                        "Terms to be agreed",
                        "Permissão necessária", "Autorização exigida",
                        "Sob consulta", "Licença a negociar",
                        "Solicitar autorização ao autor",
                        "Uso mediante autorização prévia",
                        # Proíbe derivada/modificação (sonda 18/12):
                        # o pipeline adapta e distribui a adaptação.
                        "CC BY-ND 4.0", "CC-BY-ND-4.0",
                        "CC BY-NC-ND 4.0",
                        "Attribution-NoDerivatives 4.0 International",
                        "Attribution-NonCommercial-NoDerivatives 4.0",
                        "No derivatives allowed",
                        "Derivative works prohibited",
                        "Modification prohibited", "Do not modify",
                        "Use unmodified only", "Sem obras derivadas",
                        "Obras derivadas proibidas", "Não modificar",
                        "Uso sem modificação",
                        # Só prévia/comp/mockup ou proibido
                        # publicar/produção (sonda 18/12).
                        "Watermarked comp — preview only",
                        "Comp image, do not publish",
                        "FPO (for position only)", "Preview only",
                        "For preview purposes only", "Mockup only",
                        "Not for production use",
                        "Production use prohibited",
                        "Imagem com marca dágua, apenas prévia",
                        "Somente prévia",
                        "Versão de prévia com marca dágua",
                        "Não publicar", "Proibida a publicação",
                        "Não usar em produção",
                        "Uso em produção proibido",
                        "Apenas para posicionamento",
                        # Assento/usuário único ou vedação de
                        # transferir/sublicenciar (sonda 18/12):
                        # não autoriza embutir e distribuir.
                        "Single-user license", "Single seat license",
                        "For one named user only", "Named user only",
                        "Non-transferable license",
                        "Non-sublicensable", "No sublicensing",
                        "Sublicensing prohibited",
                        "Cannot be transferred or sublicensed",
                        "Licença de usuário único", "Assento único",
                        "Somente um usuário",
                        "Licença intransferível",
                        "Não sublicenciável", "Sem sublicenciamento",
                        "Sublicenciamento proibido",
                        "Proibido transferir",
                        # Licença com prazo/subscrição (sonda
                        # 18/12): sem campo de vencimento, o gate
                        # aprovava para sempre o que vence.
                        "Subscription license",
                        "Annual subscription",
                        "License term: 12 months",
                        "Term-limited license",
                        "Valid for one year",
                        "Valid until 2027-01-01",
                        "License expires 2027-01-01",
                        "Renewal required",
                        "Licença por assinatura",
                        "Assinatura anual", "Licença anual",
                        "Válida por 1 ano", "Válida até 2027",
                        "Licença com prazo de 12 meses",
                        "Expira em 2027",
                        "Renovação obrigatória",
                        # Condicionada a território/teto de
                        # faturamento (sonda 18/12): sem campo
                        # para declarar a condição.
                        "License valid only in Brazil",
                        "Territory: Brazil only",
                        "Distribution limited to Brazil",
                        "Territorially restricted license",
                        "Valid while annual revenue is under "
                        "USD 100,000",
                        "Indie license — revenue below $200k",
                        "Revenue cap: USD 100,000",
                        "Uso restrito ao território brasileiro",
                        "Licença válida apenas no Brasil",
                        "Território: Brasil",
                        "Licença válida para faturamento de até "
                        "R$ 500 mil",
                        "Teto de faturamento de R$ 500 mil",
                        # Copyleft/share-alike (sonda 18/12): sem
                        # campo para declarar o cumprimento, a
                        # obrigação sumia do gate.
                        "GPL-3.0-only", "GPLv3", "AGPL-3.0-only",
                        "LGPL-2.1-or-later",
                        "GNU General Public License v3",
                        "CC BY-SA 4.0", "CC BY-NC-SA 4.0",
                        "Attribution-ShareAlike 4.0 "
                        "International", "MPL-2.0", "EPL-2.0",
                        "EUPL-1.2", "Copyleft",
                        "Derivative works must be licensed "
                        "under the same license",
                        "Obras derivadas sob a mesma licença",
                        # Source-available restritiva (sonda
                        # 18/12): não é open source e aprovava
                        # produção sem declarar a restrição.
                        "BUSL-1.1", "Business Source License 1.1",
                        "Elastic License 2.0", "SSPL-1.0",
                        "Server Side Public License",
                        "Commons Clause",
                        "PolyForm Noncommercial 1.0.0",
                        "PolyForm Shield 1.0.0",
                        "PolyForm Strict 1.0.0",
                        "Functional Source License", "FSL-1.1-MIT",
                        "Fair Source License",
                        "Confluent Community License",
                        "Redis Source Available License", "RSALv2",
                        # Limitada em escopo quantitativo (sonda
                        # 18/12): sem campo para declarar o teto,
                        # distribuir para todos ultrapassa.
                        "Licensed for one project only",
                        "Single-project license",
                        "Per-project license", "One title only",
                        "Up to 500,000 copies",
                        "Limited to 1000 copies",
                        "Copy limit: 10000",
                        "Team license for up to 10 seats",
                        "Maximum of five users",
                        "Licença para um único projeto",
                        "Projeto único", "Licença por projeto",
                        "Licença para até 500 mil cópias",
                        "Limitado a 1000 cópias",
                        "Licença para até 5 usuários",
                        "Limite de cópias: 10000",
                        # Travada em outra engine ou veda uso
                        # em jogo (sonda 18/12): sem campo para
                        # declarar a trava, ativo de outra
                        # engine entraria no Three.js em
                        # silêncio.
                        "Unreal Engine only",
                        "Licensed for Unity only",
                        "For use in Unreal Engine projects only",
                        "Only for use with RPG Maker",
                        "Unity Asset Store license",
                        "Unreal Marketplace EULA",
                        "RPG Maker RTP license",
                        "Somente para Unity",
                        "Apenas para Unreal Engine",
                        "Not for use in video games",
                        "Video game use prohibited",
                        "Games prohibited",
                        "Interactive use prohibited",
                        "Uso em jogos proibido",
                        "Não usar em jogos",
                        # Royalties/participação na receita
                        # (sonda 18/12): sem campo para
                        # declarar o pagamento, a obrigação
                        # sumia do gate.
                        "Royalty-bearing license",
                        "5% royalty on gross revenue",
                        "Royalties required",
                        "Subject to royalties",
                        "Revenue share: 10%",
                        "Revenue-sharing license",
                        "Share of revenue",
                        "Per-unit fee required",
                        "Per-copy fee",
                        "Licença com royalties de 5%",
                        "Pagamento de royalties",
                        "Participação na receita",
                        "Repasse de receita de 10%",
                        "Taxa por cópia vendida",
"Pagamento por unidade",
                        # Revogável/fair use (sonda 18/12):
                        # autorização que pode sumir, ou nem
                        # licença há — sumia do gate.
                        "Revocable license",
                        "License revocable at any time",
                        "May be revoked at any time",
                        "Can be revoked by licensor",
                        "Licença revogável",
                        "Revogável a qualquer tempo",
                        "Pode ser revogada pelo autor",
                        "Fair use", "Uso sob fair use",
                        "Fair dealing", "Uso justo",
                        # Streaming/transmissão vedados (sonda
                        # 18/12): sem campo para declarar a
                        # trava, ela sumia do gate.
                        "Streaming prohibited", "No streaming",
                        "Broadcasting not allowed",
                        "Do not stream", "Not for streaming",
                        "Streaming rights not included",
                        "Broadcast rights excluded",
                        "Streaming proibido",
                        "Transmissão ao vivo proibida",
                        "Proibida a transmissão",
                        "Não transmitir",
                        "Sem transmissão ao vivo",
                        "Direitos de transmissão não "
                        "incluídos",
                        # Travada em outra plataforma (sonda
                        # 18/12): sem campo para declarar a
                        # trava, ativo de plataforma alheia
                        # entraria no jogo web em silêncio.
                        "Windows only",
                        "Licensed for mobile use only",
                        "iOS only", "Android only",
                        "Console only", "PC only",
                        "For desktop use only",
                        "PlayStation only",
                        "Only for use on Windows",
                        "Exclusive to mobile",
                        "Somente para celular",
                        "Apenas para Windows",
                        "Uso exclusivo em PC",
                        "Somente para consoles",
                        "Exclusivamente para Android",
                        # Travada em meio/modo incompatível
                        # com jogo web em tempo real (sonda
                        # 18/12): sem campo para declarar a
                        # trava, ela sumia do gate.
                        "Offline use only",
                        "For offline use only",
                        "Online use prohibited",
                        "No online use",
                        "Not for online distribution",
                        "Print only",
                        "For print media only",
                        "Rendering only",
                        "For rendering purposes only",
                        "Arch-viz only",
                        "For architectural visualization "
                        "only",
                        "Pre-rendered use only",
                        "Real-time use prohibited",
                        "Not for real-time use",
                        "Uso offline apenas",
                        "Uso online proibido",
                        "Somente para impressão",
                        "Somente para renderização",
                        "Renderização apenas",
                        "Uso em tempo real proibido",
                        # Licença estendida/adicional/separada
                        # exigida (sonda 18/12): a registrada
                        # não cobre o jogo e a aquisição
                        # pendente sumia do gate.
                        "Extended license required for games",
                        "Additional license required for "
                        "interactive use",
                        "Separate license required for "
                        "commercial games",
                        "Game license sold separately",
                        "Interactive use requires extended "
                        "license",
                        "Licença estendida necessária para "
                        "jogos",
                        "Licença adicional exigida para uso "
                        "interativo",
                        "Licença para jogos vendida "
                        "separadamente",
                        "Uso em jogos requer licença "
                        "separada",
                        # Só incorporado ao produto final/
                        # avulso ou extraível vedado (sonda
                        # 18/12): sem campo para declarar a
                        # incorporação, a trava sumia.
                        "Not for standalone use",
                        "Standalone use prohibited",
                        "No standalone redistribution",
                        "End product only",
                        "For end products only",
                        "Embedded use only",
                        "Only as part of a final product",
                        "Assets must not be extractable",
                        "No asset extraction",
                        "Cannot be included in asset packs",
                        "No asset flipping",
                        "Uso avulso proibido",
                        "Distribuição avulsa proibida",
                        "Somente produto final",
                        "Uso incorporado apenas",
                        "Ativos não podem ser extraídos",
                        "Proibido extrair os ativos",
                        "Não incluir em pacotes de ativos",
                        # Restrita por elegibilidade do
                        # licenciado (sonda 18/12): sem campo
                        # para declarar quem pode licenciar,
                        # a trava sumia do gate.
                        "Students only", "For students only",
                        "Student license",
                        "Academic institutions only",
                        "Indie developers only",
                        "Small teams only",
                        "For indie use only",
                        "Hobbyists only",
                        "Licensed only to indie developers",
                        "Somente para estudantes",
                        "Licença estudantil",
                        "Apenas para desenvolvedores indie",
                        "Somente para equipes pequenas",
                        "Estudantes apenas",
                        # Sem liberação de direitos de
                        # terceiros (sonda 18/12).
                        "Model release not obtained",
                        "Property release required",
                        "No model release",
                        "Sample clearance required",
                        "Contains uncleared samples",
                        "Samples not cleared",
                        "Personality rights not cleared",
                        "Autorização de imagem não obtida",
                        "Sem autorização de imagem",
                        "Direitos de imagem não liberados",
                        "Samples não liberados",
                        # Ainda dependente de aprovação (sonda
                        # 18/12): permissão ainda por obter com
                        # outro nome sumia do gate.
                        "Approval required before distribution",
                        "Licensor approval required",
                        "Prior written approval required",
                        "Subject to licensor approval",
                        "Final product approval required",
                        "Quality-control approval required",
                        "Approval must be obtained from the "
                        "licensor",
                        "Obtain licensor approval before release",
                        "Aprovação do licenciante exigida",
                        "Uso sujeito à aprovação",
                        "Aprovação prévia necessária",
                        "Aprovação final exigida",
                        "Mediante aprovação prévia",
                        "Solicitar aprovação ao autor",
                        # Restrição de conteúdo incompatível
                        # (sonda 18/12): jogo de ação/crime.
                        "No use in violent games",
                        "Violent content prohibited",
                        "Not for use in gambling",
                        "Gambling use prohibited",
                        "No adult content",
                        "Not for mature-rated games",
                        "Military use prohibited",
                        "Uso em jogos violentos proibido",
                        "Proibido uso em apostas",
                        "Sem uso militar",
                        "Conteúdo adulto proibido",
                        # Travada em outro campo de uso
                        # (sonda 18/12).
                        "For film and television only",
                        "Film/TV only",
                        "Advertising use only",
                        "For social media use only",
                        "Presentation use only",
                        "Music video only",
                        "YouTube videos only",
                        "Only for advertising",
                        "Apenas para cinema e televisão",
                        "Somente para publicidade",
                        "Apenas para redes sociais",
                        "Somente para apresentações",
                        "Uso publicitário apenas",
                        # Veda código aberto / só projeto
                        # fechado (sonda 18/12): repo público.
                        "Not for use in open-source projects",
                        "No open-source use",
                        "Open source use prohibited",
                        "Closed-source use only",
                        "Only for closed-source projects",
                        "Source code must not be published",
                        "Do not publish the source code",
                        "Uso em código aberto proibido",
                        "Proibido uso em código aberto",
                        "Somente para projeto fechado",
                        "Código-fonte não pode ser publicado",
                        # Sem direitos sync/master/execução
                        # (sonda 18/12): o jogo exerce esses
                        # direitos ao tocar o ativo.
                        "Sync license required",
                        "Synchronization license required",
                        "Master rights not included",
                        "Synchronization rights not included",
                        "Public performance rights not granted",
                        "Mechanical rights not included",
                        "Sync rights excluded",
                        "Does not include sync rights",
                        "No master rights",
                        "Direitos de sincronização não "
                        "incluídos",
                        "Licença de sincronização exigida",
                        "Direitos de execução pública não "
                        "incluídos",
                        "Sem direitos de sincronização",
                        # Licença genérica/termos externos
                        # (sonda 18/12): campo não diz qual
                        # licença vale.
                        "Creative Commons license",
                        "Licença Creative Commons",
                        "Custom license",
                        "Licença personalizada",
                        "Subject to EULA", "EULA applies",
                        "Sujeito ao EULA",
                        "See license terms on our website",
                        "License terms available on our "
                        "website",
                        "Licensed under our standard terms",
                        "Terms and conditions apply",
                        "Consulte os termos de uso no site",
                        "Termos disponíveis no nosso site",
                        "Sujeito aos termos do site",
                        "Licença sob nossos termos",
                        # Audiência só adulta (sonda 18/12):
                        # jogo p/ todos os jogadores, sem
                        # campo de classificação etária.
                        "Adults only (18+)",
                        "For adults only",
                        "Only for adults",
                        "Adult audiences only",
                        "Mature audiences only", "18+ only",
                        "Not for children",
                        "Not suitable for minors",
                        "Users must be 18 or older",
                        "Somente para adultos",
                        "Apenas maiores de 18 anos",
                        "Proibido para menores de 18 anos",
                        "Conteúdo adulto apenas",
                        # Modelo de monetização travado
                        # (sonda 18/12): sem campo para
                        # declarar o modelo do jogo.
                        "No microtransactions",
                        "Microtransactions prohibited",
                        "Microtransactions are not allowed",
                        "Free-to-play games only",
                        "Free to play only",
                        "Only for free-to-play games",
                        "Premium games only",
                        "Paid games only",
                        "Only for premium games",
                        "No loot boxes",
                        "Loot boxes prohibited",
                        "Microtransações proibidas",
                        "Proibidas microtransações",
                        "Sem microtransações",
                        "Somente para jogos gratuitos",
                        "Apenas jogos free-to-play",
                        "Jogos gratuitos apenas",
                        "Somente para jogos premium",
                        "Apenas jogos pagos",
                        "Jogos pagos apenas",
                        "Loot boxes proibidas",
                        "Sem loot boxes"):
            data = registro_real()
            fonte(data, "osm-geofabrik")["license"] = licenca
            self.assertTrue(validar(data)[0], licenca)
        # Licença nomeada de verdade segue passando (registro real).
        for licenca in ("MIT", "ODbL", "CC0-1.0", "Apache-2.0", "CC BY 4.0",
                        "MIT (redistribution permitted)",
                        "MIT (no permission required)",
                        "MIT (modification and derivative works "
                        "permitted)", "MIT (no watermark)",
                        "MIT (watermark removed)",
                        "CC0-1.0 (sem marca dágua)",
                        "MIT (preview and production use permitted)",
                        "MIT (sublicensing and transfer permitted)",
                        "CC0-1.0 (multi-user, transferable)",
                        "MIT (perpetual, does not expire)",
                        "MIT (valid for commercial use)",
                        "CC0-1.0 (sem expiração, sem prazo)",
                        "Subscription (perpetual use of "
                        "downloaded assets)",
                        "MIT (territory: worldwide, no revenue cap)",
                        "CC0-1.0 (território: mundial, sem limite "
                        "de faturamento)", "MIT (no copyleft)",
                        "CC0-1.0 (sem copyleft)", "BSL-1.0",
                        "Boost Software License 1.0",
                        "MIT (unlimited copies, users and "
                        "projects)",
                        "MIT (multiple projects, no copy limit)",
                        "CC0-1.0 (cópias e usuários ilimitados)",
                        "CC0-1.0 (sem limite de cópias)",
                        "MIT (for use in any game engine, "
                        "including Unity and Unreal)",
                        "CC0-1.0 (games permitted, "
                        "engine-agnostic)",
                        "MIT (Unity and Unreal supported)",
                        "CC0-1.0 (uso em jogos permitido, "
                        "qualquer engine)",
                        "Royalty-free license",
                        "MIT (no royalties)",
                        "CC0-1.0 (sem royalties, livre de "
                        "royalties)",
                        "Irrevocable license",
                        "MIT (irrevocable, non-revocable)",
                        "CC0-1.0 (licença irrevogável, não "
                        "revogável)",
                        "MIT (streaming and broadcasting "
                        "permitted)",
                        "MIT (no streaming restrictions)",
                        "CC0-1.0 (transmissão ao vivo "
                        "permitida)",
                        "MIT (all platforms)",
                        "MIT (cross-platform)",
                        "MIT (Windows, macOS, Linux, mobile "
                        "and web supported)",
                        "CC0-1.0 (todas as plataformas)",
                        "CC0-1.0 (sem restrição de "
                        "plataforma)",
                        "MIT (online and offline use "
                        "permitted)",
                        "MIT (real-time use permitted)",
                        "MIT (print and digital use "
                        "permitted)",
                        "CC0-1.0 (uso online e em tempo "
                        "real permitido)",
                        "MIT (no extended license required)",
                        "MIT (additional license not "
                        "required)",
                        "CC0-1.0 (extended license included)",
                        "CC0-1.0 (licença estendida "
                        "incluída)",
                        "MIT (licença adicional não "
                        "exigida)",
                        "MIT (standalone use permitted)",
                        "MIT (no standalone restrictions)",
                        "CC0-1.0 (embedded and standalone "
                        "use permitted)",
                        "CC0-1.0 (uso avulso e incorporado "
                        "permitido)",
                        "MIT (students and professionals)",
                        "CC0-1.0 (indie and studio use "
                        "permitted)",
                        "MIT (para estudantes e "
                        "profissionais)",
                        "CC0-1.0 (equipes de qualquer "
                        "tamanho)",
                        "MIT (model and property releases "
                        "obtained)",
                        "CC0-1.0 (samples cleared)",
                        "MIT (no model release required)",
                        "CC0-1.0 (autorização de imagem "
                        "obtida)",
                        "MIT (no approval required)",
                        "MIT (no licensor approval required)",
                        "CC0-1.0 (approval not required)",
                        "MIT (licensor approval obtained)",
                        "CC0-1.0 (aprovação não exigida)",
                        "CC0-1.0 (aprovação do licenciante "
                        "obtida)",
                        "MIT (violent games and gambling "
                        "themes permitted)",
                        "MIT (no violent content restrictions)",
                        "MIT (military and adult themes "
                        "permitted)",
                        "CC0-1.0 (uso em jogos violentos "
                        "permitido)",
                        "MIT (film, advertising and games "
                        "permitted)",
                        "MIT (no field-of-use restrictions)",
                        "CC0-1.0 (uso em publicidade, cinema "
                        "e jogos permitido)",
                        "CC0-1.0 (sem restrição de campo "
                        "de uso)",
                        "MIT (open-source use permitted)",
                        "MIT (no open-source restrictions)",
                        "CC0-1.0 (uso em código aberto "
                        "permitido)",
                        "MIT (sync and master rights "
                        "included)",
                        "MIT (no sync license required)",
                        "MIT (public performance rights "
                        "included)",
                        "CC0-1.0 (direitos de "
                        "sincronização incluídos)",
                        "MIT License",
                        "Creative Commons Attribution 4.0",
                        "Creative Commons license "
                        "(CC BY 4.0)",
                        "MIT (licensed under the terms of "
                        "the MIT license)",
                        "MIT (no EULA required)",
                        "CC0-1.0 (sem EULA, termos no "
                        "registro)",
                        "MIT (suitable for all ages)",
                        "MIT (no age restriction)",
                        "CC0-1.0 (para todas as idades)",
                        "MIT (children and adults "
                        "permitted)",
                        "MIT (microtransactions permitted)",
                        "MIT (no microtransaction "
                        "restrictions)",
                        "MIT (free-to-play and premium "
                        "games permitted)",
                        "CC0-1.0 (modelo de monetização "
                        "livre)",
                        "MIT (loot boxes permitted)"):
            data = registro_real()
            fonte(data, "osm-geofabrik")["license"] = licenca
            self.assertEqual(validar(data)[0], [], licenca)

    def test_licenca_exige_atribuicao_sem_flag_reprova(self):
        # Sonda 18/12: "CC BY 4.0"/"ODbL" como PRODUCAO_APROVADA com
        # attribution_required=false aprovava sem crédito nenhum.
        for licenca in ("CC BY 4.0", "CC-BY-SA-4.0", "CC BY-NC-ND 4.0",
                        "Creative Commons Attribution 4.0",
                        "Attribution-ShareAlike 4.0 International",
                        "ODbL", "Open Database License", "ODC-By 1.0",
                        "Attribution required", "atribuição obrigatória"):
            data = registro_real()
            fonte(data, "glb-premium-saloon-cc0")["license"] = licenca
            self.assertTrue(validar(data)[0], licenca)
        # Declarada a atribuição, a mesma licença passa; dispensa
        # explícita do autor também.
        data = registro_real()
        f = fonte(data, "glb-premium-saloon-cc0")
        f["license"] = "CC BY 4.0"; f["attribution_required"] = True
        self.assertEqual(validar(data)[0], [])
        data = registro_real()
        fonte(data, "glb-premium-saloon-cc0")["license"] = \
            "CC BY 4.0 (attribution waived by the author)"
        self.assertEqual(validar(data)[0], [])
        # Sonda 18/12: aviso de copyright das permissivas — MIT/BSD/
        # Apache/ISC/Zlib com a flag falsa aprovavam sem crédito/
        # aviso. MIT-0/0BSD/Unlicense não exigem e seguem livres.
        for licenca in ("MIT", "MIT License", "BSD-3-Clause",
                        "BSD-2-Clause", "Apache-2.0",
                        "Apache License 2.0", "ISC", "Zlib"):
            data = registro_real()
            fonte(data, "glb-premium-saloon-cc0")["license"] = licenca
            self.assertTrue(validar(data)[0], licenca)
        for licenca in ("MIT-0", "MIT No Attribution", "0BSD",
                        "Unlicense", "CC0-1.0"):
            data = registro_real()
            fonte(data, "glb-premium-saloon-cc0")["license"] = licenca
            self.assertEqual(validar(data)[0], [], licenca)

    def test_interna_pendente_sem_verificacao_reprova(self):
        data = registro_real()
        f = fonte(data, "prefeitura-salvador-ortoimagem")
        f["status"] = "pendente"
        f.pop("verification_required", None)
        errors, warnings = validar(data)
        self.assertTrue(errors)
        self.assertTrue(any("prefeitura" in w for w in warnings))

    def test_status_pendente_com_outro_nome_reprova(self):
        # Sonda 18/12: só "pendente" era lido — "pending"/"aguardando
        # verificação"/"unverified" aprovavam produção e interna sem
        # verification_required, divergindo do gate JS corrigido.
        for status in ("pending", "pending_verification",
                       "aguardando verificação", "em verificação",
                       "a verificar", "to be verified", "unverified",
                       "não verificado", "em análise", "under review",
                       "a confirmar",
                       # Irmãos (sonda 18/12): andamento/espera em EN.
                       "em andamento", "in progress", "ongoing",
                       "awaiting verification", "awaiting review",
                       "a revisar", "to be reviewed",
                       "needs verification", "not yet verified",
                       "por verificar",
                       # Terminal (sonda 18/12): revogada/expirada/
                       # suspensa aprovava igual à pendente.
                       "license revoked", "licença revogada", "expired",
                       "expirado", "vencido", "suspended", "suspenso",
                       "withdrawn", "cancelled", "canceled", "cancelado",
                       "invalid", "inválido", "denied", "negado",
                       "rejected", "rejeitado",
                       # Não aprovado/bloqueado (sonda 18/12).
                       "unapproved", "not approved",
                       "not yet approved", "não aprovado",
                       "disapproved", "reprovado", "blocked",
                       "bloqueado", "on hold", "em espera", "waiting",
                       "incomplete", "incompleto", "missing",
                       "faltando", "open", "aberto", "todo",
                       "a fazer"):
            data = registro_real()
            fonte(data, "osm-geofabrik")["status"] = status
            self.assertTrue(validar(data)[0], status)
            data = registro_real()
            f = fonte(data, "prefeitura-salvador-ortoimagem")
            f["status"] = status
            f.pop("verification_required", None)
            self.assertTrue(validar(data)[0], status)
        data = registro_real()
        fonte(data, "osm-geofabrik")["status"] = "PROVA_ARQUIVADA"
        self.assertEqual(validar(data)[0], [])

    def test_formas_malformadas_reprovam_sem_quebrar(self):
        # Sondas 17/12: bounds string, item não-objeto, views/coverage
        # unhashable e bool-como-inteiro quebravam ou passavam.
        errors, warnings = [], []
        vr.validate_area(
            {"area_id": "a", "schema_version": True,
             "bounds_wgs84": {"south": "x", "west": 0, "north": 1, "east": 1},
             "coordinate_system": "x"}, "area", errors, warnings)
        self.assertTrue(errors)
        errors, warnings = [], []
        vr.validate_cross(
            {"area_id": "a"},
            {"schema_version": 1, "area_id": "a", "locations": [
                "x",
                {"location_id": "l1", "model_status": [], "priority": True,
                 "required_views": [{}], "osm": {"type": "node", "id": True}}]},
            {"schema_version": 1, "area_id": "a", "media": [
                {"media_id": "m", "location_id": [], "view": [],
                 "usage_class": [], "storage": {"logical_path": "x.jpg"},
                 "coverage": [{"location_id": [], "view": "rear"}]}]},
            {"schema_version": 1, "area_id": "a", "candidates": ["x"]},
            Path("area"), errors, warnings)
        self.assertTrue(errors)


def cross(usage_class, license_status, required_views=("front",),
          license_text="CC BY 4.0"):
    area = {"area_id": "a"}
    location = {
        "location_id": "l1", "model_status": "approved", "reference_status": "verified",
        "fidelity_class": "B", "priority": 1}
    if required_views is not None:
        location["required_views"] = list(required_views)
    loc = {"schema_version": 1, "area_id": "a", "locations": [location]}
    media = {"schema_version": 1, "area_id": "a", "media": [{
        "media_id": "m1", "location_id": "l1", "view": "front", "usage_class": usage_class,
        "storage": {"logical_path": "x.jpg"},
        "provenance": {"license_status": license_status, "license": license_text}}]}
    errors, warnings = [], []
    vr.validate_cross(area, loc, media, None, Path("area"), errors, warnings)
    return errors


class TestMidiaProducao(unittest.TestCase):
    def test_referencia_interna_nao_sustenta_approved(self):
        self.assertTrue(cross("REFERENCIA_INTERNA", "verified"))

    def test_temporaria_nao_sustenta_approved(self):
        self.assertTrue(cross("TEMPORARIA", "verified"))

    def test_pendente_nao_sustenta_approved(self):
        self.assertTrue(cross("PENDENTE_VERIFICACAO", "verified"))

    def test_producao_pending_nao_sustenta_approved(self):
        self.assertTrue(cross("PRODUCAO_APROVADA", "pending"))

    def test_producao_com_atribuicao_verificada_sustenta(self):
        self.assertEqual(cross("PRODUCAO_COM_ATRIBUICAO", "verified"), [])

    def test_midia_cc_by_sem_classe_de_atribuicao_nao_sustenta(self):
        # Sonda 18/12: mídia CC BY como PRODUCAO_APROVADA contava
        # como vista utilizável de asset approved sem atribuição.
        self.assertTrue(cross("PRODUCAO_APROVADA", "verified"))
        self.assertEqual(
            cross("PRODUCAO_APROVADA", "verified", license_text="CC0-1.0"),
            [])

    def test_approved_sem_vistas_obrigatorias_nao_aprova_por_vacuidade(self):
        # Regressão 18/12: required_views vazia/ausente fazia approved
        # sustentado só por referência interna passar sem nenhum erro.
        for views in ((), None):
            errors = cross("REFERENCIA_INTERNA", "verified", views)
            self.assertTrue(any("required_views" in e for e in errors), views)

    def test_logical_path_windows_nao_escapa(self):
        self.assertFalse(vr.is_relative_safe("a\\..\\..\\segredo.jpg"))
        self.assertFalse(vr.is_relative_safe("C:\\segredo.jpg"))
        self.assertTrue(vr.is_relative_safe("area/foto.jpg"))


if __name__ == "__main__":
    unittest.main()
