# Varredura de segredos — 17/12/2026 (nº 16)

Estado honesto: **gitleaks e trufflehog não estão instalados na VM**, então
a varredura histórica completa (`gitleaks detect --log-opts="--all"`) **não
foi executada aqui** e não é fingida neste relatório. O que foi feito:

- Workflow `.github/workflows/seguranca.yml` criado (gitleaks em push/PR,
  disparo manual e varredura semanal, `permissions: contents: read` com
  comentários em PR desligados, actions pinadas por SHA) — a primeira
  execução em CI é a varredura histórica de fato (fetch-depth 0).
- `.gitleaks.toml` na raiz sem allowlist, apontado explicitamente via
  `GITLEAKS_CONFIG`; contrato do gate coberto por
  `tests/test_gitleaks_gate.py`.
- Varredura leve local por padrões de alto sinal nos arquivos versionados
  (AKIA…, ghp_…, github_pat_…, chave privada PEM, xox…), excluindo o vendor
  Rapier (wasm em base64 gera falso positivo de padrão curto): **0
  achados** em 17/12/2026. Isso não substitui o gitleaks: não cobre
  histórico por blob nem conteúdo LFS.
- Baseline da frente 13: 0 ocorrências em 1.419 arquivos; nenhum nome
  sensível no histórico (limites: LFS não lido, histórico por nome).

Pendência: após o primeiro push com o workflow, arquivar aqui o resultado
da CI; teste negativo deliberado (segredo sintético em branch descartável,
nunca na principal) conforme prep-16 §6.7. Achado real = rotação +
aviso ao Ordax.
