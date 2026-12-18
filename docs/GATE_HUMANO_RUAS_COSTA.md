# Gate humano — ruas autorais rev. 10 e costa autoral

Roteiro de aceite executável em **uma única sessão no PC do Ordax** (GPU real,
janela em foco, mouse/pointer lock reais), que transforma a revisão
visual/gameplay das ruas rev. 10 e da costa em **decisão registrada e
auditável** — aprovar, aprovar com ajustes ou reprovar.

Estado ao escrever (onda 3, tarefa 18, 17/12/2026; atualizado nas ondas
seguintes do mesmo dia): ruas rev. 10 e costa seguem **candidatas,
`approved=false`** ([`AUTHORED_STREETS.md`](AUTHORED_STREETS.md),
[`COSTA_AUTORAL.md`](COSTA_AUTORAL.md)); o build canônico v0 segue candidato
declarado e a mesma URL hoje roda a **v0.1 candidata** (céu Preetham+IBL+fog
direcional+nuvens ligado por padrão, `approved=false` —
[`BUILD_CANONICO.md`](BUILD_CANONICO.md)). Água/céu itens 1–9, avatar
articulado, ombro/mira, checkpoint da missão e restore em água/barco também
são candidatos sem aceite visual/GPU: entram nesta sessão só como
**observação registrada** (anexo da ficha), nunca como ponto de decisão
deste gate nem como promoção. **Este documento não promove nada.** Nenhum gate automático, smoke ou playtest informal promove
candidata: quem decide é o Ordax, com a ficha assinada como evidência. Se a
decisão for aprovar, a promoção (`approved=true`, virar padrão) é **tarefa
sequencial separada, com commit próprio**, citando a ficha — nunca acontece
na sessão nem por edição deste roteiro.

Fora de escopo: corrigir geometria (Tira-Chapéu, Ferrão, Mercado Modelo,
píeres), batimetria DHN/`KEEP_GAMEPLAY`, streaming e licenças de publicação.
Achados da sessão viram tarefas nomeadas; não se conserta nada no meio do
percurso.

## 1. Princípios

1. **Gate automático verde é pré-condição, nunca decisão.** Smoke canônico
   (`npm run smoke:canonico`, onda 2), gates do gerador e gates da costa
   precisam estar verdes *antes* da sessão; a decisão é só do Ordax,
   registrada na ficha. O validador (§6) reprova ficha incompleta ou
   incoerente com a regra de decisão — ele confere o registro, não o jogo.
2. **Fail-closed de identidade do build.** A sessão só vale se commit, hashes
   do pacote de ruas/costa e `configEfetiva` conferirem com o registro v0 e
   se a fonte carregada for a rede inteira (`fonte: 'rede'`, sem fallback
   para o corredor Chile–Ajuda–Vassouras). Gate sobre fallback é inválido:
   divergência = sessão `ABORTADA`, não reprovação da candidata.
3. **Um ponto, uma evidência, um veredito.** Cada ponto tem ID estável
   (`R-01`…`R-10` ruas, `C-01`…`C-08` costa, `F-01`…`F-03` fechamento),
   captura nomeada, critério passa/falha escrito antes da sessão (§4) e
   veredito dado **antes de seguir** para o próximo ponto.
4. **Severidade separa gosto de blocker.** S0 (quebra: queda do mundo, preso,
   buraco, crash), S1 (bloqueia aprovação: geometria errada visível, colisão
   incoerente, rota impossível), S2 (ajuste: leitura visual, espuma/reflexo,
   feel), S3 (nota). Regra de decisão em §5.
5. **Números conhecidos são hipótese a conferir, não fato verificado.** Os
   valores citados nos pontos (conflitos de fachada 255→37 na rev. 8, janelas
   no ar 11.942→0 na rev. 9, caminhadas 16/16 em 17.850 m, carros 16/16 em
   8.035 m, 36 marcos no espaço da rua, 62 arestas bloqueadas, regressão do
   Tira-Chapéu 2,74→9,17 m², gates da costa 8/8 com borda do cais a 0,018 m,
   saída da água ≤140,4 m, rota do barco 189,2 m com folga 2,37 m) vêm das
   consolidações e dos gates; o roteiro manda conferir cada um no ponto
   físico correspondente.

## 2. Pré-condições da sessão (checklist fail-closed)

Todas marcadas com evidência (hash/comando/saída) na ficha **antes** de abrir
o jogo; qualquer uma falsa adia a sessão (`ABORTADA` com causa, reagendar):

- [ ] rev. 8–10 sincronizadas no repo e pacote de runtime obtido/gerado com
      hash igual ao registro v0 (sem `official_surfaces.json`/pacote, o
      runtime cai para fallback declarado e o gate é sobre a candidata
      errada — risco nº 1 desta sessão);
- [ ] `npm run smoke:canonico` verde na mesma máquina/commit, incluindo o
      teste negativo de flag removida;
- [ ] gates da costa reproduzíveis e verdes (`gates-coast`,
      `test-coast-core`) — ou, se ainda só rodarem no PC, saída arquivada da
      mesma sessão;
- [ ] snapshot `window.__ALL_SAINTS__.snapshot().configEfetiva` igual ao v0
      (`buildCanonico: 'v0'`, `approved: false`, ruas `loaded` com
      `fonte: 'rede'`, costa carregada, zero fallback, zero erro de console)
      e céu da v0.1 candidata declarado (`resolvido.ceu` optIn/enabled,
      IBL ativo sem erro, ciclo desligado) — céu degradado em silêncio
      invalida a leitura visual da sessão;
- [ ] travessias com drape vigente (`drape_crossing_geometry.py --check`
      verde, vereditos 22/11/7) — regenerar sem o drape já quebrou zebra e
      rampas uma vez; o gate automático agora reprova, conferir mesmo assim;
- [ ] navegador em perfil limpo, sem save de missão restaurado, settings nos
      defaults do registro v0;
- [ ] janela em foco durante toda a medição (painel sem foco estrangula o
      rAF a ~1 Hz e não mede GPU);
- [ ] FPS registrado como observação, **sem limiar de aprovação** enquanto a
      decisão D5 (30 × 60, hardware-piso) não for tomada — ⭐ decidir antes
      da sessão para o número já nascer com limiar; se não decidir, registrar
      e seguir.

Dependências já cumpridas pela onda 2 e pressupostas aqui: smoke canônico,
streaming ruas/costa (conferido de novo em F-01), contrato de travessias da
rede autoral (conferido em R-02). Missão/travessias não bloqueiam o gate.

## 3. Como rodar a sessão

URL exata — a canônica v0 humana, sem combinação inventada na sessão
(`autostart=1` é só da automação e **não** entra aqui):

```text
http://127.0.0.1:5173/?ruas=1&costa=1&water=1&traffic=1&vehicle=1&npc=calcada&audio=1&camera=tp&clima=dia&vida=1&instancing=1
```

- Percurso a pé em terceira pessoa (`camera=tp`; tecla **C** alterna câmera,
  **F** embarca no barco), salvo onde o ponto manda dirigir/nadar/velejar.
  Duração estimada: 60–90 min com capturas.
- Cada parada: captura fixa PNG + veredito na ficha antes de seguir; nos 9
  pontos marcados 🎥, também vídeo de 10–20 s. Vídeo contínuo da sessão é
  bem-vindo, mas não substitui as capturas por ponto.
- Capturas nomeadas `gate-<AAAA-MM-DD>-<ID>-<slug>.png` / `.mp4`, arquivadas
  em `docs/reports/human-gate/<AAAA-MM-DD>-capturas/`, junto da ficha
  (`<AAAA-MM-DD>-ficha.md` + `.json`) e do snapshot final
  (`<AAAA-MM-DD>-snapshot.json`). ⭐ Versionar PNGs e ficha; vídeos só com
  decisão de retenção (peso no LFS) — ou arquivar fora do repo com hash na
  ficha.
- Achados S0–S3 anotados na hora, com ponto e captura — não de memória no
  fim. Cache de Vite servindo `main.js` antigo é causa conhecida de sessão
  inválida: na dúvida sobre a identidade do build, abortar e reiniciar o
  servidor, não "seguir assim mesmo".

## 4. Percurso (ordem única)

A tabela completa, com "o que olhar" e critério passa de cada ponto, é a da
ficha ([`reports/human-gate/TEMPLATE-ficha.md`](reports/human-gate/TEMPLATE-ficha.md)) —
fonte única, para roteiro e ficha nunca divergirem. Resumo da ordem:

- **Bloco R — ruas rev. 10:** R-01 spawn Cidade Alta 🎥 · R-02 cruzamento
  Chile×Vassouras · R-03 escarpas Conceição×Montanha 🎥 · R-04 Palacete
  Tira-Chapéu 🎥 · R-05 Ladeira do Ferrão (a pé e de carro) · R-06 Theatro
  Miguel Santana e MUNCAB · R-07 descida Alta → Lacerda → Cairu 🎥 · R-08
  Mercado Modelo 🎥 · R-09 volta de carro curta 🎥 · R-10 amostra de 3 ruas
  estreitas/becos fora do corredor.
- **Bloco C — costa e água** (mesma sessão, `costa=1&water=1` já na URL):
  C-01 borda do cais do Cairu 🎥 · C-02 passarela do Cairu · C-03 píeres com
  deck e lineares sem largura · C-04 cair na água e sair pelas rampas 🎥 ·
  C-05 mergulho · C-06 barco Cairu → mar aberto → voltar 🎥 · C-07 vistas
  mar↔cais · C-08 comparação sem `costa=1` (único ponto opcional).
- **Bloco F — fechamento:** F-01 repetir R-01 e C-01 (regressão de sessão
  pós-streaming) · F-02 snapshot final + FPS observado · F-03 decisão ditada,
  conferida e assinada na sessão.

Limitações declaradas que a sessão **não** deve ler como bug novo (viram, no
máximo, S2/S3 ou confirmação de S1 já conhecido): tráfego/NPC do canônico
ainda fora da rede autoral (fiação autoral é opt-in `?viagem=autoral`/
`?npc=autoral`, fora da URL do gate); batimetria suposta (−6/−12/−16 m,
±4 m) sem carta DHN; píeres lineares 1321682676/1321682677 sem largura
(`NEEDS_REVIEW`) e píer 1426173139 sem acesso; sem praia no MVP; colisão de
prédios só nos 35 do corredor; sombra real desligada por padrão
(`?sombra=1` só no anexo de medição); ciclo do dia opt-in desligado;
mesh oficial do veículo pendente de LFS/D1 (placeholder declarado);
medições rev. 9/10 derivadas da ortoimagem da Prefeitura (uso comercial
proibido — aprovar este gate **não** libera publicação, decisão D4).

**Anexo de observação (depois de F-03, fora da decisão):** com a decisão já
assinada, registrar em capturas curtas o aceite visual candidato de
água/céu (reflexo, espuma de interseção, cais molhado, wake do barco,
submerso, nuvens/fog), avatar articulado + ombro (V) + mira (botão
direito/retículo), checkpoint/reset da missão, salvar nadando/a bordo e
Continuar, painel de créditos na tela inicial e medições opcionais
`?sombra=1`, `?ciclo=1`, `?tonemap=agx` — cada um com FPS em janela focada.
Achado do anexo vira S2/S3 ou tarefa nomeada; não reabre a decisão do gate
nem promove o sistema observado.

## 5. Regra de decisão (escrita antes, aplicada depois)

- **APROVAR** (para a tarefa sequencial de promoção): 100% dos pontos
  obrigatórios com veredito `PASSA` ou `NAO_APLICAVEL` justificado, zero
  S0/S1 abertos, pré-condições todas verdadeiras. S2/S3 viram tarefas
  nomeadas, não bloqueiam.
- **APROVAR COM AJUSTES**: zero S0; S1 aberto apenas com correção já decidida,
  datada e com dono (ex.: Ferrão, Tira-Chapéu) — a promoção só ocorre depois
  de re-gate **só dos pontos afetados**, com ficha complementar referenciando
  esta. ⭐ Desfecho esperado, dado o estado conhecido (36 marcos, 62 arestas,
  píeres `NEEDS_REVIEW`, batimetria suposta).
- **REPROVAR**: qualquer S0, ou S1 sem correção decidida, ou leitura geral de
  que a candidata não representa Salvador no padrão do projeto. Candidata
  segue `approved=false`; S0/S1 viram fila nomeada.
- **ABORTADA**: pré-condição falsa ou identidade do build divergente. Não
  conta como reprovação; reagendar após corrigir a causa.

Decisões do Ordax que esta sessão pressupõe ou registra (⭐ recomendada):
**D6** aprovar este roteiro e agendar a sessão logo após a sincronização da
rev. 10; **D8** autorizar commit/push da rev. 8–10 e do pacote antes da
sessão; **D1** infra de dados/LFS reproduzível com o mesmo hash na VM e no
PC (o gate só exige hash igual); **D2** manter a URL v0 como a do gate;
**D5** alvo de FPS (ver §2); **Ferrão** ⭐ classificar como pedonal conforme
OSM (`access=no, foot=yes`) salvo justificativa `KEEP_GAMEPLAY` escrita —
R-05 testa o comportamento da decisão tomada, não decide no improviso.
D3 (papel do Three.js), D4 (licenças) e D7 (desenho do loop) não bloqueiam
o gate interno.

## 6. Ficha e validador

- Ficha humana: [`reports/human-gate/TEMPLATE-ficha.md`](reports/human-gate/TEMPLATE-ficha.md);
  espelho estruturado: [`reports/human-gate/template-ficha.json`](reports/human-gate/template-ficha.json)
  (schema `boas/gate-humano-ficha-v1`, enums fechados no próprio arquivo).
  Campos: commit/branch, hashes (pacote de ruas, `coast/setores/global.json`, registro v0),
  URL exata, `configEfetiva`, hardware/GPU/navegador, data/hora,
  participantes, pré-condições com evidência, 21 pontos com
  veredito/captura/vídeo, achados S0–S3, decisão, ajustes com dono,
  assinatura.
- Validador fail-closed (Node puro, sem dependência nova, sem editar
  `package.json`):

  ```bash
  node prototypes/threejs-water-lab/scripts/validar-gate-humano.mjs \
    docs/reports/human-gate/<AAAA-MM-DD>-ficha.json
  ```

  Reprova (exit 1, listando cada violação): ponto obrigatório sem
  veredito/captura/vídeo, `APROVAR` com S0/S1 aberto ou ponto
  `FALHA`/`CONDICIONAL`, `APROVAR_COM_AJUSTES` com S0 ou S1 sem correção
  datada com dono, pré-condição falsa sem `ABORTADA`, hash ausente, URL
  divergente da v0, fallback/fonte errada no `configEfetiva`, decisão sem
  assinatura e qualquer `approved: true` nos arquivos referenciados
  (manifesto de ruas, `coast/setores/global.json`). O template em branco reprova de
  propósito. Testes: `node scripts/run-tests.mjs validar-gate-humano`
  (em `prototypes/threejs-water-lab/`).
- Depois da sessão: arquivar ficha/snapshot/capturas nos caminhos de §3,
  registrar uma linha de estado (decisão + link da ficha) em
  `PROJECT_STATUS.md` e nos docs de sistema, sem alterar candidatas. Commit
  só com autorização do Ordax. `APROVAR`/`APROVAR COM AJUSTES` cumpridos
  abrem a tarefa sequencial de promoção citando a ficha; `REPROVAR`
  transforma S0/S1 em tarefas nomeadas.

## 7. Aceite deste roteiro (metade VM, já entregue)

- [x] Roteiro + template MD/JSON com 21 pontos, critério passa/falha e campo
      de captura por ponto; 9 pontos com vídeo obrigatório.
- [x] Validador + testes verdes cobrindo: ficha válida passa; ponto sem
      captura/vídeo reprova; `APROVAR` com S1 aberto reprova;
      `APROVAR_COM_AJUSTES` exige correção datada com dono; pré-condição
      falsa reprova sem `ABORTADA`; `approved=true` referenciado reprova;
      fallback reprova; decisão sem assinatura reprova; template em branco
      reprova.
- [x] Ponteiros em `AUTHORED_STREETS.md` e `COSTA_AUTORAL.md`; nenhum
      `approved` alterado.
- [ ] Sessão no PC executada, ficha preenchida passando no validador
      (exit 0), decisão assinada coerente com §5 e `approved=false`
      preservado em todos os arquivos — **pendente do Ordax** (D6/D8).
