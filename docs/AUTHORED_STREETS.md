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
python -P -m unittest discover -s tests -p "test_authored_streets.py" -v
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


---

# Rede inteira, rev. 4 — terreno inteiro e teste real (14/12/2026)

**Estado: `rejected` (gates duros ainda reprovam; ver abaixo).** A candidata gerada fica fora do caminho de produção:
- malha em `artifacts/authored-streets/mvp-network.rev4.json`;
- gates em `docs/reports/streets/mvp_network_rev4_gates.json`.

O par gravado da rev. 3 (`mvp-network.json` + `mvp-network.report.json`, `candidate_partial`) não foi substituído, porque o gerador só grava sem erro duro.

## O que mudou no gerador

### Terreno inteiro
Nova camada de colisão `collision: "terrain"`. É a superfície visível da cidade ("MVP | terreno corrigido", com os passeios) mais o proxy R30A5 fora dela, recortada de forma **exata** (por célula, offline, com sha256) sob todo o chão autoral e a faixa das faces de meio-fio.
- Sem exceção de viaduto: a área não tem ponte, túnel nem camada declarada no OSM. Rua acima do terreno é aterro.
- No runtime, `aplicarAuthoredStreets` usa essa camada no lugar do terreno do recorte urbano. Ela não entra na cobertura que recorta a cidade visual.

### Concordância de ponta
Rua que termina sem junção (segue além da área exportada) encontra o terreno por uma faixa na largura da seção, com rampa de até 50%. Acima disso vira contenção com muro.

### Contenção de emenda
Toda emenda de piso com desnível acima do autostep (0,24 m), confirmado em 1/4, 1/2 e 3/4 da aresta e além de 15 cm, ganha muro visual e parede de colisão:
- até 2,5 m: muro do nível baixo ao alto + guarda-corpo de 1 m;
- outro lado 2,5 m ou mais abaixo: só guarda-corpo, sem fechar a passagem;
- outro lado 2,5 m ou mais acima: muro até o topo + guarda-corpo.

Tudo é declarado em `gates.seam_retaining` (`ADAPT_LOCAL`), com a medição anterior à contenção.

### Navegação
- A esquina segue o arco **no meio da calçada**, um nó por metro, e não mais a corda.
- Esquina não construída (cruzamento em fallback) não entra na navegação.

### Conversões
Cada conversão é reajustada para o carro do jogo, com raio mínimo de 4,4 m (`veiculoCore`: entre-eixos 2,7 m, esterço 0,55 rad) e o centro do carro ±0,5 m sobre a pista.
- A curva pode sair até 8 m antes do fim da faixa (`depart_before_end_m`) e entrar até 8 m depois do início (`join_after_start_m`).
- Inviáveis saem do grafo como `NEEDS_REVIEW` (22 de 655: retornos e curvas acima de 150° em espaço curto).

### Correções de causa
- A concordância nunca recebe a exceção de "níveis distintos" e é sempre recortada sob piso.
- Concordância contra concordância é recortada, não descartada.
- Fachada só encerra a calçada se o terreno além está na cota dela.
- A face de meio-fio rebaixado é chão.
- Topo e base do meio-fio acompanham juntos os deslocamentos de solda e concordância.
- A solda de emendas vale também para calçada, topo de meio-fio e rampa.
- A ponta livre da rua fica amarrada ao terreno.
- O registro de níveis empilhados ganhou a caixa XZ do conflito (`at_bbox_xz`).

### Gates novos (fail-closed)
- `ground_seam`: buraco (não há chão e o terreno de referência existe) e degrau acima do autostep sem parede, no chão inteiro.
- `nav_ground`: cada aresta de navegação amostrada a cada 25 cm sobre a **colisão real**. Reprova com falta de chão num raio de 10 cm, salto entre amostras acima do autostep ou parede que corta a altura do corpo (0 a 1,8 m).
- `connectors_fit`: conversões viáveis e descartadas, com o critério.

Problemas dentro de zonas já declaradas (cruzamento bloqueado, caixa de níveis empilhados + 8 m) são contados à parte, não somem.

## Runtime (`authoredStreets.js`)
Base: a versão do Muse no PC (commit `677673b` + trabalho não commitado). Mudanças:
- O caminho denso aproximado de `recortarPorCelulas` (subdivisão de 0,5 m + máscara) foi trocado pelo recorte **exato** por célula de 2 m. Medido em 20 mil pontos: 0 pontos cobertos com terreno (contra 34), 6 buracos menores que 2 cm² (contra 21), 17 mil fragmentos (contra 155 mil), 0,7 s.
- `camadasFisicas` passou a devolver a camada `terrain`.
- `validarAuthoredStreets(doc, {aceitarParcial})` aceita uma candidata parcial só quando pedido (laboratório). O `?ruas=1` continua fail-closed.

## Teste real (Three.js)
Arquivos: `authored-network-lab.html` + `src/authoredNetworkLab.js` + `scripts/smoke-authored-network-live.mjs`. O teste usa Chrome por CDP, Vite, a cidade GLB inteira, o recorte da cidade sob a malha, Rapier, `UrbanPlayer` (limite de queda do mundo, `677673b`) e `veiculoCore` com `amostradorPista`.
- Caminhadas entre pares aleatórios do maior componente da navegação, com tempo proporcional à rota.
- Voltas de carro com um motorista de teste *pure pursuit* sobre faixas e conversões do dado.
- `GATE=relatorio` carrega uma candidata reprovada **só no laboratório** e registra o status real no relatório.

```bash
cd prototypes/threejs-water-lab
npx vite --port 5173 &
google-chrome --headless=new --remote-debugging-port=9223 --use-angle=swiftshader about:blank &
GATE=relatorio WALKS=12 DRIVES=12 node scripts/smoke-authored-network-live.mjs
```

## Resultado da rev. 4 (rodada final, gerador mesclado com o trabalho do Muse)

| gate | valor |
|---|---|
| status | **`rejected`** |
| buraco no chão | 0.4 m de borda (fios numéricos de 4 cm em narizes de convergência) |
| degrau acima do autostep sem parede | 121.2 m (pior: nariz do Taboão, 1,65 m) |
| contenção declarada | 2701 m (muro + guarda-corpo); 4517 muros removidos por estarem sobre piso |
| navegação: arestas que o jogador real não percorre | 18 (+2 em zonas declaradas) |
| conversões viáveis | 623 de 645 (22 `NEEDS_REVIEW`) |
| sobreposição / suporte | 0 / 0 |
| cruzamentos bloqueados / níveis empilhados | 7 / 5 |
| maior componente pedonal | 84.9% |

Teste real no Three.js (`GATE=relatorio`, documento `rejected` carregado só no laboratório):

| | resultado |
|---|---|
| voltas de carro | **12/12** (4290 m, maior salto 0.094 m) |
| caminhadas | **10/12** (8375 m, 0 quedas, maior salto 0.074 m) |
| presos | nariz da convergência do Taboão (315; −357) e ponta de calçada perto da Praça Castro Alves (1; 144) |
| carga | JSON 0.4 s, cidade 0.3 s, física 0.2 s, recorte visual da cidade 19.9 s, Rapier 0.5 s |
| draw calls (antes → depois) | [3795, 678, 1682, 62] → [3809, 692, 1690, 76] |

Erros duros que ainda reprovam:
- buraco no chão (sem autoral nem terreno): 0.4 m de borda, ex.: [[310.6, -353.0], [169.0, -210.0], [-152.0, 111.5]]
- degrau intransponível (> autostep, sem parede): 121.2 m de borda, ex.: [([313.3, -357.3], 1.65), ([91.5, -606.2], 0.327), ([165.6, -211.4], 0.739)]
- navegação: 18 arestas que o jogador real não percorre {'sidewalk:parede': 11, 'sidewalk:degrau': 5, 'corner:parede': 1, 'crossing_unmarked:parede': 1}


## Rev. 5 — rede inteira com gates duros zerados (15/12/2026)

Objetivo: zerar os gates duros da rede inteira na causa (geometria/dado), sem
afrouxar limite de gate, com evidência para cada decisão estrutural.

### Decisões estruturais (com evidência)

- **Conceição × Montanha (os 5 pares "empilhados")**: não há ponte, túnel nem
  `layer` em nenhuma via do par no `transport-network` (OSM). A Ladeira da
  Montanha é sustentada por muro de arrimo com 17 arcos voltados para a Ladeira
  da Conceição da Praia (Prefeitura de Salvador/IPHAN; reportagens de
  Bahia Notícias e Correio). Decisão: **escarpa**, não viaduto. A sobreposição em
  planta (larguras candidatas) é recortada pela prioridade normal (pista >
  calçada) e a borda vira contenção (muro do nível baixo ao alto + guarda-corpo).
  Registro em `escarpments` (pares, área recortada, evidência). Nenhum nível
  empilhado declarado restou.
- **Cruzamentos bloqueados (7)**: a placa ficava 2–4× mais íngreme que o
  terreno (terreno 0,06–0,12; placa 0,18–0,47) porque cada braço chegava na sua
  cota com abaulamento próprio. Decisão: **plano de greide do cruzamento**
  (cruzamento real tem plano único): ajustado às bocas da 1ª passada dos perfis,
  com a cota do nó fixa e peso de cada braço = 1/folga de greide; bocas pousadas
  no plano (erro < 2,1 cm em 468 bocas) e seção do braço torcida do plano ao
  abaulamento normal em 12 m; placa = plano + resíduo harmônico (princípio do
  máximo). Cunha (`gore`) com recuo até as pistas se separarem (até 24 m).
  Nenhum cruzamento bloqueado restou; a placa não é mais apagada por ponto de
  boca imperfeito (o efeito físico é medido pelos gates de buraco/degrau).
- **Misericórdia (degrau de rodagem 0,46 m)**: não era cruzamento sem nó, era a
  própria Ladeira da Misericórdia dobrando a seção na quina viva de 62° do eixo
  OSM. Decisão: arredondamento do eixo nas quinas > 30° (33 vértices, raio meia
  largura + 2 m, limitado a 45% dos segmentos), registrado em `axis_fillets`.
- **Pedestre preso em (1; 144) — Igreja da Ajuda**: a colisão do prédio no
  recorte urbano é a pegada OSM candidata (fit `candidate_only`) e avançava
  0,6 m sobre a pista e a calçada (parede invisível). Os 35 prédios com colisão
  invadiam 283 m² de pista e 372 m² de calçada. Decisão: `building_collision` =
  pegada recortada pela rua autoral (largura de cena = evidência do GLB visível),
  em prismas convexos; o runtime usa essa camada no lugar dos obstáculos crus.
- **Pedestre preso no Taboão (315; −357)**: grampo da Rua do Taboão; calçadas e
  concordâncias dos dois ramos sobrepostas em cotas diferentes viravam lascas e
  muretas. Decisão: no mesmo papel, a superfície mais alta ocupa a sobreposição
  e a baixa termina ao pé dela (borda limpa com contenção).
- **Conversões `NEEDS_REVIEW`**: classificadas com evidência (giro, maior raio
  testado, larguras e status): `retorno_fechado` (giro ≥ 135°, raio < 4,4 m, que
  nenhum carro de passeio faz numa manobra) e `raio_insuficiente_largura_candidata`
  (depende de largura medida). Lista em `gates.connectors_fit.dropped_list`.

### Causas corrigidas no gerador

- Lascas de terreno (1 mm) nas emendas da cobertura viravam "degrau" e muro de
  contenção no meio da pista; tira fina de terreno só sai se flutua (> autostep)
  em relação ao piso autoral dos dois lados.
- `drop_walls_on_floor` decide por trecho de muro (todos os triângulos da mesma
  projeção), nunca por triângulo (tirava metade do quad e deixava vão na base).
- Auditoria de emenda mede a folga na própria aresta (plano do vizinho de volta
  na aresta): penhasco e talude × pista não são mais "degrau"; fresta de cm até
  chão em outro nível é degrau com fresta (contenção), não buraco; muro só conta
  se cobre a face inteira do desnível.
- Borda de queda < 2,5 m (ponta de rua, esquina, cadeia) fecha a face até o
  terreno; maior que isso, guarda-corpo.
- Mistura de pistas encostadas: placa não se mistura com os próprios braços;
  cota com torção usa offset assinado; solda ancora na superfície de maior
  prioridade; refino conforme (arestas > 1,5 m) onde duas vias se cobrem; e
  conformação das emendas sem vértice comum.
- Grafo pedonal = o que a colisão final deixa andar: arestas que atravessam
  contenção/degrau/vazio saem declaradas (`nav_ground.pruned`); componentes
  separados só por lado aberto/esquina inexistente são ligados por travessia não
  marcada sobre pista contínua, aceita pelo mesmo teste físico do gate.
- `resolve_overlaps` 22% mais rápido com saída idêntica byte a byte (vizinhos
  de aresta descartados sem SAT; `_clip_halfplane`/`_sat_overlap` sem alocação).

### Resultado (gerador `--write` aprovado; `approved=false` até gate humano)

| gate duro | rev. 4 | rev. 5 |
|---|---|---|
| buraco no chão | 0,4 m | 0.0 m* |
| degrau sem parede | 121,2 m | 0.0 m |
| navegação (arestas que o jogador não anda) | 18 | 0 |
| degrau na superfície de rodagem | (zona declarada) | 2.3 m (limite 10 m), pior 0.165 m |
| cruzamentos bloqueados | 7 | 0 |
| níveis empilhados a revisar | 5 | 0 (5 escarpas decididas) |
| maior componente pedonal | 84,9% | 99.6% |
| sobreposição / suporte | 0 / 0 | 0 / 0 |

\* uma aresta residual de 4,5 cm em (210,0; −515,2) fica abaixo da resolução de 0,1 m do relatório; declarada aqui.

- Contenção: 1903.0 m (+ 28.3 m na 2ª passada); 979 muros sobre piso removidos; 5860 lascas elevadas removidas; 20 vazios fechados preenchidos (0.039 m²).
- Grafo pedonal: 11 arestas reprovadas pela colisão final saíram declaradas (`nav_ground.pruned`); 16 travessias não marcadas adicionadas (aceitas pelo teste físico). Isolados restantes: [13, 8, 1, 1, 1, 1, 1] nós — ilhas de calçada sem ligação caminhável ≤ 25 m na colisão final (listadas no relatório).
- Conversões: 647 viáveis; 21 `NEEDS_REVIEW` classificadas: {'raio_insuficiente_largura_candidata': 11, 'retorno_fechado': 10}.
- Colisão de prédio: 806.2 m² de pegada candidata recortados da rua; 922 prismas.

### Pacote e carregamento (`?ruas=1` com a rede inteira)

- `tools/world/package_authored_network.py --write/--check`: 25 setores de 256 m, 40.1 MB binário (doc JSON 65.8 MB), sha256 por arquivo, gates do gerador no manifesto, fallback declarado (rede → corredor → sem ruas).
- Recorte da cidade visual preparado offline (`scripts/bake-authored-glb-clip.mjs`, mesmo código do runtime): 6.21 MB; verificação 2659 malhas idênticas ao recorte ao vivo, 0 diferentes.
- Runtime (`authoredStreets.js`): `carregarRuasAutorais(fetch, {rede: true})` (pacote, hash, gates; cai para o corredor e registra o motivo), `carregarRecortePreparado` + `aplicarRecortePreparado` (malha com assinatura divergente cai no recorte ao vivo, contada), `camadasFisicas` entrega arrays comuns à física do slice (que valida com `Array.isArray`), amostrador de pista do carro com tolerância de 3–5 cm para fresta capilar.

### Teste real (Three.js + Rapier + UrbanPlayer, pelo caminho do jogo: pacote + recorte preparado)

| | resultado |
|---|---|
| caminhadas | **12/12** (9966 m, 0 quedas, 0 presos, maior salto 0.073 m) |
| voltas de carro | **12/12** (7605 m, maior salto 0.067 m) |
| carga | pacote 339 ms (sha256 verificado), recorte preparado 31+508 ms (antes ~20–24 s ao vivo), física 892 ms, Rapier 608 ms |
| draw calls (antes → depois) | [3795, 680, 1682, 62] → [3809, 694, 1690, 76] |

FPS medido em Chrome headless com SwiftShader (CPU), sem valor para GPU real.

### Para o `main.js` apontar para a rede (não editado aqui; arquivo do Muse)

Trocar `carregarAuthoredStreets(fetch.bind(window))` por `carregarRuasAutorais(fetch.bind(window), {rede: params.get('rede') !== '0'})`
e, em `recortarSetorRuas`/recorte inicial, usar `aplicarRecortePreparado(cena, ruasDoc, pacote)` com
`pacote` de `carregarRecortePreparado(fetch, '/data/authored-streets/network/glb-clip.json')`.
Sem pacote válido o comportamento é o atual (corredor, recorte ao vivo), com o motivo no resumo.

### O que ainda falta

- FPS em GPU real (o teste roda em CPU/SwiftShader).
- Colisão de prédios fora do recorte urbano (hoje só os 35 do corredor têm colisão; a pegada OSM é candidata e precisa de fonte alinhada ao GLB).
- Larguras: todas `scene_width_candidate`/`class_default_candidate`; 11 conversões dependem de largura medida.
- Streaming por setor (o pacote é setorizado, mas o runtime carrega todos os setores no boot).
- Revisão humana: escarpas, arredondamentos de eixo, pontos de boca em `mouth_seam_review`, aresta residual de 4,5 cm.


## Rev. 6 — ribanceiras: recorte sensível a altura (15/12/2026)

Relato do usuário: o terreno não estava 100% na ribanceira da Ladeira da Montanha
e do Elevador Lacerda. Diagnóstico por isolamento (esconder camada a camada no
laboratório): os "dentes" bege eram o topo de **muros de contenção visuais que o
gerador subia até a crista do terreno (até 41 m)**, tapando um buraco que o
próprio recorte abria.

**Causa.** O recorte da cidade visual sob a rede (`recortarTrianguloExato`)
apagava o terreno do GLB só pela **planta (XZ)**. Onde a pista passa ao pé de
uma ribanceira, a face íngreme (~75°, ~590 m²) que cai na planta da cobertura
sumia, e o céu aparecia por trás. O gerador compensava com muro até a crista, de
topo serrilhado (amostra por estação sobre uma face irregular).

Medido (terreno visual × cobertura autoral, `audit_terrain_coast.py --network`):
91% da área coberta está a ±0,5 m da superfície autoral; a cauda fora da faixa
é majoritariamente face íngreme.

**Correção (na causa, sem camada por cima).**
- `authoredStreets.js` — `RECORTE = {declive_max_graus: 55, abaixo_m: 2, acima_m: 5}`:
  face de escarpa (declive ≥ 55°) nunca é recortada pela planta; terreno mais de
  2 m abaixo (aterro/nível inferior) ou mais de 5 m acima da superfície autoral
  também fica. A faixa é exata (recorte do triângulo de cobertura por semi-planos
  de cota, d = y_terreno − y_cobertura é linear) e vale também para o filtro de
  lascas. Teste: `scripts/test-recorte-altura.mjs` (8 casos).
- `authored_streets.py` — `retaining_visual_max_m = 1.2`: o muro **visual** da
  contenção que sobe é limitado; acima dele a face natural do terreno é a
  contenção. A parede de **colisão** (`lateral`) segue até o terreno, e a borda
  de queda (muro que desce) não muda. Testes: `ContencaoVisualTest` (3 casos).
- O recorte preparado (`glb-clip.{json,bin}`) foi refeito (4,95 MB; antes 6,21 MB:
  menos geometria apagada); a remontagem pelo pacote bate 100% com o recorte ao vivo.

**Resultado.** Gates do gerador: zerados (iguais). Teste real (UrbanPlayer + Rapier,
carro com `veiculoCore`): caminhadas 16/16 (14.211 m, 0 quedas, 0 presos), carros
16/16 (9.261 m). Visual: a face branca da ribanceira desce até a pista sem dentes
e sem céu por trás (antes × depois em `docs/reports/terrain/`).

### Terreno, orla e água — o que a auditoria mostra (e o que falta)

`tools/world/audit_terrain_coast.py` (só leitura) → `docs/reports/terrain/`:

- O terreno exportado termina num **corte reto da exportação**, não na linha de
  costa. Perímetro aberto: 3,5 km (1,6 km de orla em cota 4–9 m; 1,9 km de corte
  em cota alta).
- A água do GLB (cota 0,35 m) tem contorno próprio. Dos 1.621 m de orla do
  terreno, só ~103 m ficam a ≤ 20 m do contorno da água; 770 m ficam a > 60 m.
  Desnível orla → água ≈ 6,4 m. O muro do cais (`CAIS | contenção costeira`)
  não toca a orla do terreno (0 m a ≤ 10 m).
- **Não há praia nos dados.** Fechar a orla (cais/muro, trecho de praia, linha de
  costa contínua) exige a linha de costa real (cena Blender ou OSM
  `natural=coastline`); não se inventa terra. Pendente.

### Ainda aberto

- Muros que descem (borda de queda, p. ex. arrimo da Montanha) seguem até o
  terreno; falta revisão visual de baixo para cima.
- Orla/praia/oceano (acima). Largura medida das ruas (candidata). FPS em GPU real.

## Rev. 7 — rampa de orla procedural (aposentada e removida)

Registro histórico, não estado atual: a rampa inventava praia no corte da
exportação e foi aposentada nas ondas de 17/12/2026 — dado, gerador, fetch e
etapa de boot removidos, sem flag de retorno. A costa vigente é a candidata de
`docs/COSTA_AUTORAL.md` (`approved=false`).

- Classificação à época: `SOURCE_LIMITATION` (os dados não têm linha de costa) tratada como `ADAPT_LOCAL`, rotulada `candidate`.
- O gerador fechava só a borda de cota baixa do terreno (1.618 m, y < 10): rampa de 12% até a água (0,35 m) e mais 18 m até −3 m.
- À época: 1.216 triângulos e teste de raios Rapier 305/305 na rampa. Nada disso está no runtime atual.

## Fontes de medição — ortoimagem da Prefeitura de Salvador (registro de 17/12/2026)

Esta seção é o registro prometido pelo `README.md` raiz ("conforme registrado
em `docs/AUTHORED_STREETS.md`"), que até 17/12/2026 apontava para um documento
sem nenhuma menção à ortoimagem — link quebrado, corrigido por esta seção.
Ela foi escrita somente a partir de evidência presente no clone da VM
(`README.md` e a consolidação de 17/12/2026 em `docs/PROJECT_STATUS.md`).
Este documento, no clone, vai até a rev. 7; os artefatos e o registro detalhado
das rev. 8–10 ainda estão fora do GitHub, portanto as medições abaixo são as
declaradas na consolidação, não uma reauditoria feita na VM.

- **Fonte:** ortoimagem da Prefeitura de Salvador. Órgão/portal, URL, data de
  acesso, ano/resolução do levantamento, texto dos termos e texto exato de
  citação **não constam do clone** (a fonte primária pode estar só no PC do
  Ordax) e ficam declarados pendentes — sem inventar data, hash ou termo.
- **Classe de uso:** `REFERENCIA_INTERNA`, apenas referência de medição para
  traçado e plantas candidatas. Registro formal: entrada
  `prefeitura-salvador-ortoimagem` em `docs/references/SOURCE_REGISTRY.json`;
  política em `docs/DATA_PROVENANCE.md`.
- **Restrições conhecidas:** uso comercial proibido; citação da Prefeitura
  obrigatória; tiles não devem ser salvos nem redistribuídos como ativo do
  jogo. Nenhum tile está versionado (verificado em 17/12/2026 na VM: nenhum
  `.tif`/`.tiff`/`.ecw` em `git ls-files`).
- **Medições derivadas (conforme a consolidação de 17/12/2026):**
  - rev. 9 (16/12/2026): traçado corrigido com a ortoimagem e janelas geradas
    apenas em parede real — janelas no ar de 11.942 para 0 no laboratório da
    cidade inteira e de 3.000/3.000 para 0/2.881 no jogo;
  - rev. 10 (16/12/2026): Theatro Miguel Santana, MUNCAB e Mercado Modelo
    medidos pela ortoimagem; permanece registrada a divergência de
    escala/posição do modelo do Mercado Modelo em relação a ela.
- **Estado:** rev. 9/10 seguem candidatas, com `approved=false` até gate
  humano. Este registro não promove candidata alguma nem autoriza
  distribuição comercial do derivado.
- **Destino comercial (decisão D4, do Ordax — não decidida aqui):**
  (a) pedir autorização à Prefeitura; (b) tratar as medições rev. 9/10 como
  descartáveis e revalidá-las com fonte licenciada antes de vender;
  (c) assumir distribuição não comercial. **Recomendação registrada:**
  (b) como salvaguarda principal — não expandir a dependência da ortoimagem
  enquanto D4 não for decidida —, com (a) tentada em paralelo como
  oportunidade, sem virar caminho crítico.

## Contrato de travessias da rede autoral (onda 2, tarefa 8 — 17/12/2026)

Toda travessia do `navigation` autoral carrega regra declarada
(`boas/crossing-control-decision-v1`, gerada só via
`tools/runtime/crossing_control.py:decide_crossing_control`) ou exclusão
justificada — zero travessia roteável sem regra. Antes, as 509
`crossing_unmarked` da rede eram roteáveis sem regra nenhuma
(`regraControleTravessia` só age em `kind=crossing`).

- **Formato:** `kind=crossing` normalizado + `marking=marked|unmarked`
  (zebra × boca de braço), `id` determinístico de origem+endpoints,
  `classification`, `signal_group`, `length_m` (endpoints do nav),
  `timing_length_m` (comprimento canônico do timing), `width_m`/
  `width_status` (marcada 3,0 m `design_candidate`; não marcada 1,7 m
  `unverified`, o default que a cedência já assumia, agora declarado),
  `curb_step_m`, timing, `conflict_lane_ids` (faixas/conectores que
  cruzam o segmento em XZ com |ΔY| ≤ 3 m; lista vazia é declarada, não
  omitida), `control` e `approved=false`. Consumidor do kind antigo:
  `visualLife.js` (balizadores em boca sem zebra) — follow-up para ler
  `marking`, registrado na tarefa 8.
- **Regra por origem, sem semáforo inventado:** Chile `ADAPT_LOCAL` →
  `signalized_adaptation_candidate` (única semaforizada, fase `ped`,
  `location_verified=false`); declaradas da calçada
  `CANDIDATE_JUNCTION_ARM` e bocas de braço/stub/reparo
  `AUTHORED_ARM_MOUTH` (classificação nova: quem declara é a geometria)
  → `unsignalized_candidate` (`gap_acceptance` +
  `yield_to_pedestrian_in_crossing`). As 9 declaradas só existem no
  perfil corredor: o perfil `network` não carrega
  `sidewalk-network.json` (`swn=None`), por isso o pacote da rede tem
  só a Chile marcada — causa registrada, não decisão de desenho.
- **Exclusões `do_not_cross` pontuais:** degenerada (<1 m) ou longa sem
  refúgio (>15 m) só sai se a maior componente roteável ficar ≥99% dos
  nós; ponte longa fica com `long_crossing=true` para o gate humano.
  Na rede versionada: 510 travessias = 1 semaforizada candidata + 492
  não semaforizadas candidatas + 17 excluídas longas com motivo
  (5 longas mantidas por conectividade, 44 sem conflito de faixa),
  maior componente 99,56% → 99,03%. Bloquear tudo derrubaria para 2,9%.
- **Timing com dono único:** `crossing_control.timing_travessia`
  (1,2 m/s + 2 s, teto inteiro; brecha `ceil(L/2,7)+2` da calibração
  de 15/12 mantida). Comprimento canônico = pontos declarados da
  origem (Chile: 10,0 m → `ped_phase_min_s=11` igual em
  `sidewalk-network.json`, `signal-nodes.json` e na aresta do nav;
  fase vigente de 12 s mantida e cobre o mínimo de 10,33 s). Usar os
  endpoints do nav (9,2 m) como canônico criaria dependência circular
  (a calçada é entrada do gerador autoral) — divergência da
  recomendação inicial registrada para confirmação do Ordax.
- **Dívida estruturada:** `road_network.debt` (restrições de conversão
  pendentes por conector, stubs sem faixas, largura de faixa candidata)
  substitui a nota em texto livre, que passa a ser gerada da estrutura.
- **Gates:** `crossings_without_control=0`, contagens por tipo,
  exclusões com motivo e conflitos nos `gates` do documento, no
  relatório compacto e resumidos em `crossing_gates` do `global.json`
  e `gates.crossings` do manifesto. Validador fail-closed reprova
  travessia sem `control`, id duplicado e timing divergente da fórmula.
- **Estado do pacote:** `official_surfaces.json` está ausente neste
  clone, então a rede inteira não regenera aqui; o contrato foi
  aplicado ao pacote versionado pela mesma função do gerador
  (`aplicar_contrato_travessias`, determinística e idempotente) e o
  corredor foi regenerado por completo. Tudo segue `approved=false`.

## Tráfego OD sobre a rede autoral (nº 11, candidato opt-in)

Carros da IA fazem viagens origem–destino sobre `road_network.lanes` +
`connectors` do `global.json` (candidata, `approved=false` preservado em
dado, viagem e snapshot), sem promover nada e sem tocar o canônico v0.
Núcleo puro em `src/simulation/redeAutoralTrafego.js` (sem renderizador,
sem fetch; `roadNetwork.js` segue dono do slice/fallback) e mecanismos
no `UrbanSimulation` (`src/simulation/urban.js`). A fiação no `main.js`
é do integrador: flag ⭐ `?viagem=autoral` (com `ruas=1&traffic=1` e
fonte `rede`), `?carros=N` opcional, fallback declarado para
slice/tours com motivo no snapshot; `configEfetiva.viagem.optIn` mantém
a semântica atual (`viagem==='1'`), autoral entra em campos aditivos.

- **Endpoints só na maior SCC** (197/425 faixas; 228 fora, 55 sem saída,
  58 sem entrada): stub sem saída não recebe tráfego e isso é declarado
  no resumo — dívida do dado, nunca teleporte. Viagem de 300–900 m
  (mínimo ⭐ 300 m; teto declarado porque destino uniforme gerava
  viagens de até ~2 km), destino determinístico por seed com um
  Dijkstra só, spawn espalhado ≥40 m, destino vira origem da próxima
  viagem sem teleporte.
- **Rota** = faixas cortadas em `depart_before_end_m` + conectores +
  `join_after_start_m` (lógica do lab promovida ao adaptador),
  `pontosDensos` sem suavizador de cantos, reamostragem a 1,0 m,
  velocidade por trecho com teto de conversão de 3,5 m/s no conector.
- **Semáforo só na Chile×Vassouras**, por geometria declarada: linha de
  parada a ≤3 m lateral da rota, rumo alinhado e projeção antes do
  centro; ambíguo/nenhum ⇒ `signal_group=null` contado. Medido: faixa
  mais próxima da linha `side` a 0,23 m (grupo atribuível), da `main`
  a 3,66 m — acima do limiar, então viagens pelo sentido main hoje não
  ganham grupo; a calibração é no dado (slice/signal-nodes), não
  afrouxando o limiar no runtime.
- **Junction não semaforizado**: reserva exclusiva FIFO (um carro por
  junction, espera fora da caixa, quem está dentro nunca espera;
  junction semaforizado excluído — governa a fase). Espera máxima
  medida no cenário de aceite: 1,3 s.
- **Cedência** nas travessias do contrato de travessias:
  `config.cedenciaCrossings` somada à fonte pedonal e deduplicada por
  `edgeId` (492 carregadas, 448 com conflito de faixa, 44 sem conflito
  declaradas), pré-filtro por `conflict_lane_ids` antes da varredura
  geométrica.
- **Custo**: projeção com janela por busca binária (equivalência com a
  varredura inteira testada), grade espacial de agentes, cedências
  ativas só onde há carro no alcance. População configurável
  (`config.quantidadeCarros`, padrão 8 ⭐, teto 24 com clamp declarado).
- **Carro contrário não é líder** e **overlap é por retângulos
  orientados**: centros de faixas opostas ficam a ~2,8 m (mediana) e o
  car-following antigo gerava impasse frontal medido; a métrica antiga
  de distância pura marcava cruzamento lado-a-lado como colisão. Com
  24 carros ainda há overlaps declarados onde centros opostos estão a
  menos de 2,05 m (largura do carro) — dívida de faixa estreita do
  dado (61 faixas com `width_m<2,05`), não erro de simulação.
- **Dívida consumida sem resolver**: `turn_restrictions:
  nao_aplicadas_pendente` nos 647 conectores (carro pode converter onde
  o mundo real proíbe; declarado no resumo/snapshot, sem heurística
  inventada), `speed_m_s=5` uniforme candidato mantido, largura de
  faixa candidata não governa a simulação.
- **Aceite headless** (`test-trafego-rede-autoral.mjs` +
  `test-viagem-rede-autoral.mjs`): 600 s, 8 carros, dado real — 32
  viagens concluídas, 18,1 km, `viagensSemDestino=0`, overlaps 0,
  espera de reserva máxima 1,3 s, parado contínuo máximo 1,3 s, CPU
  ~4 s; custo/subpasso com 24 carros ~2,2× o de 8 (120 s). Leitura
  visual (fila, reserva, conversão em terceira pessoa) é playtest no
  PC com GPU real, fora desta entrega.

## Gate humano (ruas rev. 10 + costa)

A decisão de aprovação das ruas rev. 10 (e da costa) é do gate humano
registrado em [`GATE_HUMANO_RUAS_COSTA.md`](GATE_HUMANO_RUAS_COSTA.md):
roteiro de sessão única no PC, ficha em `docs/reports/human-gate/` e
validador fail-closed da ficha. Até a ficha assinada, tudo segue candidato
com `approved=false`; gate automático verde é pré-condição, nunca decisão,
e promoção é tarefa sequencial separada citando a ficha.
