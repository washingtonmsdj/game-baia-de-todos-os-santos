// Fonte única de créditos e licenças do Bay of All Saints (nº 16, onda 3).
// Módulo puro, sem DOM e sem Three.js: a tela inicial, a ajuda e o
// CREDITS.txt do build consomem esta lista; nenhum texto de crédito vive
// duplicado em superfície de UI. `fonteId` casa com
// docs/references/SOURCE_REGISTRY.json — o teste test-creditos.mjs falha
// se fonte de produção com attribution_required ficar sem linha aqui.
import { escaparHtml } from './erroCore.mjs';

// Re-export: o escape mora no nucleo puro (erroCore, SSOT das
// telas); quem ja importava daqui segue importando daqui.
export { escaparHtml };

export const CREDITOS = [
  {
    titulo: 'Dados do mapa',
    linhas: [
      {
        fonteId: 'osm-geofabrik',
        nome: 'OpenStreetMap',
        texto: '© OpenStreetMap contributors. Vias, footprints e POIs obtidos via Geofabrik, sob a Open Database License (ODbL).',
        url: 'https://www.openstreetmap.org/copyright',
      },
    ],
  },
  {
    titulo: 'Elevação',
    linhas: [
      {
        fonteId: 'aleph-elevation-legacy-mvp',
        nome: 'Mapzen/Tilezen Terrain Tiles',
        // Estado real do registro: PENDENTE_VERIFICACAO. Não declarar
        // licença fechada enquanto as fontes subjacentes do recorte não
        // forem confirmadas; o gate de build público reprova fonte
        // pendente com purpose declarado (validar-licencas-build).
        texto: 'Relevo de referência dos Terrain Tiles (Mapzen/Tilezen, AWS Open Data), mosaico com SRTM em terra e ETOPO1 na batimetria. Atribuição/licença das fontes subjacentes do recorte ainda em verificação.',
        url: 'https://registry.opendata.aws/terrain-tiles/',
      },
    ],
  },
  {
    titulo: 'Ortoimagem de referência',
    linhas: [
      {
        fonteId: 'prefeitura-salvador-ortoimagem',
        nome: 'Prefeitura de Salvador',
        // PROVISÓRIO — fonte primária pendente (D4): attribution_text_exact
        // é null no registro. Nunca apresentar este texto como citação
        // oficial; o gate reprova build público enquanto for provisório.
        texto: 'PROVISÓRIO: medições de traçado conferidas sobre ortoimagem da Prefeitura de Salvador (referência interna; tiles não redistribuídos; uso comercial proibido até autorização/decisão D4). Texto exato de citação pendente da fonte primária.',
      },
    ],
  },
  {
    titulo: 'Software de terceiros',
    linhas: [
      {
        fonteId: null,
        nome: 'Three.js',
        texto: 'Motor 3D atual do protótipo, sob licença MIT. Avisos completos em THIRD_PARTY_NOTICES.txt.',
        url: 'https://threejs.org',
      },
      {
        fonteId: 'aleph-tool',
        nome: 'Aleph (Belluxx/Aleph)',
        texto: 'Ferramenta de aquisição de referência geográfica e proveniência, sob licença MIT; a licença cobre o software, não os dados obtidos de serviços externos.',
        url: 'https://github.com/Belluxx/Aleph',
      },
      {
        fonteId: 'rapier3d-compat',
        nome: 'Rapier (@dimforge/rapier3d-compat 0.17.3)',
        texto: 'Física, sob Apache License 2.0 (Apache-2.0; vendor/rapier3d-compat/LICENSE e NOTICE), com patch local documentado em vendor/rapier3d-compat/PATCH-LOCAL.md.',
        url: 'https://rapier.rs',
      },
      {
        fonteId: null,
        nome: 'Vite e demais dependências',
        texto: 'Dependências de build/runtime sob MIT/ISC/BSD-3-Clause; lista gerada do lockfile em THIRD_PARTY_NOTICES.txt.',
      },
    ],
  },
  {
    titulo: 'Modelos de terceiros',
    linhas: [
      {
        fonteId: 'glb-executive-sedan-cc0',
        nome: 'Executive sedan (3DAssets.dev)',
        texto: 'Modelo-base CC0 1.0 Universal; prova arquivada em docs/references/provas/glb-executive-sedan-cc0.md.',
        url: 'https://3dassets.dev/assets/transport-collection-hd-executive-sedan-cfa7dfcf',
      },
      {
        fonteId: 'glb-premium-saloon-cc0',
        nome: 'Four-door saloon (3DAssets.dev)',
        texto: 'Modelo-base CC0 1.0 Universal; prova arquivada em docs/references/provas/glb-premium-saloon-cc0.md.',
        url: 'https://3dassets.dev/assets/car-park-and-road-vehicle-fleet-saloon-ad831b1f',
      },
    ],
  },
  {
    titulo: 'Projeto',
    linhas: [
      {
        fonteId: null,
        nome: 'Bay of All Saints',
        // Estado jurídico atual, sem fingir abertura: LICENSE do projeto
        // depende da decisão D4 do Ordax (prep-16 §3.7).
        texto: '© Ordax — todos os direitos reservados. Nenhuma licença do projeto foi concedida até decisão D4; dados e software de terceiros mantêm as licenças acima.',
      },
    ],
  },
];

// Congelado fundo (mesma régua dos vocabulários ajuda/boot/menu):
// importador mutando seção/linha reescrevia atribuição e licença
// no menu, na ajuda e no CREDITS.txt gerado — inclusive trocando
// a URL de crédito por esquema clicável fora do declarado
// (javascript:) ou duplicando fonteId p/ o gate de licenças.
for (const secao of CREDITOS) {
  for (const linha of secao.linhas) Object.freeze(linha);
  Object.freeze(secao.linhas);
  Object.freeze(secao);
}
Object.freeze(CREDITOS);

export function creditosFonteIds() {
  return CREDITOS.flatMap((s) => s.linhas.map((l) => l.fonteId).filter(Boolean));
}

export function creditosTextoPlano() {
  const partes = ['Bay of All Saints — Créditos e licenças', ''];
  for (const secao of CREDITOS) {
    partes.push(secao.titulo);
    for (const linha of secao.linhas) {
      partes.push(`- ${linha.nome}: ${linha.texto}${linha.url ? ` (${linha.url})` : ''}`);
    }
    partes.push('');
  }
  partes.push('Gate de build público: node scripts/validar-licencas-build.mjs (fail-closed).');
  return partes.join('\n') + '\n';
}

// HTML escapado por construção: nenhum campo entra cru. `escapar` é
// injetável para reaproveitar o escape da superfície que renderiza.
// Link externo abre em nova aba: créditos moram em modal do menu/
// ajuda e navegar na mesma aba descartava a sessão do jogo (boot,
// posição e estado em memória) por um clique de consulta. O texto
// visível segue a URL (atribuição transparente), mas o nome
// acessível diz de quem é o site e avisa a nova aba — sem isso o
// leitor de tela anunciava a URL crua e a troca de aba era surpresa.
export function creditosHtml(escapar = escaparHtml) {
  // Escape injetado só vale função de verdade: null/'false'/1
  // (truthy ou não) lançava TypeError no render dos créditos do
  // menu/ajuda em vez de cair no escape padrão declarado — mesma
  // régua dos callbacks das telas. Função real segue valendo exata.
  const escaparSeguro = typeof escapar === 'function' ? escapar : escaparHtml;
  return CREDITOS.map((secao) => {
    const itens = secao.linhas.map((linha) => {
      const link = linha.url
        ? ` <a href="${escaparSeguro(linha.url)}" target="_blank" rel="noopener noreferrer" aria-label="Site de ${escaparSeguro(linha.nome)} (abre em nova aba)">${escaparSeguro(linha.url)}</a>`
        : '';
      return `<li><strong>${escaparSeguro(linha.nome)}:</strong> ${escaparSeguro(linha.texto)}${link}</li>`;
    }).join('');
    return `<section><h3>${escaparSeguro(secao.titulo)}</h3><ul>${itens}</ul></section>`;
  }).join('');
}
