# Bay of All Saints — Salvador em Mundo Aberto

> **Nome do jogo:** Bay of All Saints  
> **Tagline:** *Todos têm um preço. Ninguém é santo.*

Jogo de ação em mundo aberto ambientado em Salvador, Bahia, Brasil.

O MVP atual está concentrado no corredor **Cidade Alta / Elevador Lacerda / Praça Cairu / Mercado Modelo / Cidade Baixa / waterfront**.

O objetivo de longo prazo é construir uma Salvador ampla, reconhecível e sistêmica, com carros, pedestres, NPCs, trânsito, missões, atividades e expansão por bairros — sem transformar a cidade real em uma restrição que prejudique a jogabilidade.

**Estado em 17/12/2026 (ondas 2–5):** o projeto é um vertical slice urbano avançado e jogável em protótipo Three.js/Rapier, com ruas autorais rev. 10 e costa autoral ainda candidatas (`approved=false`). As ondas 2–5 de 17/12 fecharam integração pendente (boot com timeout/aborto, streaming de ruas e costa com orçamento declarado, autostart somente-leitura), corrigiram críticos por sistema, entregaram missão Lacerda → Mercado, smoke canônico fail-closed, núcleos de tráfego/pedestres sobre a rede autoral provados headless e a fila de água/céu em Three.js. O lote está acumulado como patch local na branch `vm/onda-2`, ainda sem commit nem publicação, e nenhuma candidata foi promovida. O gargalo continua sendo reprodutibilidade do pacote de runtime, gate humano das candidatas, licenças e prova viva do loop — não gerar mais cidade. O detalhamento está na primeira seção de [`docs/PROJECT_STATUS.md`](docs/PROJECT_STATUS.md).

## Comece por aqui

Para entender o estado atual sem depender de conversas anteriores:

1. [`AGENTS.md`](AGENTS.md)
2. [`docs/PROJECT_STATUS.md`](docs/PROJECT_STATUS.md) — comece pela seção das ondas 2–5 de 17/12/2026, no topo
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

1. tornar o **pacote de runtime reproduzível** fora do PC de autoria (o build canônico v0 já está registrado como candidato; falta aprová-lo e provar o smoke vivo);
2. fechar o gate humano das candidatas de ruas autorais rev. 10 e da costa autoral, sem promovê-las só por gates automáticos;
3. provar ao vivo o loop jogável curto no corredor Lacerda–Mercado Modelo, com início, conflito, recompensa e fim;
4. fiar tráfego e pedestres da rede autoral no build canônico e provar ao vivo — os núcleos já estão provados headless;
5. medir performance, boot e streaming no build canônico, com janela em foco e hardware-alvo declarado;
6. resolver licenças/créditos e o destino das medições derivadas da ortoimagem antes de qualquer lançamento comercial;
7. reduzir peso e duplicação de dados/releases;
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

Decisão parcial registrada em 17/12/2026: o jogo é **inicialmente para Three.js**, usando o máximo do motor, principalmente água e céu. Uma engine melhor é hipótese futura, quando houver hardware para isso; a decisão definitiva continua aberta.

Na prática, o protótipo jogável atual roda em **Three.js + Rapier + Vite** (`prototypes/threejs-water-lab/`). Para não travar uma migração futura, os núcleos novos nascem puros e agnósticos de engine (padrão `*-core.mjs`) e o acoplamento Three.js fica isolado na camada de runtime, sem abstração especulativa. Godot, Unity e Unreal continuam alternativas possíveis.

A decisão definitiva deve ser tomada sobre o build canônico do vertical slice, comparando:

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
- costa, água, nado, mergulho e barco candidatos, com a fila de água das ondas (dispersão, profundidade, cais molhado, wake, submerso);
- céu Preetham com IBL, fog direcional, nuvens e tiers (`?ceu=0` volta ao legado; `?ciclo=1&hora=&velocidade=` liga o ciclo do dia, desligado por padrão; `?tonemap=aces|agx|neutro` compara curvas);
- HUD, minimapa, bússola, objetivo/tutorial, save de missão, pausa e configurações;
- vida visual, clima/áudio, qualidade adaptativa e streaming por setor com orçamento declarado (`?streaming=0` é carga total).

Ainda falta provar, antes da expansão grande:

- aprovação formal do build canônico v0 e o smoke vivo positivo, com pacote de runtime reproduzível;
- o loop de jogo curto completo e divertido ao vivo, não só em núcleo e teste;
- tráfego e pedestres sobre a rede autoral fiados no canônico e provados ao vivo;
- performance, boot e streaming estáveis no hardware-alvo, com janela em foco;
- aprovação humana das candidatas de ruas e costa, e aceite visual de água/céu em GPU real;
- avatar/personagem definitivo e animação;
- distribuição web com orçamento de download definido e licenças resolvidas.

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