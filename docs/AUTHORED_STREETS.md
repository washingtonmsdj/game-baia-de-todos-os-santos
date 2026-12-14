# Ruas autorais — corredor Chile–Ajuda–Vassouras (candidata)

Estado: **candidate, `approved=false`**. Slice segue `terrain_review`; produção/runtime seguem **B30**; B56 não foi tocada. Nenhum arquivo existente foi alterado por este trabalho: tudo abaixo está em caminhos novos.

## Por que

A auditoria de 13/12/2026 (341 cortes a cada 2 m no eixo das rotas do slice, sonda de 0,1 m) confirmou que a pista do corredor é uma fita recortada do terreno proxy, não uma via:

| medida (fita atual `urban_slice` role `road`) | valor |
|---|---|
| declividade transversal máx. / p95 | **34,0% / 33,9%** |
| greide máx. no eixo | **35,6%** (patamar artificial em Y=66,216 m → degrau de ~3,5 m em ~15 m na Chile) |
| ondulação (2ª diferença a cada 2 m) | **0,71 m** |
| meio-fio encostado na pista | 3 amostras em 341 cortes, todas espúrias (−3,2 m) |
| superfície `walkable` | 16 vértices num remendo isolado |
| largura medida × declarada | ~8,0 m medidos × 6,4/4,2 m declarados nas `adaptations` (nenhuma é medida real) |
| cruzamentos | mancha sem esquina; centro da pista até 2,95 m fora do eixo |

Uma ressalva ao diagnóstico de partida: **não há fitas sobrepostas no runtime atual**. Foram zero cortes com camadas duplicadas, porque a R30C.5 já tinha removido a sobreposição. O que falta é geometria própria nos cruzamentos.

## Pipeline

```bash
python tools/world/authored_streets.py --root . --write   # gera (só grava se todos os gates passarem)
python tools/world/authored_streets.py --root . --check   # regenera em memória; exige igualdade byte a byte + gates
python tools/world/audit_street_sections.py --root . --output docs/reports/streets/chile_ajuda_vassouras_before_after.json
python -m unittest tests.test_authored_streets -v
```

Saídas: `world/areas/mvp-centro-lacerda/authored-streets/chile-ajuda-vassouras.json` (`boas/authored-streets-v1`) e a cópia idêntica servida pelo runtime em `prototypes/threejs-water-lab/public/data/authored-streets/`. Somente biblioteca padrão, determinístico e engine-neutro (runtime X, Y altura, Z = −Y Blender, metros).

Fail-closed: entrada ausente, nó sem posição, geometria degenerada ou gate reprovado → retorno 2 e nada gravado. A proveniência registra o sha256 de cada entrada; se qualquer entrada mudar, `--check` reprova.

### Entradas (sha no arquivo gerado)

| chave | caminho | estado git em 13/12 |
|---|---|---|
| road_network | `prototypes/threejs-water-lab/public/data/road-network.json` | **não rastreado** (outra sessão) |
| road_graph | `prototypes/threejs-water-lab/public/data/road_graph.json` | rastreado, limpo |
| transport | `world/areas/mvp-centro-lacerda/transport-network.json` | rastreado, limpo |
| urban_slice | `prototypes/threejs-water-lab/public/data/urban_slice.json` | **modificado** (outra sessão) |
| sidewalk_network | `prototypes/threejs-water-lab/public/data/sidewalk-network.json` | **não rastreado** (outra sessão) |

**Bloqueio de commit:** a saída só é reproduzível enquanto essas três entradas existirem com os sha registrados. Elas precisam ser commitadas pela sessão dona antes deste trabalho; caso contrário, regenerar depois do commit dela.

## O que o gerador faz

1. **Topologia.** Cadeias entre junções (grau real ≥3 no `road_graph`) e braços curtos (stubs de 20 m) das vias reais fora do corredor em cada junção. Assim nenhum meio-fio atravessa a boca de uma rua real.
2. **Seção transversal por cadeia (`ADAPT_LOCAL`).** Pista com abaulamento de 2%, sarjeta de 0,30 m (queda de 1,5 cm), meio-fio de 0,15 m com face e topo de pedra, calçada elevada a 1,5% e faixa de concordância com o terreno (máx. 1:2). Acima disso vira `contencao` (parede lateral) ou `borda_queda` (guarda lateral). Junto à fachada, `fachada`.
   - Largura de pista = mediana medida na cena autoral (`transport-network`), com `width_status=scene_width_candidate` e `real_width_verified_m=null`.
   - Calçada = P10 da folga até os footprints, limitada a [1,2; 2,0] m. Conflitos ficam listados em `footprint_conflicts`.
3. **Perfil longitudinal controlado.** Mediana transversal do terreno a cada 1 m, cota fixa no nó e suavização Whittaker alternada com projeção no cone de greide: limite da classe (12% secondary, 15% residential/service), patamar de 4% junto às junções e transição em rampa de 8 m. Desvios em relação ao terreno saem em `earthworks` como `corte`/`aterro`/`contencao` (>1 m), nunca escondidos.
4. **Cruzamento como geometria única.** Raio de esquina tangente às bordas de pista (4 m secondary, 3 m residential, 2 m service). O recuo de cada braço é a maior distância de tangência. A superfície é um polígono único (bocas + arcos) com malha polar e cotas por relaxação harmônica, e o contorno é idêntico às bocas dos braços (costura = 0). Vértices OSM dentro do polígono do nó são absorvidos, com o deslocamento máximo do eixo registrado (≤0,145 m).
5. **Travessias alinhadas ao controle existente.** A `slice-crossing-chile` (`urban_slice.crossing`, way pedonal 1321755864) ficou a 0,067 m do controle. As 9 `crossing-declarada:<nó>:<aresta>` da rede de calçada ficam no mesmo braço e junção, recuadas o necessário para raio + rampa. Rebaixo total (meio-fio 0) na faixa e rampas 1:12. Quando o trecho reto é curto, a rampa continua pela esquina, sem degrau.
6. **Sem sobreposição por construção.** Recorte exato em planta por prioridade (pista > sarjeta > meio-fio > rampa > calçada > concordância). Os conflitos resolvidos ficam registrados com o desnível que havia.
7. **Camadas separadas, cada uma com role e proveniência:**
   - `visual`: `carriageway`, `gutter`, `intersection`, `curb_face`, `curb_top`, `sidewalk`, `ramp`, `transition`, `retaining`;
   - `collision`: `ground` (chão, estações de 1,5 m) e `lateral` (faces de meio-fio ≥5 cm, contenções e guardas);
   - `navigation` (`pedestrian_nav`): calçadas, esquinas, rampas, `crossing` e `crossing_unmarked` nas bocas das vias fora do corredor (degrau de 0,15 m declarado);
   - `road_network` (`traffic`): faixas por cadeia e conectores de conversão. As restrições de conversão ficam pendentes;
   - `decals`: zebra, linha de retenção e tracejado como dado (offset de 0,01 m), não textura.

### Gates (`gates` no arquivo gerado)

Sobreposição de chão: 0 células · costura braço×cruzamento: 0 m · suporte colisão×visual: 0 pontos sem suporte (1 dentro da pele de 2 cm), Δy máx. 0,034 m (critério histórico 5 cm) · navegação: 1 componente · rampa local nos cruzamentos: 10,1% numa base de 1 m (máx. 15%) · greide ≤ limite em todas as cadeias · Δgreide ≤ 2 pp/m · desnível >1 m só com contenção declarada · decalques 100% apoiados · `approved=false`.

## Resultado antes × depois (mesmo eixo, mesmo método)

| | antes (fita) | depois (autoral) |
|---|---|---|
| declividade transversal máx. / p95 | 34,0% / 33,9% | **4,2% / 2,0%** |
| greide máx. no eixo | 35,6% | **11,0%** |
| ondulação máx. (2ª dif.) | 0,71 m | 0,22 m |
| amostras de degrau de meio-fio | 3 (−3,2 m, espúrias) | **612, mediana 0,147 m** |
| triângulos | road 6.166 (slice: 17.121 em 4 superfícies) | visual 17.523 / colisão 12.336 |
| grupos de desenho | — | **+7** (pista, sarjeta, meio-fio, calçada, concordância, contenção, decalques) |

Smoke vivo (`scripts/smoke-authored-streets.mjs`, Chrome headless + Vite, física Rapier existente sem alteração):

| | antes | depois |
|---|---|---|
| caminhada calçada → travessia → calçada (14 pontos do grafo) | **presa** na travessia | completa, 26,8 s, 0 quedas, 0 entradas em footprint, Δy máx. por quadro 1,3 cm |
| descer/subir meio-fio fora da faixa | presa | completa nos dois sentidos (autostep 0,24 m > meio-fio 0,15 m: sem parede invisível) |
| volta de carro no corredor (324,7 m) | completa, porém 23,9% das amostras de roda fora da fita e greide percorrido de 38,6% | completa, **0** amostras de roda fora da pista, greide máx. 11,6%, Δy máx. por passo 1,4 cm |
| draw calls do frame (vista da calçada, GLB completa) | 2.692 | 2.706 (+14 = 7 malhas × passe de transmissão dos vidros) |
| triângulos do frame | 2.342.182 | 2.359.266 (+0,7%) |
| FPS (SwiftShader, CPU) | 0,81 | 0,78 (**não representativo**: só serve como comparação relativa na mesma máquina) |

Substituição no runtime (laboratório): a fita antiga sai (`road`/`curb`/`walkable` do slice). O terreno do slice e o terreno/guias `VIAS` da GLB são recortados exatamente sob a cobertura autoral (sem chão duplo; lascas <0,02 m² descartadas).

Imagens: `artifacts/authored-streets-smoke/{before,after}-{calcada,cruzamento,aereo}.png` (gitignored) e `antes_depois_cidade_alta.png`.

## Achados registrados (não corrigidos por conveniência)

- `SOURCE_LIMITATION`: **patamar artificial a Y=66,216 m** no terreno proxy (Vassouras, ponta da Ajuda, Chile seg-3/4). O perfil controlado exige corte de até 1,98 m na Chile (`way-231091547-seg-4..6`) e aterro de até 2,35 m na Ladeira da Praça. Os dois estão declarados como `contencao`, não escondidos.
- `SOURCE_LIMITATION`/`NEEDS_REVIEW`: **footprints candidatos invadem a pista** em até 3,7 m (Ajuda, lado esquerdo) e deixam folga P10 de 0,74–0,78 m na Chile, onde a calçada cai para o mínimo de 1,2 m. O fit XY é `candidate_only`; não se move eixo nem fachada para fazer caber.
- Junção 4007759718 (Ajuda × Ladeira × José Gonçalves) fica em encosta: rampa local de até 10,1% no cruzamento, com o patamar de 4% aplicado.
- 42 estações sem terreno de referência na borda do slice (`sem_terreno`).

## Integração ao jogo (corredor, opt-in `?ruas=1` — 14/12/2026)

Integrado no runtime principal sem aprovar nada: `src/main.js` carrega o
dado com `carregarAuthoredStreets` (validação fail-closed; falha = rua
antiga com motivo no snapshot `ruasAutorais`), aplica
`aplicarAuthoredStreets` antes da física/jogador (fita `road/curb/walkable`
sai, terreno do slice recortado, chão/lateral autorais entram), adiciona
`criarObjetoAuthoredStreets` à cena, recorta terreno/guias `VIAS` da cidade
em streaming por hook de setor (composto com o hook da água) e usa
`amostradorPista` como chão do veículo. Spawn ajustado pelo chão autoral
medido (68,36 → 67,07 m). Com `?ruas=1`, `?curbs=1`/`?crossings=1` cedem
(meio-fio e zebra próprios da malha). Sem a flag, o jogo segue como antes.

Queda no ponto baixo (o que travou a sessão da rede): a causa era o limite
`spawnY-20` do `UrbanPlayer` (~48 m na Cidade Alta), que resetava o jogador
em chão legítimo da Cidade Baixa (~7 m). Corrigido na fonte:
`limiteQueda(config)` = 5 m abaixo do chão jogável mais baixo declarado nas
superfícies (sem o terreno proxy), fallback declarado `spawn-20` sem
superfícies. Sem kill plane escondido. Teste:
`scripts/test-ruas-autorais-integracao.mjs` (12/12).

Pendente da integração completa: package/setorização da rede inteira
(456 mil tri), recorte do terreno no package (hoje o recorte visual é em
runtime por setor), smoke de FPS em GPU real e decisão dos 5 cruzamentos
bloqueados/niveis distintos da rede.

### Plano original (histórico)

1. Fonte: aplicar a malha como revisão filha na única janela Blender, ou consumir o JSON direto no pacote. As duas coisas exigem a B56 salva/fechada e decisão de revisão.
2. `tools/runtime/package_world.py` / `merge_sector.py`: recortar o terreno `MVP | terreno corrigido` e as guias `VIAS` sob a cobertura (mesmo algoritmo de `recortarTrianguloExato`) e emitir a malha autoral por setor.
3. `src/main.js`: depois do `carregarUrbanSliceRelease`, usar `carregarAuthoredStreets` + `aplicarAuthoredStreets(config, doc)` antes de `createUrbanPhysics`/`UrbanPlayer`, adicionar `criarObjetoAuthoredStreets(doc)` à cena e `amostradorPista(doc)` ao `sampleGround` do veículo.
4. Smoke vivo na máquina de produção (GPU real) para FPS e orçamento de draw calls por setor.

Esses arquivos (`main.js`, `package_world.py`, `production.json`) estavam modificados e sem commit por outra sessão ativa em 13/12. Por isso a integração está documentada aqui, não aplicada.

---

# Rede inteira da área MVP (perfil `network`) — 14/12/2026, rev. 3

Estado: **`candidate_partial`, `approved=false`**, sem erro duro. O único erro restante é a conectividade pedonal, consequência declarada dos cruzamentos bloqueados.

```bash
python tools/world/extract_glb_footprints.py --root . \
  --glb prototypes/threejs-water-lab/public/assets/city/salvador_lacerda_mvp_r30a11_full.glb \
  --output world/areas/mvp-centro-lacerda/authored-streets/footprints-glb-candidate.json
python tools/world/authored_streets.py --root . --profile network --write --allow-declared-blockers   # ~8 min
python tools/world/authored_streets.py --root . --profile network --check --allow-declared-blockers
cd prototypes/threejs-water-lab && node scripts/smoke-authored-network.mjs --walk 400
```

O que vai para cada lugar:
- **Git:** só o relatório compacto `world/.../authored-streets/mvp-network.report.json`, com o sha256 da malha.
- **Fora do Git** (36 MB, reproduzível, mesma política dos pacotes): a malha em `artifacts/authored-streets/mvp-network.json` e a cópia de runtime em `public/world/releases/authored-streets/`.

`BOAS_TIMING=1` imprime o tempo de cada etapa. `BOAS_DIAG=1` grava no relatório o diagnóstico das bocas e dos contornos de cruzamento; use só para depurar, porque o relatório muda.

## O perfil `network`

- **Rede motorizada inteira.** `road_graph` + `transport-network`. Cada mudança de via vira nó, e cada mão de direção vira uma faixa.
- **Terreno de referência:** `official_surfaces.json`. **Achado `ERROR`:** o arquivo declara e usa `z = +Y Blender`, enquanto o runtime usa `z = −Y`. A leitura converte de forma explícita.
- **Footprints:** 943 fechos convexos de nós `OSM |` da GLB, como `hull_candidate`. Eles superestimam prédios côncavos.
- **Junções próximas e pontas sem saída.** 10 pares mais próximos que os recuos de esquina viraram um nó só (deslocamento de 3,7 a 9,4 m, `ADAPT_LOCAL`). Pontas menores que o recuo foram absorvidas.
- **Convergência aguda** (<35°): "nariz" sem raio, recuo ≤12 m. Se as bocas vizinhas ainda se cruzam no recuo, o contorno passa de uma boca à outra no ponto de cruzamento (`gore_merged_corners`), e as duas pistas seguem como uma superfície só.
- **Patamar do cruzamento (rev. 3).** O desnível entre o nó e cada boca fica limitado a 0,25 m: o greide do patamar é o menor entre 4% e 0,25/recuo, com piso de 1,5%. Antes, com 4% fixo e recuo de 9–12 m, bocas vizinhas divergiam até 0,9 m numa esquina curta, e o patch passava de 15%. Em trecho curto demais para o patamar, o greide dele sobe só o necessário (busca binária); antes, o patamar era descartado. O braço recupera o greide depois da boca, com terraplenagem declarada no perfil.
- **Ladeiras.** Patamar junto ao nó. Quando a classe não comporta o greide, o limite sobe só no miolo, até 30% (`KEEP_REAL_REFERENCE`).
- **Rampa de cruzamento.** O limite é 15%, ou o limite dos braços +2. Ele só sobe se o greide real do terreno nos braços (mediana nos 15 m junto ao nó) for maior, até no máximo 30%. Assim o cruzamento nunca fica mais íngreme que a rua real.
- **Níveis distintos** (>2,5 m na mesma planta): as duas superfícies ficam e o par vai para `stacked_levels`. O desnível é medido em **todos** os pontos da interseção real, não por extrapolação de plano.
- **Concordância de esquina** acima de 50% vira contenção: muro visual e parede de colisão, como nas vias.
- **Cruzamento sem concordância jogável** (rampa acima do limite ou emenda de boca aberta): bloqueado com evidência. Saem a superfície, os conectores e as esquinas da navegação. Não se inventa ponte nem túnel.

### Pistas encostadas (rev. 2)

**Achado da rev. 2.** Nas vias de pista dupla sem canteiro no OSM (Lafayete Coutinho, Bélgica, Av. da França, Cidade Baixa) e nas convergências, as pistas de vias diferentes se sobrepunham. Cada uma tinha seu próprio abaulamento, sarjeta e meio-fio. O recorte por prioridade deixava **~1,5 km de degrau de 10–20 cm** dentro da pista e **~400 m de parede de colisão invisível** no meio da rua. Os gates da rev. 1 não viam isso, porque a costura só era verificada dentro de cada via. A correção tem três partes:

1. **Lado aberto** (`open_side_runs`). Onde a linha do meio-fio cai sobre a pista *construída* de outra via no mesmo nível (±0,5 m), aquele lado fica sem meio-fio, calçada, concordância e parede. O meio-fio desce a zero com rampa de 1:12, e os nós de calçada do trecho saem da navegação. Total: 27 lados, ~1,2 km.
2. **Concordância** (`blend_shared_road`). Na faixa sobreposta, a cota é a média das cotas de projeto das pistas, pesada pela distância à borda de cada uma. É função só da posição, contínua nas bordas.
3. **Solda de emenda** (`weld_road_seams`). Elimina as junções em T e iguala a cota dos vértices de emenda (tolerância de 5 mm em planta, agrupados por distância) quando o desnível é ≤ 0,30 m. Acima disso o desnível é real e fica para o gate. Faces de meio-fio e paredes com pista dos dois lados na cota da base são removidas.

Dois gates novos:
- **`road_step`:** degrau entre superfícies de rodagem. Erro duro se passar de 5 cm fora das zonas de cruzamento bloqueado, com mais de 10 m no total ou mais de 0,5 m em algum ponto. Cada ponto acima de 10 cm é listado; a faixa de 3–5 cm é publicada como resíduo menor.
- **`mid_road_walls`:** parede de colisão com pista dos dois lados. Tem de ser zero.

### Resultado

| | rev. 1 | rev. 2 | rev. 3 |
|---|---|---|---|
| cruzamentos bloqueados | 23 | 11 | **5** |
| cruzamentos em fallback "faixas até o nó" | 10 | 2 | 2 |
| pares em níveis distintos | 10 (4 falsos) | 6 | 6 |
| degrau na pista > 5 cm (fora de bloqueio) | ~1.500 m* | 6,8 m | 6,8 m (2 pontos declarados) |
| parede de colisão no meio da pista | ~400 m* | 0 | 0 |
| sobreposição / suporte / costura | 0 / 0 / 0 | 0 / 0 / 0 | 0 / 0 / 0 |
| rampa máx. de cruzamento não bloqueado | 25,6% | 14,95% | 17,4% (limite pela referência real) |
| navegação: maior componente / componentes | 43,1% / 51 | 45,1% / 30 | **86,6% / 25** |

\* Não medido na rev. 1; o valor vem da auditoria criada na rev. 2.

Smoke sem render (`smoke-authored-network.mjs`, física Rapier + `veiculoCore`), relatório em `docs/reports/streets/mvp_network_smoke.json`:

| | rev. 1 | rev. 2 | rev. 3 |
|---|---|---|---|
| faixas de ponta a ponta | 426/432 | 426/432 | 426/432 (25,0 km, rodas fora 1,2%) |
| conversões | 551/560 | 600/618 | **636/655** (rodas fora 0,45%) |
| maior salto vertical por passo do carro | 0,287 m | 0,089 m | 0,113 m |
| pedestre, 400 arestas | 397 (1 preso, 2 quedas) | 398 (0, 2) | **399 (1 preso, 0 quedas)** |

As conversões que falham são "sem chão": a curva sai do pavimento em esquinas de convergência emendada ou perto de cruzamento bloqueado. A faixa que falha por degrau é a Ladeira da Conceição cruzando o nível da Montanha, e o pedestre preso está na calçada da Montanha, no mesmo conflito declarado.

### O que ainda bloqueia "toda navegável"

1. **5 cruzamentos bloqueados**, cada um com rampa, limite e posição no relatório:
   - 619740241 (Ladeira de Santana × Fonte do Gravatá, 47%): convergência a 33° entre uma via que sobe e outra que desce. Pede ilha ou muro;
   - 1585129907 (Santana × Rua do Carro, 20% contra limite de 17%) e 2420619398 (Ordem Terceira × Santa Isabel, 17,5% contra 17%): encosta. A rampa passa por pouco do greide real dos braços;
   - 2394997055 (Montanha × Pau da Bandeira): conflito de níveis já registrado;
   - 3178050249 (Rua do Taboão × Conde D'Eu): emenda de boca aberta (1 ponto).
2. **6 pares em níveis distintos**, inclusive Ladeira da Conceição × Ladeira da Montanha. Precisam de decisão estrutural (viaduto, contenção, escadaria) a partir de fonte.
3. **2 pontos de vias encostadas em cotas diferentes sem nó comum no OSM:** (68,5; −75,4) com 46 cm e (−55,5; 77,0) com 14 cm. O desnível é real e não foi soldado.
4. **Navegação pedonal em 87%:** o resto fica nos bloqueios e nos trechos sem calçada por desenho (lados abertos, convergências emendadas), que precisam de travessias.
5. Travessias OSM da Cidade Baixa, restrições de conversão e setorização da malha (456 mil triângulos) nas células `city-cell-*` antes do runtime.
