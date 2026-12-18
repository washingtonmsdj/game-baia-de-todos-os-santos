# Ficha do gate humano — ruas rev. 10 e costa (template em branco)

Roteiro: [`../../GATE_HUMANO_RUAS_COSTA.md`](../../GATE_HUMANO_RUAS_COSTA.md).
Copiar para `<AAAA-MM-DD>-ficha.md` + `<AAAA-MM-DD>-ficha.json` (espelho de
`template-ficha.json`) na sessão; capturas em `<AAAA-MM-DD>-capturas/` com nome
`gate-<data>-<ID>-<slug>.png` (e `.mp4` de 10–20 s nos pontos 🎥). Validar a
ficha JSON preenchida antes de assinar — corrigir violações de forma, nunca o
veredito para "passar". `approved=false` permanece em tudo; promoção é tarefa
separada, posterior a esta ficha assinada.

## Identidade da sessão

| Campo | Valor |
|---|---|
| Data/hora | |
| Participantes (Ordax decide) | |
| Commit / branch | |
| URL (canônica v0 humana) | `http://127.0.0.1:5173/?ruas=1&costa=1&water=1&traffic=1&vehicle=1&npc=calcada&audio=1&camera=tp&clima=dia&vida=1&instancing=1` |
| Hash pacote de ruas (SHA-256) | |
| Hash `coast/setores/global.json` (SHA-256) | |
| Hash registro v0 (SHA-256) | |
| `configEfetiva` | `buildCanonico=v0`, `approved=false`, ruas `fonte='rede'`, sem fallback; céu v0.1 candidata declarado (optIn/enabled, IBL ativo, ciclo desligado) |
| Hardware / GPU / navegador / SO / resolução-DPR | |
| FPS observado (média/mínimo, janela focada; sem limiar até D5) | |

## Pré-condições (fail-closed — qualquer falsa ⇒ ABORTADA, não reprovação)

| Pré-condição | OK? | Evidência (hash/comando/saída) |
|---|---|---|
| rev. 8–10 sincronizadas no repo | | |
| Pacote de runtime com hash igual ao registro v0 | | |
| `npm run smoke:canonico` verde na mesma máquina/commit | | |
| Gates da costa verdes (`gates-coast`, `test-coast-core`) ou saída arquivada da sessão | | |
| Snapshot `configEfetiva` = v0, `fonte: 'rede'`, zero fallback | | |
| Perfil limpo, sem save de missão restaurado | | |
| Janela em foco (sem foco o rAF estrangula e não mede GPU) | | |

## Pontos de inspeção (um ponto, uma evidência, um veredito)

Veredito: `PASSA` / `FALHA` / `CONDICIONAL` / `NAO_APLICAVEL` (justificado).

### Bloco R — ruas rev. 10

| ID | Ponto | O que olhar | Critério passa | Veredito | Captura |
|---|---|---|---|---|---|
| R-01 | Spawn Cidade Alta, giro 360° 🎥 | leitura geral, fachadas rev. 8 (conflitos 255→37), janelas no ar rev. 9 (11.942→0) | nenhum prédio flutuando/intersectando a rua de forma visível; sem buraco de chão | | |
| R-02 | Cruzamento Chile×Vassouras | cruzamento como geometria única, meio-fio 0,15 m, sarjeta, travessias (contrato onda 2) | sem degrau intransponível, sem parede invisível, sem afundar na pista | | |
| R-03 | Escarpas Conceição×Montanha, de cima e de baixo 🎥 | contenções, ribanceiras, níveis empilhados (5 escarpas decididas) | contenção com colisão coerente dos dois lados; sem queda através do terreno | | |
| R-04 | Palacete Tira-Chapéu 🎥 | regressão conhecida 2,74→9,17 m² no espaço da rua | invasão não bloqueia pista/calçada nem lê como erro; se bloquear, S1 com correção decidida antes de aprovar | | |
| R-05 | Ladeira do Ferrão: descer a pé e tentar de carro | classificação carro × pedonal (OSM access=no, foot=yes) | comportamento coerente com a decisão registrada antes da sessão; sem carro preso nem rota absurda | | |
| R-06 | Theatro Miguel Santana e MUNCAB | marcos medidos na rev. 10, parte dos 36 no espaço da rua (20,5 m² pista + 10,1 m² calçada) | marcos não invadem pista/calçada de forma bloqueante | | |
| R-07 | Descida Cidade Alta → Elevador Lacerda → Praça Cairu 🎥 | costura Alta↔Baixa, continuidade de calçada, caminhadas 16/16 (17.850 m) no trecho | percurso completo sem teleporte, queda ou parede invisível | | |
| R-08 | Mercado Modelo, contorno completo 🎥 | escala/posição vs. ortoimagem (divergência registrada), acessos, calçada | escala lê correta contra o entorno; entradas alcançáveis; sem interseção com a rua | | |
| R-09 | Volta de carro curta (Cidade Baixa/waterfront) 🎥 | pista, conversões (21 NEEDS_REVIEW rev. 5/6; 62 arestas bloqueadas), meio-fio, carros 16/16 (8.035 m) | dirigir sem prender em geometria; conversão impossível só onde já declarada | | |
| R-10 | Amostra de 3 ruas estreitas/becos fora do corredor | colisão de prédios (só 35 do corredor têm), larguras candidatas | sem atravessar fachada de forma gritante; achados viram S1/S2 nomeados | | |
### Bloco C — costa e água

| ID | Ponto | O que olhar | Critério passa | Veredito | Captura |
|---|---|---|---|---|---|
| C-01 | Cais da Praça Cairu, andar a borda 🎥 | parede de cais visual × colisão (gate: 0,018 m), espuma 2,4 m | borda lê onde colide; sem cair antes da borda nem flutuar sobre o mar | | |
| C-02 | Passarela do Cairu (eixo 1426173327), ida e volta | degrau 0,000 m, largura 2,4 m ADAPT_GAMEPLAY, 79,9 m | travessia sem tropeço/queda; contenção antiga não cruza o caminho | | |
| C-03 | Píeres com deck (1426173139/1426173140) e lineares 1321682676/1321682677 | estacas, acesso ausente do 1426173139, lineares sem largura NEEDS_REVIEW | o que existe é coerente; o que falta lê como limitação declarada, não como bug | | |
| C-04 | Cair na água e sair pelas rampas (ao menos 2 das 4, incl. a mais distante) 🎥 | nado, saída a ≤140,4 m, inclinação 0,40, cais de ~7 m | sair sem preso em todas as tentadas; nadador não fica encurralado | | |
| C-05 | Mergulho junto ao cais e a ~120 m | fundo suposto −6/−12/−16 m (±4 m), cáusticas, fog submerso, mergulho registrado a −2,92 m | leitura do fundo aceitável como jogo; nada apresentado como medido (batimetria DHN pendente) | | |
| C-06 | Barco: embarcar (F), Cairu → mar aberto → voltar 🎥 | spawn, boatResolve, folga da rota (gate: 2,37 m em 189,2 m), percurso registrado de 385 m | ida e volta sem encalhe/colisão espúria; desembarque funciona | | |
| C-07 | Vista do mar para o cais e do cais para o horizonte | oceano até a coastline, barreira dos 1.921 m fora do terreno, reflexo planar | sem listra/corte visível na margem; reflexo sem artefato dominante | | |
| C-08 | Comparação rápida sem costa=1 (opcional) | terreno sem costa autoral × costa autoral | diferença registrada em captura par antes/depois | | |
### Bloco F — fechamento

| ID | Ponto | O que olhar | Critério passa | Veredito | Captura |
|---|---|---|---|---|---|
| F-01 | Repetir R-01 e C-01 ao fim da sessão | regressão de sessão: streaming ruas/costa (onda 2) não abriu buraco visual/colisão após atravessar o mapa | mesma leitura do início; sem setor faltando nem colisão fantasma | | |
| F-02 | Snapshot final + FPS observado | exportar __ALL_SAINTS__.snapshot() final; FPS média/mínimo em janela focada | snapshot arquivado junto da ficha; FPS como observação, sem limiar enquanto D5 não for decidida | | |
| F-03 | Decisão ditada e assinada na sessão | Ordax dita decisão e ajustes; agente preenche; Ordax confere e assina (nome/data) | ficha completa e assinada; sem assinatura, não há decisão | | |

## Anexo de observação (após F-03 — fora da decisão, não promove nada)

| Item candidato | Captura | FPS (focado) | Leitura (S2/S3 ou tarefa nomeada) |
|---|---|---|---|
| Água: reflexo/espuma/cais molhado/wake/submerso | | | |
| Céu v0.1: Preetham/IBL/fog/nuvens | | | |
| Avatar articulado + ombro (V) + mira/retículo | | | |
| Checkpoint/reset da missão; salvar nadando/a bordo e Continuar | | | |
| Painel de créditos na tela inicial | | | |
| Medições opcionais: `?sombra=1` · `?ciclo=1` · `?tonemap=agx` | | | |

## Achados (S0 quebra · S1 bloqueia aprovação · S2 ajuste · S3 nota)

| ID | Severidade | Ponto | Descrição | Estado | Correção decidida / prazo / dono |
|---|---|---|---|---|---|
| | | | | aberto/resolvido | |

## Decisão (regra do roteiro §5, escrita antes da sessão)

- [ ] **APROVAR** — 100% dos obrigatórios com veredito, zero S0/S1 abertos, pré-condições verdadeiras. Gera tarefa sequencial de promoção; não promove aqui.
- [ ] **APROVAR COM AJUSTES** ⭐ desfecho esperado — zero S0; S1 só com correção decidida, datada e com dono; promoção só após re-gate dos pontos afetados.
- [ ] **REPROVAR** — qualquer S0, ou S1 sem correção decidida, ou leitura geral insuficiente. Candidata segue `approved=false`.
- [ ] **ABORTADA** — pré-condição falsa ou identidade do build divergente. Não conta como reprovação; reagendar.

Motivo/causa:

Ajustes nomeados (com dono):

Assinatura (nome + data):

Nota de proveniência: medições rev. 9/10 derivam da ortoimagem da Prefeitura
(uso comercial proibido, D4 pendente) e a batimetria é suposta (±4 m) — aprovar
este gate não libera publicação nem apresenta número suposto como medido.
