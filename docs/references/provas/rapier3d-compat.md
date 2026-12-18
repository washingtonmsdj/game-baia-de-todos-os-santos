# Prova de licença — rapier3d-compat

- `@dimforge/rapier3d-compat` 0.17.3, vendorizado em
  `prototypes/threejs-water-lab/vendor/rapier3d-compat/`
  (`rapier.es.js` + `package.json` + `PATCH-LOCAL.md`).
- Licença declarada no `package.json` vendorizado: `Apache-2.0`.
  Repositório declarado: https://github.com/dimforge/rapier.js — conferido
  em 17/12/2026: GitHub classifica o repo como "Apache License 2.0
  (Apache-2.0)" e há arquivo `LICENSE` na raiz (repo arquivado/migrado
  para dimforge/rapier, subpasta typescript).
- Copyright: Dimforge / Sébastien Crozet (colaborador declarado no
  `package.json` vendorizado).
- Correção de 17/12/2026 (nº 16): adicionados
  `vendor/rapier3d-compat/LICENSE` (texto integral Apache-2.0) e
  `vendor/rapier3d-compat/NOTICE` (copyright + nota do patch local), como a
  Apache-2.0 exige em redistribuição — antes o vendor não tinha nenhum dos
  dois.
- Patch local: init do wasm na forma `{module_or_path: ...}`
  (ver `PATCH-LOCAL.md` no vendor); ao atualizar o vendor, reaplicar ou
  conferir se a versão nova já corrigiu, e atualizar LICENSE/NOTICE.
