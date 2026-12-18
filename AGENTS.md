# AGENTS.md — Bay of All Saints

Estas instruções se aplicam a todo o repositório.

## Idioma

- Nome do jogo: **Bay of All Saints**.
- Documentação, relatórios, commits de projeto e handoffs: português.
- Identificadores de código existentes podem permanecer em inglês ou manter nomes históricos por compatibilidade.

## Estado atual (17/12/2026, ondas de integração sobre a consolidação até 16/12)

O projeto é um **vertical slice urbano avançado e jogável em protótipo**, com
runtime em Three.js, física Rapier e build Vite em
`prototypes/threejs-water-lab/`, concentrado no corredor Cidade Alta /
Elevador Lacerda / Praça Cairu / Mercado Modelo / Cidade Baixa / waterfront.
A fonte viva do estado é a primeira seção de `docs/PROJECT_STATUS.md`
(ondas de 17/12/2026); seções antigas desse arquivo e handoffs de
outubro–novembro são histórico, não estado atual, quando a seção do
topo disser outra coisa.

Estados de aprovação que nenhuma edição documental ou gate automático altera:

- ruas autorais rev. 10: **candidatas**, `approved=false`, até gate humano;
- costa autoral: **candidata** opt-in (`?costa=1`), `approved=false`;
- relatório de performance de 16/12: `candidate`, `approved=false`;
- build canônico v0: **candidato declarado, pendente de aprovação formal** —
  registrá-lo ou usá-lo para testar não promove nenhuma candidata acima;
- Blender: produção/runtime em B30, autoria registrada em B41, validação em
  B56 e candidata local B57, sem promoção registrada na consolidação.

## Prioridade atual

O gargalo atual é **integração e produto**, não gerar mais cidade. Nesta
ordem:

1. congelar e registrar o build canônico v0 do vertical slice (uma única
   configuração padrão reproduzível, com limitações declaradas);
2. tornar o pacote de runtime reproduzível fora do PC de autoria;
3. provar um loop jogável curto no corredor Lacerda–Mercado Modelo, com
   início, conflito, recompensa e fim;
4. integrar a simulação (tráfego, NPCs/pedestres) à rede autoral, sem fingir
   integração onde ela ainda não existe;
5. fechar o gate humano das candidatas (ruas rev. 10, costa, performance),
   sem promovê-las só por gates automáticos;
6. medir performance/boot no build canônico, com janela em foco e
   hardware-alvo declarado (o papel inicial do Three.js já foi decidido
   em 17/12 — decisão D3 parcial, abaixo; a engine definitiva segue aberta);
7. só depois expandir Salvador em grande escala e investir em arte pesada.

Isso não aposenta a fidelidade estrutural: ela continua sendo a regra de
qualidade do mundo e a ordem de correção quando o trabalho for estrutural
(Blender, pipeline de mundo, geometria), nesta ordem:

1. georreferenciamento XY;
2. coerência vertical DEM ↔ Blender;
3. terreno/relevo;
4. coastline, cais e waterfront;
5. ruas, cruzamentos e áreas pedonais;
6. escadarias, contenções e calçadas;
7. footprints e implantação dos edifícios;
8. superfícies funcionais para jogador, carros e NPCs;
9. Hero assets e detalhe visual;
10. referências fotográficas apenas quando realmente necessárias para detalhe arquitetônico.

Não atrasar correções estruturais para procurar imagens de fachada.

**Fidelidade não significa réplica milimétrica.** O mundo real é referência; a geometria final deve ser uma Salvador reconhecível, coerente e jogável. Nunca corrigir uma divergência apenas para reduzir RMS/offset se a mudança não melhorar identidade, continuidade espacial ou gameplay.

## Runtime Three.js/Rapier/Vite

O jogo jogável de hoje vive em `prototypes/threejs-water-lab/`:

- **Three.js** renderiza a cidade oficial em setores, ruas autorais, costa,
  água, HUD/minimapa e vida visual; **Rapier** (vendorizado em
  `prototypes/threejs-water-lab/vendor/rapier3d-compat/`) é a física do
  jogador, do veículo experimental e das colisões; **Vite** é o dev server e
  o bundler (`npm run dev`, `npm run build`).
- `prototypes/threejs-water-lab/src/main.js` compõe os sistemas. Vários já
  estão ligados, mas parte só entra por parâmetro opt-in de URL (ex.:
  `?ruas=1`, `?costa=1`, `?water=1`, `?vehicle=1`, `?traffic=1`,
  `?npc=calcada`). Sem o build canônico v0 aprovado, nenhuma combinação de
  parâmetros deve ser descrita como "o jogo" oficial; a tabela de parâmetros
  e controles fica no README do protótipo.
- Rodar o jogo exige o pacote de runtime gerado (`/world/runtime.json` +
  release), produzido pelo pipeline a partir da fonte ativa declarada em
  `world/areas/mvp-centro-lacerda/production.json`. Sem ele, a tela mostra o
  erro de pacote ausente — `npm run check` verde não prova que o jogo abre.
- Simulação e contratos devem permanecer o mais independentes possível do
  renderizador: decisão D3 parcial de 17/12 fixa o Three.js como engine
  inicial (máximo do motor, água e céu como pauta de qualidade), com
  núcleos puros agnósticos para não travar uma engine futura.
- Não declarar sistema "não conectado" sem conferir o `main.js` atual, nem
  aplicar patch de ligação antigo sem verificar se ele já foi aplicado.
- Medição de FPS/performance só vale com a janela do jogo em foco e
  hardware-alvo declarado; número sem essas condições é pendência, não
  medição.

## Antes de alterar o runtime

Leia, nesta ordem:

1. `docs/PROJECT_STATUS.md` (primeira seção, ondas de 17/12/2026);
2. `prototypes/threejs-water-lab/README.md` (como rodar, controles,
   parâmetros opt-in e validação);
3. `docs/BUILD_CANONICO.md` — registro do build canônico v0 candidato
   (pendente de aprovação formal). Se esse arquivo ainda não existir no seu
   clone, trate a ausência como pendência declarada e não invente uma
   configuração canônica por conta própria;
4. `docs/AUTHORED_STREETS.md` quando o trabalho tocar ruas autorais/rede do
   MVP (rev. 10 candidata, `approved=false`);
5. `docs/COSTA_AUTORAL.md` quando tocar costa, cais, píeres, água, nado ou
   barco (candidata, `approved=false`);
6. `docs/CAMERA_MODES.md` quando tocar câmera (top-down, terceira e primeira
   pessoa; a decisão de produto é terceira pessoa no jogo final, com abertura
   ainda top-down);
7. `docs/GAMEPLAY_FIDELITY_POLICY.md` para critérios de fidelidade ×
   jogabilidade;
8. `prototypes/threejs-water-lab/scripts/README.md` antes de criar ou
   catalogar script de teste/smoke.

## Antes de alterar o Blender

Leia, nesta ordem:

1. `docs/PROJECT_STATUS.md`;
2. `docs/PROJECT_VISION.md`;
3. `docs/GAMEPLAY_FIDELITY_POLICY.md`;
4. `docs/BLENDER_WORKFLOW.md`;
5. `docs/BLENDMCP_FALLBACK.md`;
6. `docs/CODEX_HANDOFF.md`;
7. `docs/STRUCTURAL_FIDELITY_PIPELINE.md`;
8. `docs/CODEX_STRUCTURE_HANDOFF.md`;
9. `docs/GEOREFERENCE_FIT_PIPELINE.md`;
10. `docs/DEM_BLENDER_VERTICAL_FIT.md`;
11. `docs/OSM_TOPOLOGY_QA.md`;
12. `docs/TERRAIN_ROAD_QA.md`;
13. `docs/SCENE_REFERENCE_ALIGNMENT_QA.md`;
14. `docs/WORLD_DATA_ACQUISITION.md`;
15. `docs/DATA_PROVENANCE.md`;
16. `docs/REFERENCE_PRODUCTION_PIPELINE.md` quando o trabalho realmente depender de imagem;
17. `world/areas/mvp-centro-lacerda/README.md` quando trabalhar no MVP atual;
18. `docs/AUTHORED_STREETS.md` e `docs/COSTA_AUTORAL.md` quando a cena tocar
    ruas autorais ou waterfront que o runtime consome como candidatas.

## Fonte de verdade

- Scripts e documentação versionados no GitHub são a fonte de verdade do pipeline e das decisões do projeto.
- Mudanças relevantes de direção, critérios de aceitação, arquitetura ou fluxo devem atualizar docs/handoffs no mesmo ciclo de trabalho.
- O projeto não deve depender de contexto de conversa para preservar decisões importantes.
- `.blend` de revisão oficial sob `blender/` pode ser versionado via Git LFS conforme a política atual; preservar revisões e não sobrescrever uma base validada sem motivo.
- OSM IDs e a transformação geográfica registrada são a referência estrutural do mundo real, não necessariamente a geometria final jogável.
- IDs de locais de produção são os `location_id` em `world/areas/*/locations.json`.
- Objetos vinculados a locais devem usar a custom property `boas_location_id` quando o binding for implementado/validado.
- Dados-fonte, referências/proxies, geometria visual final e camadas de gameplay devem permanecer semanticamente separados.

## Fidelidade da cidade

O projeto busca alta fidelidade de Salvador, especialmente em:

- ruas e cruzamentos;
- calçadas, ladeiras e escadarias;
- relevo Cidade Alta/Cidade Baixa;
- coastline, cais e limite terra/água;
- posição e footprint dos edifícios;
- relação espacial entre marcos reais.

Não deslocar geografia para acomodar um modelo sem registrar e justificar a correção.

Ao detectar uma divergência, classificar antes de agir:

- `KEEP_REAL_REFERENCE` — referência confirmada; manter como controle;
- `KEEP_GAMEPLAY` — diferença intencional/aceitável para gameplay;
- `ADAPT_LOCAL` — adaptação local justificada;
- `SOURCE_LIMITATION` — limitação da fonte;
- `NEEDS_REVIEW` — evidência insuficiente;
- `ERROR` — erro inequívoco.

Não converter automaticamente toda divergência em `ERROR`.

## Jogabilidade é requisito estrutural

O chão, ruas e circulação precisam funcionar para um jogo, não apenas coincidir com o mundo real.

Antes de uma correção estrutural, avaliar impacto em:

- personagem a pé;
- veículos;
- NPCs/pedestres;
- câmera;
- colisão;
- navegação;
- tráfego;
- missões/perseguições;
- performance.

Adaptações locais de largura, inclinação, raio de curva, degraus, transições, calçadas e acessos são permitidas quando resolvem problema comprovável e preservam a identidade do lugar.

A geometria visual não deve acumular todas as responsabilidades. Manter, quando implementadas, separações equivalentes a:

```text
SOURCE_GEOREF
REFERENCE_OSM
REFERENCE_TERRAIN
ENVIRONMENT_FINAL
GAMEPLAY_TERRAIN
ROAD_DRIVEABLE
SIDEWALK_WALKABLE
NAVIGATION_HINTS
COLLISION
HERO
WATER
STREAMING
```

Detalhes e critérios estão em `docs/GAMEPLAY_FIDELITY_POLICY.md`.

## Engine e interoperabilidade

Decisão D3 parcial de Ordax em 17/12/2026: o jogo é **inicialmente para
Three.js** (com Rapier e Vite), usando o máximo do motor — água e céu são
pauta principal de qualidade. Uma engine melhor é hipótese futura, quando
houver hardware para isso; a decisão definitiva continua aberta. Não
introduzir dependência estrutural desnecessária de outra engine (Godot,
Unity, Unreal) nesta fase, nem acoplar os núcleos puros ao Three.js.

Manter:

- unidade métrica consistente;
- origem documentada;
- transforms controlados;
- IDs/nomenclatura estáveis;
- colisores separados;
- metadados estruturados;
- mundo divisível em setores;
- exportação interoperável quando apropriada.

A decisão definitiva sobre a engine será feita a partir do vertical slice
já existente — build canônico, loop provado, navegação, tráfego, streaming e
performance medidos —, não por preferência abstrata. Até lá, investimento
pesado que só vale numa das hipóteses (ex.: avatar animado definitivo, mira)
deve ser sinalizado como aposta, não como caminho fechado; investimento em
água/céu no Three.js é pauta decidida (D3 parcial), não aposta.

## Pipeline estrutural obrigatório

Quando `map.osm`, `terrain.tif` e o `.blend` estiverem disponíveis localmente, preferir:

```bash
python -P tools/world/run_structural_pipeline.py \
  --osm CAMINHO/map.osm \
  --dem CAMINHO/terrain.tif \
  --hints docs/reports/blender/georef_hints.json \
  --audit-road-profiles \
  --output-dir artifacts/structural-pipeline/mvp-centro-lacerda
```

O pipeline gera estrutura OSM, QA topológico, auditoria do DEM, QA opcional das vias, fit XY e referência estrutural Blender.

Antes de corrigir a cena, revisar `osm_topology_audit.json` e `georef_fit.json`.

### Fit vertical do terreno

Depois de fechar o fit XY, exportar amostras reais da mesh de terreno:

```bash
blender CENA.blend --background \
  --python tools/blender/export_terrain_samples.py \
  -- --output docs/reports/blender/terrain_samples.json
```

Se a seleção automática incluir objetos indevidos, repetir com `--include-regex` explícito.

Então estimar a relação vertical:

```bash
python -P tools/terrain/fit_dem_blender_vertical.py \
  --samples docs/reports/blender/terrain_samples.json \
  --fit artifacts/structural-pipeline/mvp-centro-lacerda/georef_fit.json \
  --dem CAMINHO/terrain.tif \
  --output docs/reports/blender/terrain_vertical_fit.json
```

Revisar escala, offset e maiores resíduos. Nunca aplicar escala/offset Z global automaticamente apenas porque o fit foi calculado.

### Comparação da cena com a referência

Depois de importar `SOURCE_GEOREF | STRUCTURAL_REFERENCE`, gerar novamente `structural_scene_audit_before.json` com a versão atual de `tools/blender/audit_structural_scene.py` e executar:

```bash
python -P tools/world/compare_scene_reference_alignment.py \
  --scene-audit docs/reports/blender/structural_scene_audit_before.json \
  --reference artifacts/structural-pipeline/mvp-centro-lacerda/structural_reference.json \
  --output docs/reports/blender/scene_reference_alignment.json
```

Só investigar automaticamente entidades com OSM ID explícito nos dois lados. Nunca criar correspondência de entidade por semelhança de nome.

A coleção `SOURCE_GEOREF | STRUCTURAL_REFERENCE` é somente referência. Nunca convertê-la silenciosamente em arte final.

## Referências visuais

Referências visuais são secundárias nesta fase. Quando forem necessárias:

```bash
python -P tools/references/validate_registry.py --root .
python -P tools/references/reference_gaps.py --area mvp-centro-lacerda
python -P tools/references/build_gallery.py --area mvp-centro-lacerda --media-root world-reference
```

Use apenas referências catalogadas no `media-manifest.json` da área (ex.:
`world/areas/mvp-centro-lacerda/media-manifest.json`) e respeite `usage_class`/proveniência.

Regras obrigatórias:

- não inventar imagem ausente;
- não tratar imagem sem licença/origem como referência aprovada;
- não promover Hero asset para `approved` sem as vistas mínimas definidas;
- não versionar o acervo visual/geográfico pesado no Git comum;
- usar `coverage` para uma mesma mídia que documenta vários locais, sem duplicar o binário.

## Aleph e geografia

Aleph é ferramenta externa de aquisição/proveniência, atualmente pinada em:

`Belluxx/Aleph@d24c61507481a91a0dd6afac4f97626a4e5ea780`

A captura histórica do MVP recuperada é:

`aleph-20260924T205631Z-aqqo7pkx`

Não implementar merge automático de novas áreas até a transformação mundo real → Blender estar verificada por múltiplos anchors e registrada com erro residual.

## Revisões Blender

- preservar arquivo anterior;
- salvar nova revisão quando houver mudança real que justifique nova revisão;
- evitar operações destrutivas ocultas;
- validar reabertura;
- gerar relatórios;
- manter `HERO`, `GAMEPLAY`, `SOURCE_GEOREF`, referência geográfica, colisão/navegação e geometria final semanticamente separadas;
- corrigir estrutura antes de decoração;
- não criar nova cópia `.blend` apenas para alterar número de revisão quando nenhuma mudança de cena ocorreu.

## Validação antes de commit/PR

Executar no mínimo, conforme o que foi alterado — Python **e** runtime,
quando os dois forem tocados:

```bash
# Pipeline/documentação (raiz do repositório)
python -P -m compileall -q tools tests
python -P -m unittest discover -s tests -p "test_*.py" -v
python -P tools/references/validate_registry.py --root .

# Runtime Three.js/Rapier/Vite
cd prototypes/threejs-water-lab
npm run check        # validate + build
```

PR/push tocando o lab dispara a CI de JS (`.github/workflows/validate-runtime.yml`: check + testes rápidos + pesados em shards + manifesto); smoke/prova/passe novo exige entrada em `prototypes/threejs-water-lab/scripts/manifesto-smokes.json`, senão o validador reprova.

`npm run check` verde valida estrutura e build; não prova que o jogo abre
sem o pacote de runtime nem substitui smoke vivo. Quando a alteração tocar
comportamento jogável, rodar também o smoke aplicável com Vite ativo (ver
`prototypes/threejs-water-lab/README.md`) ou declarar explicitamente que o
smoke ficou pendente e por quê. Registrar comando e resultado no handoff;
falha pré-existente fora do escopo é bloqueio com evidência, nunca motivo
para afrouxar assert.

Se uma captura Aleph foi usada, gerar/atualizar seu `source_summary.json` e, quando existir `terrain.tif`, o `dem_audit.json`.

Se uma revisão Blender foi aplicada, exportar os relatórios da cena antes de declarar a revisão concluída.

## Regra anti-gambiarra

Não resolver problema estrutural por:

- offset manual sem metadado;
- reescala Z global sem fit/revisão;
- renomeação em massa;
- duplicação de geometria sem necessidade;
- path absoluto versionado;
- número aproximado apresentado como medido;
- largura de rua inventada quando a fonte não fornece;
- edição silenciosa do DEM-fonte;
- substituição silenciosa de fonte de dados;
- uso de decoração para esconder desalinhamento estrutural;
- correspondência automática entre asset e feature real sem ID/proveniência confiável;
- deformação do mundo apenas para reduzir uma métrica sem ganho de identidade ou gameplay;
- usar a malha visual detalhada como collider/navmesh por conveniência quando isso prejudicar estabilidade ou performance;
- fallback silencioso no runtime que troque candidata ausente/inválida por
  dado antigo sem declarar no snapshot/log;
- flag opt-in nova sem registro no README do protótipo e sem entrar na
  decisão do build canônico;
- promover candidata (ruas, costa, performance, build v0) por gate
  automático, playtest informal ou edição de documentação.

Quando uma informação ainda não foi verificada, mantê-la explicitamente como `null`, `candidate`, `partial` ou `pending` conforme o contrato correspondente.

## Sessão Blender visível

- usar somente uma instância/janela do Blender durante alterações de cena;
- executar mutações ao vivo nessa janela para que o usuário acompanhe;
- manter OrdaX e, quando ativo, BlendMCP na mesma instância;
- não usar Blender background/segunda janela para modificar geometria;
- headless fica restrito a validações read-only/CI.


## Contrato de produção Blender → runtime

- Antes de exportar/integrar, ler `world/areas/mvp-centro-lacerda/production.json`
  e `docs/MVP_PRODUCTION_PIPELINE.md`. Esse contrato decide fonte ativa e perfil.
- Não escolher `.blend` pelo maior sufixo/mtime nem repetir caminhos em carregadores.
- Usar o wrapper `automation/blender/export_active_world.py` via MCP na única janela.
- Promover arquivo/hash somente após salvar revisão real e conferir a alteração.
- Geometria glTF já está em `(X,Z,-Y)`: não adicionar escala negativa ao mundo.
- GLBs, setores e colisão de runtime são derivados; regenerar pelo pipeline.
- Novos assets reutilizáveis têm arquivo próprio e ID. Hero assets existentes não
  devem ser separados/reparentados sem migração que preserve dependências.
- Não substituir fonte ausente por terreno, prédios ou veículos fictícios.
