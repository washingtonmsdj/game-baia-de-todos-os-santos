# Largura e footprints do corredor Chile-Ajuda-Vassouras (candidate)

Estado: **candidate, `approved=false`**. Medicao da Frente C sobre HEAD `677673b`; nao altera gerador, malha nem runtime. Dado completo: `chile_ajuda_vassouras_largura_footprints_candidate.json` (mesma pasta).

## Metodo e fontes

- Estacoes a cada 1 m no eixo autoral, entre recuos de cruzamento; raio transversal ate footprint em duas derivacoes: `obstacles` hull do `urban_slice` (35, visual-footprint candidate) e poligonos OSM da `foundation_runtime` (1050, georef candidate).
- Largura declarada vs pavimento da cena B39 por aresta (`road_width_scene_b39.json`, 3 estacoes/aresta, preservado B39->B41) vs fita B30 (`before_after`). OSM: `width_tagged_m=null` em todas as vias do corredor; `real_widths_verified=0/187` no transport-network. **Nenhuma largura real verificada.**
- Confianca: largura real **baixa** (sem fonte); pavimento da cena **media como cena / baixa como real**; corredor entre fachadas **media-baixa** (poligonos OSM candidate, mesmo fit do eixo - nao e levantamento).

## Tabela por trecho

| trecho | pista declarada | pavimento cena B39 (arestas) | fachada-fachada foundation (mediana) | eixo vs centro fachadas | pior folga hull / foundation | leitura |
|---|---:|---|---:|---:|---|---|
| Rua da Ajuda `chain:way-158089951-seg-0..way-158089951-seg-1` | 8,00 | seg-0 8,00; seg-1 8,00 | 9,30 | 2,80 | -3,72 / -2,98 | invasao esquerda sistematica; eixo fora do centro |
| Rua da Ajuda `chain:way-158089951-seg-2..way-158089951-seg-2` | 8,00 | seg-2 8,00 | 4,66 | 0,69 | -3,71 / -2,83 | corredor 4,66 m: pista 8,0 nao cabe nem centrada |
| Rua da Ajuda `chain:way-158089951-seg-3..way-158089951-seg-3` | 8,00 | seg-3 8,02 | - | - | -1,40 / -0,48 | trecho curto; invasao esquerda junto a igreja |
| Rua das Vassouras `chain:way-231091558-seg-0..way-231091558-seg-0` | 6,00 | seg-0 6,00 | - | - | 1,35 / 1,71 | compativel; lado esquerdo aberto |
| Rua Chile `chain:way-231091547-seg-4..way-231091547-seg-6` | 8,00 | seg-4 8,88; seg-5 7,47; seg-6 7,86 | 9,61 | 1,27 | 0,64 / -1,11 | compativel no total; foundation acha predio fora dos obstacles |
| Rua Chile `chain:way-30968017-seg-0..way-30968017-seg-2` | 7,40 | seg-0 5,52; seg-1 7,41; seg-2 7,52 | - | - | 8,22 / 4,54 | mediana da way mascara seg-0 estreito na cena |
| Rua Chile `chain:way-231091547-seg-3..way-231091547-seg-3` | 8,00 | seg-3 8,38 | - | - | 4,78 / 3,76 | trecho curto, folga ampla |
| Rua das Vassouras `stub:way-231091554-seg-3@1703474645` | 6,00 | seg-3 6,00 | 9,44 | 0,57 | 0,58 / 0,85 | compativel |
| Rua da Ajuda `stub:way-158089951-seg-4@6939750290` | 8,00 | seg-4 8,00 | 7,60 | -0,58 | -0,59 / -0,80 | fachada-fachada 7,61 < pista+calcadas |
| Rua Chile `stub:way-231091547-seg-2@6939750291` | 8,00 | seg-2 8,00 | 9,46 | 0,45 | -0,77 / 0,27 | quase compativel; hull invade, foundation nao |

Cruzamentos (8 nos): largura de cada braco herda a cadeia (tabela no JSON, com recuos); nao ha fonte independente de largura de cruzamento. Raio de esquina 4/3/2 m e travessia 3,0 m sao parametros de projeto declarados, nao medidas.

## Invasao de footprint (ate 3,7 m): onde e por que

- Nenhuma largura real verificada: OSM sem tag width nas vias do corredor; real_width_verified_m=null em tudo. Largura declarada = mediana do pavimento da cena por WAY (nao por trecho), candidate.
- Ajuda seg-2: corredor entre fachadas mediano 4,66 m nas duas derivacoes de footprint; pista declarada 8,0 m nao cabe nem centrada (maximo com calcadas 1,2+1,2 = 2,26 m). Conflito de fonte, nao ajuste fino.
- Ajuda seg-0..1: fachada-fachada foundation mediano 9,30 m, mas eixo deslocado 2,80 m do centro; invasao esquerda sistematica (43 estacoes), nao so esquina.
- Hull visual agrava a invasao esquerda da Ajuda em ~0,7-0,9 m vs poligono OSM foundation (pior -3,72 hull vs -2,98 foundation), mas nao explica o restante.
- Chile seg-4..6: fachada-fachada ~9,6 m compativel com pista 8,0 + folgas ~0,8/lado; foundation revela predio way:402383814 ausente dos obstacles, folga esquerda pior -1,11 m (hull dizia +0,65).
- Vassouras: pista 6,0 compativel; stub fachada-fachada 9,44 m, folga minima +0,58 hull / +0,85 foundation.
- Mediana por way mascara trecho: Chile way-30968017 seg-0 pavimento cena ~5,34-6,02 m vs cadeia 7,4 m; Chile seg-5 ~7,23-7,66 vs 8,0.

Detalhe das corridas de invasao (s, footprint, pior folga) esta no JSON em `footprint_measurement.*.invasion_runs` por cadeia, nas duas derivacoes.

## Proposta e impacto na malha

- **Nao fazer:** encolher a Ajuda para o maximo geometrico (seg-2: 2,26 m com calcadas minimas - inviavel para 2 faixas/onibus de 2,55 m), mover eixo/fachada sem fonte, ou promover largura candidate a real.
- **Fonte que falta:** ortofoto oficial/levantamento ou largura oficial separando pista/calcada/estacionamento, prioritario Ajuda seg-0..3 e Chile seg-4..6. Ate la: `candidate` + `SOURCE_LIMITATION` na Ajuda.
- **Patch especificado (nao aplicado, lane do gerador):** footprints do gerador a partir dos poligonos foundation_osm (hull como comparacao), largura por aresta/trecho das estacoes B39 em vez de mediana por way (segue `scene_width_candidate`), gate de folga foundation p10<0 como `SOURCE_LIMITATION`.
- **Impacto se aplicar:** regenerar JSON autoral + copia runtime, rerodar audit before/after, testes e smoke. Mudam Ajuda seg-0..3/stub seg-4, Chile seg-4..6 (lado esquerdo), Chile 30968017 seg-0 (7,4 -> ~5,5 candidate) e stubs com folga foundation diferente. Sem aplicar, a malha `?ruas=1` nao muda.
