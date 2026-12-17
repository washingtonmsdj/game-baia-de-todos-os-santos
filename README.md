# Bay of All Saints — Salvador em Mundo Aberto

> **Nome do jogo:** Bay of All Saints  
> **Tagline:** *Todos têm um preço. Ninguém é santo.*

Jogo de ação em mundo aberto ambientado em Salvador, Bahia, Brasil.

O MVP atual está concentrado no corredor **Cidade Alta / Elevador Lacerda / Praça Cairu / Mercado Modelo / Cidade Baixa / waterfront**.

O objetivo de longo prazo é construir uma Salvador ampla, reconhecível e sistêmica, com carros, pedestres, NPCs, trânsito, missões, atividades e expansão por bairros — sem transformar a cidade real em uma restrição que prejudique a jogabilidade.

**Estado em 17/12/2026 (consolidado até 16/12):** o projeto é um vertical slice urbano avançado e jogável em protótipo Three.js/Rapier, com ruas autorais rev. 10 e costa autoral ainda candidatas (`approved=false`). O gargalo atual é integração e produto — build canônico, loop jogável curto e decisão formal sobre a engine — não gerar mais cidade. O detalhamento está na primeira seção de [`docs/PROJECT_STATUS.md`](docs/PROJECT_STATUS.md).

## Comece por aqui

Para entender o estado atual sem depender de conversas anteriores:

1. [`AGENTS.md`](AGENTS.md)
2. [`docs/PROJECT_STATUS.md`](docs/PROJECT_STATUS.md) — comece pela consolidação de 17/12/2026, no topo
3. [`prototypes/threejs-water-lab/README.md`](prototypes/threejs-water-lab/README.md) — como rodar o protótipo jogável, controles e parâmetros opt-in
4. [`docs/PROJECT_VISION.md`](docs/PROJECT_VISION.md)
5. [`docs/GAMEPLAY_FIDELITY_POLICY.md`](docs/GAMEPLAY_FIDELITY_POLICY.md)
6. [`docs/AUTHORED_STREETS.md`](docs/AUTHORED_STREETS.md) — ruas autorais até a rev. 10 candidata
7. [`docs/COSTA_AUTORAL.md`](docs/COSTA_AUTORAL.md) — costa, cais, píeres, nado e barco candidatos
8. [`docs/CAMERA_MODES.md`](docs/CAMERA_MODES.md) — top-down, terceira e primeira pessoa
9. [`docs/CODEX_HANDOFF.md`](docs/CODEX_HANDOFF.md)

`docs/PROJECT_STATUS.md` é o documento vivo que registra estado atual, candidatas, blockers e próximos passos. Seções antigas dele são histórico e não devem ser lidas como estado atual quando a consolidação do topo disser outra coisa.

A configuração única de avaliação do vertical slice é o **build canônico v0**, registrado como **candidato declarado, pendente de aprovação formal** em [`docs/BUILD_CANONICO.md`](docs/BUILD_CANONICO.md) (registro legível por máquina em `docs/reports/canonical/boas-slice-v0.json`). Registrá-lo não promove ruas rev. 10, costa nem performance, que seguem `approved=false`.

## Princípio central

A meta não é reproduzir Salvador de forma cadastral ou milimétrica.

O projeto busca:

> **uma Salvador reconhecível, estruturalmente coerente e divertida de jogar.**

OSM, DEM, Aleph e referências reais são usados para controle estrutural. A geometria final pode receber adaptações locais justificadas para:

- dirigibilidade;
- circulação do jogador;
- NPCs/pedestres;
- colisão;
- câmera;
- navegação;
- tráfego;
- missões;
- performance.

Uma diferença entre a referência real e o Blender não é automaticamente um erro.

Leia a política completa em [`docs/GAMEPLAY_FIDELITY_POLICY.md`](docs/GAMEPLAY_FIDELITY_POLICY.md).

## Foco atual do desenvolvimento

A base estrutural e o vertical slice urbano já existem em protótipo. O foco atual é integração, validação e produto, antes de expandir Salvador em grande escala:

1. congelar um **build canônico** do vertical slice, com uma única configuração padrão reproduzível;
2. fechar o gate humano das candidatas de ruas autorais rev. 10 e da costa autoral, sem promovê-las só por gates automáticos;
3. provar um loop jogável curto e divertido no corredor Lacerda–Mercado Modelo, com início, conflito, recompensa e fim;
4. decidir formalmente o papel do Three.js: laboratório, engine do MVP web ou engine do produto;
5. medir performance e boot no build canônico, com janela em foco e hardware-alvo declarado;
6. reduzir peso e duplicação de dados/releases e completar o streaming real por setor;
7. consolidar os gates em um comando único de validação;
8. só depois expandir Salvador em grande escala e investir em arte pesada.

## Cena Blender

A cena oficial atual está versionada em Git LFS sob `blender/`.

Caminho, SHA-256 e revisão ativa estão em [`docs/PROJECT_STATUS.md`](docs/PROJECT_STATUS.md). Na consolidação de 17/12/2026, sem evidência nova de promoção, permaneciam as referências de produção/runtime em B30, autoria registrada em B41 e validação em B56, com a candidata local B57 de 14/12 ainda não aprovada.

O projeto preserva separação entre:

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

A nomenclatura pode evoluir; a separação de responsabilidades deve permanecer.

## Mundo real × mundo jogável

### Deve permanecer altamente reconhecível

- relação Cidade Alta/Cidade Baixa;
- Elevador Lacerda;
- Praça Tomé de Sousa;
- Praça Cairu;
- Mercado Modelo;
- marcos principais;
- eixos das vias;
- escarpa;
- coastline/cais;
- relação da cidade com a Baía.

### Pode ser adaptado quando necessário

- largura útil de pista;
- raio de curva;
- inclinação/transições;
- largura navegável de calçada;
- degraus/rampas;
- colisores;
- corredores de NPCs;
- áreas de manobra;
- acessos e rotas de gameplay.

Adaptações devem ser locais, mínimas, registradas e testadas.

## Carros e tráfego

OSM informa a estrutura real das ruas, mas não é uma rede completa de tráfego de videogame.

O projeto deverá ter dados próprios para:

```text
lanes
direction
intersections
turn_connections
speed_zones
traffic_lights
crosswalks
spawns
parking
traffic_priority
```

## Pedestres e NPCs

Calçada visual não deve ser confundida com navmesh.

A navegação deverá representar conexões funcionais entre:

```text
sidewalk
crosswalk
steps
ramp
plaza
building_entrance
elevator
poi
restricted_area
```

## Colisão

Colisão deve ser previsível e mais simples que a geometria visual.

Exemplos esperados:

- escada visual com rampa de colisão;
- fachada detalhada com collider simplificado;
- calçada irregular com superfície caminhável limpa.

## Engine

A engine definitiva ainda **não foi escolhida formalmente**.

Na prática, o protótipo jogável atual roda em **Three.js + Rapier + Vite** (`prototypes/threejs-water-lab/`). É a engine de fato do vertical slice, mas ainda não há registro de decisão de que ela seja a engine do produto. Godot, Unity e Unreal continuam alternativas possíveis, e o pipeline de mundo deve permanecer o mais neutro possível até essa decisão.

A decisão deve ser tomada sobre o build canônico do vertical slice, comparando:

- personagem e animação;
- veículos;
- IA de pedestres/trânsito;
- navegação;
- streaming;
- iluminação;
- performance no hardware-alvo;
- manutenção do pipeline;
- custo de migrar dados, colisão e simulação já provados.

## Vertical slice prioritário

```text
Cidade Alta
→ Elevador Lacerda
→ Praça Cairu
→ Mercado Modelo
→ Cidade Baixa / waterfront
```

Esse trecho já prova, em protótipo e com vários sistemas ainda opt-in ou candidatos:

- caminhada e colisão no corredor e na rede autoral candidata;
- câmera top-down, terceira pessoa e primeira pessoa;
- veículo controlável experimental (`?vehicle=1`);
- veículos IA, tráfego, sinais e travessias;
- NPCs/pedestres em modos de grafo real e de rede de calçada;
- conectividade pedonal e veicular medida por gates e testes reais registrados;
- costa, água, nado, mergulho e barco candidatos;
- HUD, minimapa, bússola, objetivo/tutorial, save de missão, pausa e configurações;
- vida visual, clima/áudio e qualidade adaptativa.

Ainda falta provar, antes da expansão grande:

- um build canônico único, sem depender de combinação manual de parâmetros de URL;
- um loop de jogo curto completo e divertido;
- performance e boot estáveis no hardware-alvo, com streaming real por setor;
- aprovação humana das candidatas de ruas e costa;
- avatar/personagem definitivo e animação;
- distribuição web com orçamento de download definido.

## Dados geográficos e Aleph

O projeto utiliza Aleph como ferramenta externa de aquisição/proveniência geográfica.

Revisão pinada:

`Belluxx/Aleph@d24c61507481a91a0dd6afac4f97626a4e5ea780`

Captura histórica recuperada do MVP:

```text
data/aleph/aleph-20260924T205631Z-aqqo7pkx/
  manifest.json
  map.osm
  terrain.tif
```

Ferramentas principais:

```text
tools/aleph/inspect_capture.py
tools/georef/solve_osm_blender_fit.py
tools/world/run_structural_pipeline.py
tools/world/extract_osm_structure.py
tools/world/audit_osm_topology.py
tools/world/build_blender_structure_reference.py
tools/world/compare_scene_reference_alignment.py
tools/terrain/audit_dem.py
tools/terrain/compare_dem_osm_coverage.py
tools/terrain/audit_road_profiles.py
tools/terrain/fit_dem_blender_vertical.py
tools/terrain/analyze_vertical_domains.py
tools/world/build_coast.py
tools/world/package_authored_network.py
tools/world/extract_facades.py
tools/world/trim_buildings.py
```

A ortoimagem da Prefeitura de Salvador é usada apenas como referência de medição para traçado e plantas candidatas. Os tiles não devem ser salvos nem redistribuídos como ativo do jogo; o uso comercial é proibido e a Prefeitura deve ser citada, conforme registrado em [`docs/AUTHORED_STREETS.md`](docs/AUTHORED_STREETS.md).

A coleção `SOURCE_GEOREF | STRUCTURAL_REFERENCE` é somente referência e não deve ser automaticamente transformada em arte final.

## Referências visuais

Referências fotográficas são apoio secundário. A prioridade é integração, gameplay e validação do vertical slice; referência visual entra quando um marco, fachada ou traçado precisa de evidência.

O catálogo permanece disponível quando detalhe arquitetônico for necessário, mas não deve bloquear terreno, vias, colisão, navegação ou gameplay.

## Política de desenvolvimento

Todo trabalho importante deve permanecer reproduzível:

- scripts versionados;
- relatórios versionados;
- revisões Blender rastreáveis;
- mudanças de direção registradas;
- handoffs atualizados;
- incertezas explícitas;
- operações destrutivas evitadas.

Mudanças materiais de direção devem atualizar [`docs/PROJECT_STATUS.md`](docs/PROJECT_STATUS.md) e os documentos afetados no mesmo ciclo.

## Idioma

O nome do jogo permanece em inglês: **Bay of All Saints**.

Documentação, relatórios, handoffs e notas de desenvolvimento são mantidos em **português**.