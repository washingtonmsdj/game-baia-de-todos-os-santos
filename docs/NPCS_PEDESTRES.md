# NPCs pedestres — fontes, contrato da rede autoral e dívidas

Estado em 17/12/2026 (onda 4, tarefa nº 12: núcleo + testes entregues;
fiação `main.js`/`urban.js` é patch de integração pendente, §4 — dono
único por onda). Nenhuma candidata promovida: tudo `approved=false`.
Núcleo engine-neutro em `prototypes/threejs-water-lab/src/simulation/`
(`npcGrafo.js` é o motor: Dijkstra com heap, lane keep-right,
avoidance em corredor, espera pela regra declarada da travessia).

## 1. As quatro fontes

| Modo | Fonte | Dado | Spawn | Rotina |
|---|---|---|---|---|
| (padrão) slice | `grafoDoSliceUrbano` | 4 nós do corredor | pares do slice | não |
| `?npc=real` | `prepararFontePedonal` | `pedestrian-runtime.json` drapeado (candidato, fragmentado) | autoral perto do jogador ou diâmetro | montada, `aplicadas=0` declarado (POIs sem ligação com o spawn) |
| `?npc=calcada` (canônico v0) | `prepararFonteCalcada` | `sidewalk-network.json` (63 nós) | parada→parada | não |
| `?ruas=1&npc=autoral` | `prepararFontePedonalAutoral` | `ruasDoc.navigation` da rede autoral já carregado (10.672 nós) | por regra, 6–120 m do jogador | **sim, `aplicadas=4` medido** |

Troca de fonte nunca aprova dado e nunca é silenciosa: falha cai para
a fonte anterior com motivo no snapshot (`resumo.motivo` /
`resumo.autoralRecusada`).

## 2. Contrato da fonte autoral (`authoredPedestrianSource.js`)

Adaptador puro em runtime (sem fetch/DOM/Three.js): deriva grafo
`boas/pedestrian-runtime-v1` do `navigation` em memória — zero fetch
novo, revisão sempre a do pacote carregado, rev. futura entra sem
regenerar artefato.

- **Fail-closed**: travessia sem `control` válido do contrato nº 8
  recusa a fonte inteira (`travessias-sem-contrato:<n>`); `ruasDoc`
  corredor/ausente recusa (`ruas-sem-rede-global:<fonte>` — o gate é
  `ruasResumo.fonte==='rede'`); maior componente **roteável** (sem
  `do_not_cross`) <90% recusa; colisão de id de aresta sintetizado
  (`nav:<kind>:<from>><to>`) recusa sem sufixo silencioso.
- **Laços** (`from===to`, 2 no dado vigente) são descartados com ids
  declarados no resumo — ruído geométrico, dívida do gerador (frente
  03), não motivo para recusar a fonte.
- **Sem dado inventado**: `width_m` de calçada é omitido (não medido;
  resumo declara `larguraCalcada:'nao-medida'`), lane +0,35 m
  keep-right para todos. Travessia preserva `control`, `marking`,
  `crossing_time_min_s`, `curb_step_m`, `conflict_lane_ids`.
- **Custo de rota** (preferência, não física): comprimento 3D, ×(1+
  inclinação) se inclinação >0,12, +4 m travessia marcada, +8 m não
  marcada, +2 m se `curb_step_m>0,15`. Velocidade de andar não muda.
- **Spawn por regra determinística** (id de nó muda entre revisões):
  candidatos `sidewalk` da maior componente roteável a 6–120 m do
  jogador, grau ≥2, espalhados por bucket de distância × setor
  angular com hash estável; destino com rota de custo 25–150 m
  preferindo ≤150 m do jogador; rejeições contadas por motivo; menos
  de 6 pares recusa a fonte. Medido: origens a 10,8–94,3 m.
- **Rotinas** Cairu/Mercado/Lacerda pré-resolvidas no adaptador
  (`fonte.rotinas`): POIs lidos de `marcos.json` por id (SSOT;
  hardcoded só como fallback declarado sem documento, documento
  incompleto é falha declarada), resolução XZ com teto de 40 m, ΔY e
  componente declarados por POI. O POI do Lacerda resolve para a
  **base da Cidade Baixa** (ΔY −55,4 m declarado). NPC desce/sobe
  **andando pela rede** (ladeira), não pela cabine do elevador (D7).
  Pernas medidas: Mercado↔Cairu 142,4 m, Mercado→Lacerda 567,8 m,
  Lacerda→Cairu 710,3 m; 1ª parada a 1.126,8–1.644,1 m andando de
  cada spawn, `aplicadas=4`.
- **Dijkstra com heap** `(dist,nodeId)` em `npcGrafo.js` (+
  `distancias(origem,{limiteM})` de fonte única): a varredura O(V²)
  custava 77–385 ms numa rota longa autoral. Equivalência com a
  referência ingênua provada em grafo com empates/bloqueios/
  penalidades; suíte NPC existente verde.
- **groundY**: helper puro `criarGroundYNPC(amostrador)` — cache em
  grade de 1 m, teto de correção de 0,3 m/tick, `null` fora dos
  setores residentes mantém a interpolação entre nós, contadores
  `correcoes/nulls/cobertura:'setores-residentes'`. Ligação é do
  patch §4.
- Zebra/meio-fio do slice seguem desligados com ruas autorais,
  declarado no resumo (`zebraSlice/curbCollision:
  'ausente-com-ruas-autorais'`).

Provas: `scripts/test-npc-ruas-autorais.mjs` (fonte, negativos,
heap, custo, invariantes de 120 s com 6 NPCs sem carros, groundY),
`scripts/test-npc-rotinas-autorais.mjs` (POIs, pernas, ciclo
acelerado spawn→1ª parada→perna seguinte sem teleporte) e a
expectativa autoral em `test-spawn-rotina-perto.mjs` (a trava
`aplicadas=0` do `npc=real` continua valendo).

## 3. Dívidas declaradas (não são defeito escondido)

- População fixa em 6; `rate_per_min` segue sem consumo e densidade/
  spawn-despawn por distância são tarefa futura com orçamento de CPU.
- Lane de 0,35 m pode não caber em calçada estreita autoral (largura
  não medida): correção é medir largura no gerador, não encolher a
  lane no escuro. Julgar no playtest.
- Brecha sob tráfego OD (nº 11): invariantes com carros e espera
  máxima em travessia longa são follow-up pós-integração; não afrouxar
  brecha se reprovar.
- Avatar/animação, conversa, colisão com jogador além do existente,
  elevador como transporte: fora até decisão de design (D3/D7).
- Canônico v0 continua `npc:'calcada'` (D2): `npc=autoral` é opt-in
  até prova visual no PC + decisão registrada.
- Tempos absolutos de boot/rota na VM com 15 agentes são ruído de
  escalonamento; orçamento fino (boot <1 s, rota longa p95 <5 ms) é
  medição em janela serializada, não assert de teste.

## 4. Patch de integração pendente (main.js/urban.js — integrador)

Núcleo pronto e testado; falta só fiação. Âncoras no código de
17/12/2026 (conferir antes de aplicar, os arquivos têm dono por onda):

**`src/simulation/urban.js`**

1. Construtor ganha 5º parâmetro `opcoes={}` (`{groundY, marcosDoc}`).
2. Rotina também na fonte autoral, reusando a pré-resolvida:
   `this.rotinasNPC = this.pedestrianSource.rotinas ??
   (['real-drapeado','rede-autoral'].includes(fonte) ?
   criarRotinasNPC(this.pedestrianGraph,4,opcoes.marcosDoc ??
   this.pedestrianSource.marcosDoc ?? null) : {ok:false,...})`.
   O laço de `aplicadas` existente fica como está.
3. `groundY` só na fonte autoral: importar `criarGroundYNPC` de
   `authoredPedestrianSource.js`, montar
   `this.groundYNPC = fonte==='rede-autoral' && opcoes.groundY ?
   criarGroundYNPC(opcoes.groundY) : null` e passar
   `groundY:this.groundYNPC?.groundY ?? null` nos dois `new NPCGrafo`
   (rotina e par). Snapshot ganha `groundY:this.groundYNPC?.stats ??
   {ligado:false}`.
4. `travessiasDeCedencia` preservar `conflict_lane_ids` da aresta
   (hoje descarta; com a fonte autoral o dedup por `edgeId` manteria
   a versão sem conflito e derrotaria o pré-filtro de
   `prepararRota`). Snapshot `cedencia` declarar `naRotaViva`
   (travessias com parada em alguma rota viva) além do `total` já
   existente em `cedenciaResumo`.

**`src/main.js`**

5. `const npcAutoralEnabled=params.get('npc')==='autoral'`; carregar a
   rede de calçada também nesse modo (fallback declarado) e selecionar:
   `npcAutoralEnabled ? prepararFontePedonalAutoral({ruasDoc,
   ruasFonte:ruasResumo.fonte, config, marcosDoc:marcosReais,
   fallback:prepararFonteCalcada({doc:redeCalcada?.doc ?? null,config})})
   : ...` — `npc=autoral` sem `ruas=1` não liga ruas sozinho; cai para
   calçada/slice com motivo. Importar de
   `./simulation/authoredPedestrianSource.js`.
6. Passar à simulação: `new UrbanSimulation(configViagem, ..., fontePedonal,
   signalGate, {marcosDoc:marcosReais, groundY: ruasDoc ?
   amostradorMalhas(camadasFisicas(ruasDoc).ground) : null})` —
   conferir cobertura/custo vs `amostradorPista(ruasDoc)` (já usado
   pela vida visual, com reconstrução preguiçosa por versão de
   malhas); o amostrador tem de enxergar os setores residentes vivos,
   não uma foto do boot.
7. Snapshot: `configEfetiva.npc` ganha `autoral:npcAutoralEnabled`;
   `pedestrianGraph.enabled` inclui o modo autoral e `modo:'autoral'`
   (o `resumo` da fonte já declara fonte/revisão/componentes/
   travessias/spawns/POIs/`approved:false`).
8. README do protótipo: registrar `?ruas=1&npc=autoral` na tabela de
   parâmetros (flag nova sem registro viola a regra anti-gambiarra).
   Smoke canônico com variante autoral é follow-up registrado, não
   troca do canônico (D2).

Depois do patch: rodar suíte NPC + invariantes com tráfego do slice/
OD, e a prova visual no PC (`?ruas=1&npc=autoral` em janela focada:
NPC na calçada sem flutuar/afundar perto do jogador, espera no
meio-fio e cedência legíveis, FPS contra o alvo D5). Sem isso a
tarefa é "headless pronta", declarada como tal.
