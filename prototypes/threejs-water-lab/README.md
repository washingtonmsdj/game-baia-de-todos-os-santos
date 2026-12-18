# Bay of All Saints · Three.js urban slice

Protótipo jogável atual do **Bay of All Saints**: vertical slice urbano em Three.js, Rapier e Vite, concentrado no corredor Cidade Alta / Elevador Lacerda / Praça Cairu / Mercado Modelo / Cidade Baixa / waterfront, com teste urbano da Rua Chile (`urban-slice-v1`), cidade oficial em setores, jogador a pé com física/cápsula, carros, pedestres, sinais/travessia, overview e diagnóstico.

**Estado em 17/12/2026 (ondas 2–5):** ruas autorais rev. 10, costa autoral e relatório de performance continuam candidatos, com `approved=false`. As ondas 2–5 de 17/12 fecharam integração pendente do `main.js` (boot com timeout/aborto, streaming de ruas e costa, autostart somente-leitura), corrigiram críticos de HUD/save/câmera/veículo/água/jogador/dados/áudio, entregaram missão Lacerda → Mercado, smoke canônico fail-closed, núcleos de tráfego e pedestres sobre a rede autoral provados headless e a fila de água/céu em Three.js (dispersão física, slope map, campo de profundidade, cais molhado, reflexo, wake, submerso; céu Preetham, IBL, fog direcional, nuvens, sombra e tiers). O lote está acumulado como patch local na branch `vm/onda-2`, ainda sem commit nem publicação; `npm run check` verde foi registrado em 17/12 às 16:53, o que prova validate+build, não que o jogo abre sem o pacote de runtime. Vários sistemas já estão ligados ao `src/main.js`, mas parte deles só entra por parâmetro opt-in de URL. A configuração única de avaliação é o **build canônico v0**, registrado como **candidato declarado, pendente de aprovação formal** em [`../../docs/BUILD_CANONICO.md`](../../docs/BUILD_CANONICO.md); ele não promove nenhuma candidata. O estado completo está na primeira seção de [`../../docs/PROJECT_STATUS.md`](../../docs/PROJECT_STATUS.md).

Decisão parcial registrada em 17/12: o jogo é inicialmente para **Three.js**, usando o máximo do motor, principalmente água e céu; uma engine melhor é hipótese futura. Por isso os núcleos novos nascem puros e agnósticos (`*-core.mjs`) e o acoplamento Three.js fica na camada de runtime.

## Rodar

Pré-requisito: pacote de runtime gerado (`/world/runtime.json` + release), produzido pelo pipeline a partir da fonte ativa declarada em `world/areas/mvp-centro-lacerda/production.json`. Sem ele, a tela mostra o erro de pacote ausente.

```bash
npm install
npm run dev
```

Depois abra a URL que o Vite imprimir, normalmente `http://127.0.0.1:5173/`.

Se você alterou arquivos por uma ponte externa e o Vite continuar servindo uma versão antiga de `main.js`, reinicie o servidor antes de concluir que uma flag nova não funciona. Esse caso foi registrado para `?costa=1` em `docs/COSTA_AUTORAL.md` e no relatório de performance de 16/12.

## Controles

A fonte viva dos controles é a tela de ajuda do jogo (`H`), espelhada em `src/helpScreen.js`.

- **A pé:** `W A S D` mover · mouse ou setas olhar · `Shift` esquerdo correr · `Espaço` pular · `R` voltar ao início · `H` ajuda · `Esc` ou `P` pausa e configurações.
- **Câmera:** `C` alterna top-down (padrão ao abrir) → terceira pessoa → primeira pessoa. Roda do mouse ajusta zoom/altura/distância. Arrastar ou `Q`/`E` gira a vista no top-down (`E` só fora do carro).
- **Carro experimental (`?vehicle=1`):** `E` entrar/sair parado · `W`/`↑` acelerar · `S`/`↓` frear/ré · `A`/`D` ou `←`/`→` virar · `Espaço` freio de mão · `R` voltar ao spawn do carro.
- **Água, nado e barco (`?water=1`):** `W A S D` + mouse nadar · `Q` mergulhar/descer · `E` ou `Espaço` subir · `F` embarcar/desembarcar perto do barco · no barco, `W`/`S` aceleram e dão ré e `A`/`D` comandam o leme.
- **Mapa e objetivo:** `M` minimapa (geral → perto → oculto) · `B` bússola de marcos · `O` painel do objetivo · `V` trocar o ombro da câmera na terceira pessoa (fica salvo).

A decisão de produto registrada é que o jogo final seja em terceira pessoa estilo GTA, embora a abertura continue top-down. Ver [`../../docs/CAMERA_MODES.md`](../../docs/CAMERA_MODES.md).

## Sistemas ligados e parâmetros opt-in

O `src/main.js` atual já importa e compõe, entre outros: cidade oficial, ruas autorais, recorte de prédios, costa, simulação urbana, física Rapier, jogador, água/nado/barco, veículo dirigível, rede viária, sinais, HUD, minimapa, bússola de marcos, objetivo/tutorial, marcos reais, rede de calçada, travessias, meio-fio, tela inicial, save de missão, ajuda, pausa/configurações, qualidade adaptativa, modos de câmera, detector de batida em pedestre, vida visual e clima/áudio.

Nem tudo liga por padrão. Inventário completo dos parâmetros lidos em `src/`
e nos HTML do protótipo (script inline do `index.html`)
(conferido por `python3 tools/docs/check_docs.py` a partir da raiz; a combinação
oficial de avaliação continua sendo o build canônico v0, não esta tabela):

<!-- params:inicio -->
| Parâmetro | Valores / padrão | Efeito / interações |
|---|---|---|
| `audio` | `1` liga; padrão desligado | som ambiente/clima |
| `avatar` | `capsula`\|`articulado`; padrão `articulado` | avatar do jogador: articulado procedural ou cápsula p/ A/B; valor inválido cai no articulado com erro declarado no snapshot; fora do canônico |
| `autostart` | `1` pula a tela inicial | automação; `menu=1` força o menu |
| `bootTimeoutMs` | número (ms); padrão do boot | troca o prazo de todas as etapas do boot; diagnóstico/smoke forçado, fora do canônico |
| `camera` | `td`\|`tp`\|`fp`; padrão top-down (ou salvo) | modo inicial de câmera |
| `carros` | número `1`–`24`; padrão `8` | quantidade de carros da IA; só com `viagem=autoral` (clamp/inválido declarados no snapshot) |
| `ceu` | `0` desliga; padrão ligado | céu Preetham + IBL + fog direcional + nuvens; `ceu=0` volta ao gradiente legado da vida visual (A/B); falha degrada declarada, sem derrubar o boot; ligado por padrão também na URL canônica (v0.1 candidata em `docs/BUILD_CANONICO.md`, `approved=false`) |
| `ceuSpike` | `csm2`\|`atlas`\|`hillaire`; padrão desligado | spike de céu p/ medição (CSM 2 cascatas/atlas de nuvem/plano Hillaire); valor inválido recusado declarado; fora do canônico |
| `ciclo` | `1` liga; padrão desligado | ciclo do dia jogável sobre o céu; usa `hora`/`velocidade`; inerte com `ceu=0`; desligado até decisão de duração/início |
| `clima` | `dia`\|`crepusculo`\|`nevoa`\|`chuva` | clima da vida visual/áudio/céu |
| `costa` | `1` liga; padrão desligado | costa autoral candidata (`approved=false`) |
| `crepusculo` | `1` = atalho p/ `clima=crepusculo` | só se `clima` ausente/inválido |
| `crossings` | `1` liga | travessias autorais; inerte com `ruas=1` (rede autoral já traz) |
| `curbs` | `1` liga | colisão de meio-fio; inerte com `ruas=1` |
| `fonte` | `pacote` (labs de rede) | fonte do pacote nos laboratórios, não no jogo |
| `gate` | `relatorio` (labs) | aceita pacote parcial p/ relatório nos laboratórios |
| `hora` | número `0`–`24` | hora inicial do céu; com `ciclo=1`, hora inicial do ciclo (sem `hora`: 13,5, ou 17,35 se `clima=crepusculo`) |
| `ibl` | `0` desliga; padrão ligado | IBL/PMREM do domo do céu; inerte com `ceu=0`; tier médio da qualidade adaptativa também desliga |
| `instancing` | `0` desliga; padrão ligado | instancing da cidade |
| `luzvida` | número (hora) | força a hora da luz da vida visual |
| `menu` | `1` força menu; `0` pula | tela inicial/automação |
| `menuWatchdogMs` | número (ms); padrão `20000` | prazo do watchdog pré-módulo da tela inicial (script inline do `index.html`); diagnóstico/smoke forçado, fora do canônico |
| `mode` | `before`\|`after` (labs) | antes/depois nos laboratórios de rede |
| `npc` | `real`\|`calcada`\|`autoral`; padrão slice | NPCs no grafo pedonal real, na rede de calçada ou na rede autoral (`autoral` exige `ruas=1` com rede global; corredor/ausência recusa com fallback declarado; candidato `approved=false`) |
| `nuvens` | `0` desliga; padrão ligado | nuvens fbm 2D do céu por clima; inerte com `ceu=0` |
| `raios` | `1` liga; padrão desligado | god rays falsos + lente molhada do submerso (candidato); exige `water=1` |
| `recorte` | `vivo` (labs) | recorte ao vivo nos laboratórios de rede |
| `rede` | `0` desliga; padrão ligado com `ruas=1` | rede de navegação das ruas autorais |
| `ruas` | `1` liga; padrão desligado | ruas autorais rev. 10 candidatas (`approved=false`) |
| `sombra` | `1` liga; padrão desligado | sombra real do sol, 1 cascata seguindo o jogador (candidata); ligar só p/ medir casters/aceite no PC — padrão segue desligado até medição dentro do teto; `medirCasters`/veredito no snapshot |
| `streaming` | `0` desliga; padrão ligado | streaming por setor das ruas/costa autorais, com orçamento medido e avaliação fail-closed no snapshot; `streaming=0` é carga total declarada |
| `tonemap` | `aces`\|`agx`\|`neutro`; padrão `aces` | curva de tone mapping (A/B); valor inválido cai para `aces` declarado no snapshot |
| `topdown` | `0` = primeira pessoa | legado de `camera=fp` |
| `traffic` | `1` força | tráfego experimental em `terrain_review` |
| `vehicle` | `1` liga | carro dirigível experimental |
| `velocidade` | número `0`–`64`; padrão `1` | velocidade do `ciclo=1` (`0` pausa); inerte sem `ciclo=1` |
| `viagem` | `1`\|`autoral`; padrão desligado | carros da IA em viagens origem→destino (`1` pelo grafo viário; `autoral` pela rede autoral, exige `ruas=1` com rede global e tráfego ligado, fallback tours declarado; candidato `approved=false`) |
| `vida` | `0` desliga; padrão ligada | vida visual |
| `water` | `1` liga; padrão desligado | água, nado, mergulho e barco |
<!-- params:fim -->

Exemplo de sessão com as candidatas principais de mundo e água:

```text
http://127.0.0.1:5173/?ruas=1&costa=1&water=1
```

Essa foi a URL do relatório de performance de 16/12; ela não é a configuração de avaliação atual. Para avaliar o vertical slice, use a URL do **build canônico v0 candidato** (aprovação formal pendente; limitações, estado de navegador e registro em [`../../docs/BUILD_CANONICO.md`](../../docs/BUILD_CANONICO.md)):

```text
http://127.0.0.1:5173/?ruas=1&costa=1&water=1&traffic=1&vehicle=1&npc=calcada&audio=1&camera=tp&clima=dia&vida=1&instancing=1
```

Céu e ciclo do dia são avaliados à parte, fora da configuração congelada da v0 — registrar a flag aqui não a inclui no build canônico:

```text
http://127.0.0.1:5173/?ceu=1&ciclo=1&hora=17.5&velocidade=1&tonemap=aces
http://127.0.0.1:5173/?ceu=0            # A/B contra o céu legado
http://127.0.0.1:5173/?ibl=0&nuvens=0   # tiers do céu
```

## Ruas autorais

Com `?ruas=1`, o runtime carrega a rede autoral do MVP e o recorte preparado de prédios, com fallback declarado quando o pacote não é válido. A rev. 10, de 16/12, registrou caminhadas 16/16 (17.850 m, 0 quedas, 0 presos) e carros 16/16 (8.035 m), com 36 marcos ainda avançando sobre o espaço da rua e 62 arestas de navegação bloqueadas.

Detalhes, gates, custos de jogabilidade e pendências: [`../../docs/AUTHORED_STREETS.md`](../../docs/AUTHORED_STREETS.md).

## Costa, água, nado e barco

A água não é mais apenas uma malha experimental desligada do jogador. Com `?water=1`, o runtime de água é criado no `main.js` e expõe nado, mergulho, barco, altura da água no jogador, cáusticas, espuma, reflexo e áudio conforme os módulos ligados.

Com `?costa=1&water=1`, a costa candidata fornece cais, fundo, píeres B56, passarela do Cairu e saídas da água. Os testes reais registrados foram 4/4 voltas nadando para a terra, passarela terra ↔ píer sem queda, mergulho e emersão sem queda e barco do Cairu ao mar aberto e de volta sem colisão ou encalhe.

Limites honestos: a batimetria é candidata e não medida; não há praia gerada no MVP porque o dado indica cais; os píeres lineares continuam só como referência; e a costa continua `approved: false`. Detalhes: [`../../docs/COSTA_AUTORAL.md`](../../docs/COSTA_AUTORAL.md).

Nas ondas de 17/12 a água ganhou dispersão física com normais exatas e espuma de crista por compressão, slope map assado com glitter GGX, campo de profundidade com cor Beer-Lambert e soft edge, cais molhado com caústica por normal/sol, reflexo planar com mips, wake analítico de Kelvin com colar de casco e submerso com janela de Snell e marine snow — tudo candidato, sem passe novo além do declarado, e com aceite visual pendente de foto no PC com GPU real. FFT, refração planar/screen-space e clipmap foram rejeitados no piso GTX 750 por custo sem ganho proporcional.

## Céu

O céu atual é Preetham com núcleo puro próprio (`src/ceu-core.mjs`, fonte única do sol de Salvador) e adaptador Three.js (`src/ceu-three.mjs`): IBL via PMREM do domo, fog direcional vivo, nuvens fbm 2D por clima, sombra real de uma cascata seguindo o jogador e tiers na qualidade adaptativa. Liga por padrão; `?ceu=0` volta ao céu legado para A/B, `?ibl=0`/`?nuvens=0` são tiers, `?hora=` fixa a hora inicial, `?tonemap=aces|agx|neutro` compara curvas e `?ciclo=1&hora=&velocidade=` liga o ciclo do dia, desligado por padrão até decisão de duração/início. Água, cáusticas e espuma leem o mesmo estado do céu. Aceite visual e medição de custo da sombra/PMREM continuam pendentes no PC; nada disso promove candidata.

## Validação

```bash
npm run validate   # estrutural (grafo, fundação, contrato de água, ônibus)
npm run build
npm run check      # validate + build
npm test           # agregador de testes JS (scripts/run-tests.mjs)
npm run check:all  # agregador completo; pesado, serializar sob carga
npm run smoke:canonico  # smoke do build canônico v0, fail-closed
```

Da raiz do repositório, `python3 tools/docs/check_docs.py` confere links e se a tabela de parâmetros acima bate com os `params.get(...)` de `src/` — flag nova sem linha na tabela reprova.

Smoke vivo, com Chrome em CDP e Vite ativo:

```bash
TARGET_URL=http://127.0.0.1:5173/ npm run smoke
TARGET_URL='http://127.0.0.1:5173/?water=1' npm run smoke
```

O smoke valida os **gates A–C** do jogável: A abre/assenta no chão sem cair e reset volta ao spawn (<1 cm); B anda com W por 2 s simulados (>0,5 m, sem cair); C circulação por 10 s determinísticos com 8 carros/6 pedestres, zero overlap/violação de vermelho. Também confere versão, posições finitas, streaming/fonte, draw calls, zero erro de console e estado da água conforme a URL. Se `urban_slice.json` estiver em `terrain_review`, o relatório expõe `terrainReview:true` — a simulação é provada direto, mas a view/tráfego ao vivo seguem pausados até sair desse estado, salvo opt-in explícito.

Gates D–E (performance/streaming + água), com Vite/CDP e `?water=1`:

```powershell
$env:TARGET_URL='http://127.0.0.1:5173/?water=1'; npm run smoke:de
npm run test:gates-de   # núcleo puro, sem navegador
```

D exige FPS mediano >=24, draw calls <=600, triângulos <=2,5M, frameMsP95 <=50ms quando exposto, streaming presente e zero erro de setor/contexto. E exige água ligada, nível 0,35m, `heightAtPlayer` e grade de `sampleWaterHeight` dentro da faixa da onda (+/-0,815m) e `uTime` avançando. Tetos D calibráveis por `GATE_D_MIN_FPS/GATE_D_MAX_CALLS/GATE_D_MAX_TRIANGLES`; espera por `SMOKE_READY_TIMEOUT_MS`.

Além dos comandos do `package.json`, há muitos testes, smokes e provas manuais em `scripts/`. O catálogo e as ressalvas ficam em [`scripts/README.md`](scripts/README.md). O smoke canônico existe e o pré-voo reprova nomeando o pacote de runtime ausente; o positivo vivo, com pacote e janela focada, continua pendente.

## Performance e peso de dados

O relatório [`../../docs/reports/perf/perf_gtx750.json`](../../docs/reports/perf/perf_gtx750.json), de 16/12, mediu `?ruas=1&costa=1&water=1` em uma GeForce GTX 750. A leitura principal foi limite de CPU por draw call, não de pixel. As mudanças registradas reduziram 62 draw calls na vista de benchmark e limitaram o reflexo planar a uma vez por frame exibido.

Pendências registradas: validar após reiniciar o Vite, medir FPS com a janela em foco, reduzir as 266 malhas/158 materiais da cidade oficial, decidir o reflexo planar no top-down e investigar o boot que abortou por prazo após 89 s antes de um segundo boot bem-sucedido.

O peso de dados também é um blocker de distribuição: o `mvp-network.json` de 16/12 tem 73.159.912 bytes e aparece duplicado em `artifacts/` e em `public/world/releases/authored-streets/`; há GLBs grandes e releases repetidas em `public/`. O streaming por setor de ruas e costa foi implementado e fiado nas ondas 2–4, com orçamento declarado e avaliação fail-closed; draws extras e montagem p95 reais ainda só medem no PC focado, e o relatório de performance continua candidato.

## Fora do padrão ou ainda não provado

- Ônibus Torino/Integra existe como staging/módulo e ativo, mas não deve ser tratado como sistema de tráfego ligado ao slice padrão sem evidência no build canônico.
- Avatar ainda é o boneco-cápsula de teste; personagem definitivo e animação vêm depois. Troca de ombro e câmera de mira estão em prontidão de núcleo, sem prova de produto.
- A câmera do veículo ganhou colisão nas ondas, mas suavização equivalente à câmera a pé e prova em GPU real continuam pendentes.
- A missão Lacerda → Mercado existe com conflito e recompensa, mas loop completo, economia, combate e progressão ainda não estão provados como produto.
- Tráfego e pedestres sobre a rede autoral têm núcleos provados headless e fiação opt-in no `main.js` (`?viagem=autoral`, `?npc=autoral`, `?carros=N`, gates fail-closed com fallback declarado); fora do build canônico v0 e sem prova viva — fiação opt-in não é integração no canônico nem aprovação.
- Ruas rev. 10, costa e performance continuam candidatas. Gate automático verde não é aprovação humana.
