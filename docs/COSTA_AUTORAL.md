# Costa autoral do MVP (cais, píeres, oceano — sem praia no MVP) — candidata

> **Estado (17/12/2026):** candidata opt-in `?costa=1`, `approved=false`; o dado do MVP indica cais, não praia (praia não gerada). Fonte viva: este documento + `PROJECT_STATUS.md`.

Status: `candidate`, `approved: false`. Opt-in no jogo com `?costa=1` (água visual com `?water=1`).
Gerador: `tools/world/build_coast.py --root . --write`. Runtime: `src/coastCore.mjs` (núcleo sem Three.js) e `src/coastRuntime.js` (adaptador).
Dados: `public/data/coast/setores/` (pacote por setores com `bytes`/`sha256` por setor conferidos fail-closed no loader; monolito removido na onda 5, D5), `public/data/coast/shore-edge.json` (margem para o shader).
Relatório: `docs/reports/coast/`.

## Fonte única

A margem vem só da coastline OSM em `foundation_runtime.json` (`city.coastline`: vias 291006881 → 609043797 → 609043796 → 354138561), encadeada e fechada no piso externo do mundo. O `water-polygon.json` existente fecha a mesma coastline nos limites da cidade (x = −460) e tem o anel inválido (autointerseção em (−460; 222,96)). Por isso não é usado como fonte geométrica; o `boat_spawn` dele é usado.

Nada move OSM, grafo ou o `.blend`. A B56 não foi aberta.

## O que o dado diz

| Achado | Número | Classificação |
|---|---|---|
| Terreno exportado sobre o mar (a 7,25 m) | 78,2 mil m² (visual: 64,5 mil triângulos; colisão: 559 removidos e 87 cortados) | `ERROR`, corrigido no recorte |
| Margem dentro do terreno exportado | 1.014 m, 100% cais (terra de 6,79 a 7,26 m logo atrás da linha) | `KEEP_REAL_REFERENCE` |
| Praia | 0 amostras com terra baixa junto da água | não gerada (o dado diz cais) |
| Coastline fora do terreno exportado | 1.921 m | `SOURCE_LIMITATION`: barreira baixa e visível, sem terreno inventado |
| Contenção visual antiga (`CAIS \| contenção costeira`) | sobe 3,6 m acima do chão, sem colisão, cruza o eixo 1426173327 a 0,016 m | escondida com `?costa=1` e substituída pela parede de cais |

A rampa de praia da Rev. 7 inventava praia no corte da exportação. Foi aposentada e removida nas ondas de 17/12/2026 por completo: dado, gerador, fetch e etapa de boot — sem flag de retorno.

## Perfil

- **Cais:** a parede vai do topo do terreno, amostrado na própria linha, até 0,6 m abaixo do fundo. Visual e colisão lateral são a mesma malha. O terreno é recortado exatamente na linha, no mesmo plano do triângulo original, sem degrau nem fresta. O topo da parede difere no máximo 0,018 m da colisão.
- **Fundo (batimetria candidata, NÃO medida):**
  - −6 m no pé do cais (suposição de jogo, ±4 m);
  - −12 m a 120 m da costa (ordem de grandeza dos berços do Porto de Salvador, ±4 m);
  - −16 m a 260 m (contrato de volume R30A.8).
  - Malha de 8 m perto do MVP e piso externo em todo o oceano: ninguém cai do mundo. O fundo entra como role `seabed`. O limite de queda do `UrbanPlayer` (código intocado) passa a ser −21 m, porque o chão declarado mais baixo agora é o fundo.
- **Píeres B56:**
  - Os footprints OSM 1426173139 e 1426173140 viram deck na cota B46 (7,2557 m), com estacas visuais iguais à colisão.
  - Os píeres lineares 1321682676 e 1321682677 continuam só como referência (`NEEDS_REVIEW`): a largura é desconhecida e não foi inventada.
  - O píer 1426173139 não tem acesso no dado.
- **Passarela do Cairu:** é o eixo OSM 1426173327 (12,1 m), da terra até a raiz do píer, com largura de jogo de 2,4 m (`ADAPT_GAMEPLAY`, rotulada). O degrau na junção com a terra é 0,000 m.
  - Para o 0,016 m: a parede de cais fica rente ao chão, então nenhuma face lateral sobe acima do caminho. O teste anda terra → píer → terra sem bloqueio.
  - A correção equivalente no `.blend` fica para uma revisão filha da B56, que exige abrir o Blender.
- **Saídas da água:** 4 rampas de cais candidatas (`ADAPT_GAMEPLAY`).
  - 2,4 m de largura, inclinação 0,40 (abaixo de walk_grade_max 0,45), base a −1,25 m e topo na cota do cais.
  - Sem elas, um nadador ficaria preso no mar, porque o cais tem ~7 m de altura.
  - A saída mais distante de qualquer ponto do cais fica a 140 m.

## Interface com a água (lane da água, shader intocado)

- `mundoAguaComCosta` estende o `oceanBounds` até a coastline (−1400…640 × −1580…900), fechando os ~80 m. A terra opaca esconde o plano sob a cidade.
- `world.shore_edge_url` aponta para `coast/shore-edge.json`: só bordas reais (cais, limite de dado, píeres, passarela, saídas). O contorno de y = 7,1 do corte da exportação saiu, e a listra no meio da água vinha dele.
- A espuma do pé do cais é uma faixa de 2,4 m na água, colada na parede, registrada como setor `water-core`. A espuma R30A8 do contorno antigo fica escondida.
- O fundo, as estacas e o cais são registrados para as cáusticas como `ground-core`.
- `world.ocean_reaches_coast` desliga o canal píer-oceano, que viraria uma camada dupla.

Mudanças fora dos meus arquivos (mínimas, com guarda de mtime):

- `terrain.js`: `configureWaterQuery` (isWaterAt por polígono com a costa ligada).
- `agua-nado-barco-runtime.js`:
  - `shore_edge_url`, canal condicional e spawn/colisão do barco da costa (`boatSpawn` = `costa.doc.boat.spawn`, `boatCollision` = `costa.boat` com `hullClear`/`resolveBoat`/`pointBlocked`; sem costa, `?water=1` degrada declarado no snapshot em vez de derrubar o boot);
  - **correção do nado:** o passo da água usava `translation()` e descartava o deslocamento WASD já resolvido pelo controller. Sem a correção, nenhuma das 4 voltas à terra completa (preso 4×); com ela, 4/4.
- `main.js`: bloco `?costa=1`, executado depois do recorte preparado das ruas.

## Setorização e orçamento

- 31 setores na grade de 256 m da rede de ruas, com 35.914 triângulos no total e no máximo 2.618 por setor.
- Cada triângulo vai inteiro para o setor do seu centro, então a união dos setores reproduz a malha e não há trinca.
- 52 draw calls mesclando por setor e material (67 sem mesclar).
- Os setores são carregados todos no boot, como as ruas: o streaming real por distância continua pendente.

## Gates (scripts/gates-coast.mjs)

Todos ok:

- borda de cais × colisão (0,018 m);
- fundo sob toda a água (0 furos em 33.213 pontos);
- terreno sobre o mar depois do recorte (0 m²);
- níveis empilhados (0);
- saída da água a ≤ 250 m (140 m);
- rota do barco;
- oceano visual até a costa (0 pontos de fora);
- margem sem listra (0 pontos soltos).

## Testes reais (scripts/live-coast.mjs)

Usam o `UrbanPlayer` e o `createUrbanPhysics` do jogo com a colisão da costa. O passo da água espelha o `update` do runtime de água, na mesma ordem.

- **Caminhar → água → nadar → voltar:** 4/4 saídas, 88,7 m cada, 0 quedas, 0 preso, 0 atravessamento.
- **Passarela terra ↔ píer:** 79,9 m, 0 queda.
- **Mergulhar e emergir:** mínimo de −2,92 m com o fundo a −12,17 m, volta à superfície, 0 queda.
- **Barco do spawn (píer do Cairu) → mar aberto → píer:** 385 m, 0 colisão, 0 encalhe, para a 3,5 m do spawn.

## Pendências

- Praia: o dado do MVP não tem. A expansão sudoeste B47–B49 (terra até 0,46 m) existe só no `.blend` e precisa ser exportada para virar praia de verdade.
- Batimetria real (carta náutica DHN) para substituir o perfil candidato.
- Largura dos dois píeres lineares, e o acesso ao píer 1426173139.
- Revisão filha da B56 (entalhe da contenção no eixo 1426173327) dentro do Blender.
- Streaming real dos setores (costa e ruas).
- Teste no jogo do PC: o Vite da porta 5230 está servindo um `main.js` em cache (sem `?costa`), então precisa ser reiniciado.

## Gate humano (costa + ruas rev. 10)

A decisão de aprovação da costa (e das ruas rev. 10) é do gate humano
registrado em [`GATE_HUMANO_RUAS_COSTA.md`](GATE_HUMANO_RUAS_COSTA.md):
roteiro de sessão única no PC (bloco C-01…C-08 para a costa), ficha em
`docs/reports/human-gate/` e validador fail-closed da ficha. Até a ficha
assinada, a costa segue candidata com `approved: false`; gates automáticos
verdes são pré-condição, nunca decisão, e promoção é tarefa sequencial
separada citando a ficha.
