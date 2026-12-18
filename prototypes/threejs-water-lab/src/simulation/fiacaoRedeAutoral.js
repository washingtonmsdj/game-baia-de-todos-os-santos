// Fiação tráfego/pedestres sobre a rede autoral (nº 11 + nº 12):
// decisão única, pura e fail-closed que o main.js consome em poucas
// linhas — flags opt-in (?viagem=autoral, ?npc=autoral, ?carros=N),
// gates (ruas=1, traffic ligado, fonte==='rede'), fallback declarado
// e fragmentos de snapshot/configEfetiva. Nenhuma candidata é
// promovida: approved=false em tudo, canônico v0 intocado (optIn de
// ?viagem=1 mantém a semântica; autoral entra em modo/fonte aditivos).
import {prepararRedeAutoralTrafego,gerarViagensAutorais,
  planejarProximaViagemAutoral,travessiasCedenciaAutorais}
  from './redeAutoralTrafego.js';
import {prepararFontePedonalAutoral} from './authoredPedestrianSource.js';
import {resolverDimensoesCarro,quantidadeCarrosAutoral,
  CARROS_AUTORAL_PADRAO,CARROS_AUTORAL_TETO} from './urban.js';
import {mensagemDeErro} from '../erroCore.mjs';

// ?carros=N: régua única em urban.js (a mesma de
// config.quantidadeCarros), reexportada p/ quem já importava daqui.
export {quantidadeCarrosAutoral,CARROS_AUTORAL_PADRAO,CARROS_AUTORAL_TETO};

// Resolve os dois opt-ins sobre o mesmo ruasDoc residente (zero
// fetch novo). Retorno:
// - configViagem: fragmento p/ espalhar sobre configSimulacao
//   ({viagens,planejarProximaViagem,cedenciaCrossings,
//   quantidadeCarros,groundYNPC}) ou null (fallback declarado);
// - fontePedonal: fonte autoral pronta p/ UrbanSimulation, ou o
//   fallback recebido com motivo fundido, ou null se npc!=autoral;
// - resumo: fragmentos serializáveis p/ configEfetiva/snapshot.
// Leitura protegida campo a campo, uma única vez (mesma régua dos
// demais núcleos): getter hostil nas opções vale o padrão declarado
// do campo, sem derrubar a decisão nem apagar o campo são ao lado;
// getter mutante não valida um valor e entrega outro.
const campoFiacao=(opcoes,chave,padrao=null)=>{
  try{const valor=opcoes?.[chave];return valor===undefined?padrao:valor;}
  catch{return padrao;}
};
// Cópia rasa protegida: spread cru lançava em getter hostil de
// qualquer chave do fallback/resumo; chave ilegível vale ausente.
const copiaProtegida=(valor)=>{
  if(!valor||typeof valor!=='object')return {};
  const copia={};
  let chaves=[];try{chaves=Object.keys(valor);}catch{return copia;}
  for(const chave of chaves){
    try{copia[chave]=valor[chave];}catch{/* ilegível: ausente */}
  }
  return copia;
};

export function resolverRedeAutoral(opcoes={}){
  const campo=(chave,padrao=null)=>campoFiacao(opcoes,chave,padrao);
  const viagem=campo('viagem'),npc=campo('npc'),carros=campo('carros');
  const ruasOptIn=campo('ruasOptIn',false);
  const trafficEnabled=campo('trafficEnabled',false);
  const ruasDoc=campo('ruasDoc'),ruasFonte=campo('ruasFonte');
  const config=campo('config'),sinais=campo('sinais');
  const junction=campo('junction'),marcosDoc=campo('marcosDoc');
  const fallbackPedonal=campo('fallbackPedonal');
  const groundAmostrador=campo('groundAmostrador');
  const dimensoesCarro=campo('dimensoesCarro');
  const viagemPedida=viagem==='autoral';
  const npcPedido=npc==='autoral';
  const resumo={
    viagem:{modo:viagemPedida?'autoral':(viagem??null),
      fonte:null,approved:false,motivo:null},
    npc:{modo:npcPedido?'autoral':(npc??null),
      fonte:null,approved:false,motivo:null}};
  let configViagem=null,fontePedonal=null;

  // Gate comum: doc corredor/ausente nunca finge rede global.
  // Booleano estrito: 'false'/1/[] (família URL/save) não ligam o
  // opt-in declarado desligado — só true de verdade abre o gate.
  const gateRede=()=>{
    if(ruasOptIn!==true)return 'ruas-sem-opt-in';
    if(ruasFonte!=='rede')return `ruas-sem-rede-global:${ruasFonte??'ausente'}`;
    if(!ruasDoc)return 'ruas-doc-ausente';
    return null;
  };

  if(viagemPedida){
    const motivoGate=gateRede()??(trafficEnabled!==true?'traffic-desligado':null);
    if(motivoGate){
      resumo.viagem.fonte='fallback-tours';
      resumo.viagem.motivo=motivoGate;
    }else{
      let larguraCarroM=null,dimensoes=null,dimensoesErro=null;
      try{dimensoes=dimensoesCarro?resolverDimensoesCarro(dimensoesCarro):null;
        larguraCarroM=dimensoes?.largura??null;}
      catch(e){/* largura inválida: faixasEstreitas null + erro nomeado
        no resumo (antes sumia e dimensoesCarro null parecia ausência) */
        dimensoesErro=mensagemDeErro(e);}
      const rede=prepararRedeAutoralTrafego(ruasDoc,{larguraCarroM});
      const qtd=quantidadeCarrosAutoral(carros);
      const gerado=rede.erro?{viagens:[],resumo:{erro:rede.erro}}
        :gerarViagensAutorais(rede,{quantidade:qtd.efetivo,sinais,junction});
      if(!gerado.viagens.length){
        resumo.viagem.fonte='fallback-tours';
        resumo.viagem.motivo=gerado.resumo.erro??'sem-viagens-autorais';
        resumo.viagem.dimensoesErro=dimensoesErro;
      }else{
        const cedenciaCrossings=travessiasCedenciaAutorais(ruasDoc);
        configViagem={viagens:gerado.viagens,
          planejarProximaViagem:({carId,origem,sequencia})=>
            planejarProximaViagemAutoral(rede,
              {carId,origem,sequencia,sinais,junction}),
          cedenciaCrossings,quantidadeCarros:qtd.efetivo};
        resumo.viagem={modo:'autoral',fonte:'viagem-od-rede-autoral',
          approved:false,motivo:null,
          quantidadeCarros:qtd,
          cedencia:{total:cedenciaCrossings.length,
            comConflito:cedenciaCrossings
              .filter(c=>c.conflict_lane_ids?.length).length,
            semConflito:cedenciaCrossings
              .filter(c=>Array.isArray(c.conflict_lane_ids)
                &&!c.conflict_lane_ids.length).length},
          dimensoesCarro:dimensoes,dimensoesErro,rede:gerado.resumo};
      }
    }
  }

  if(npcPedido){
    const motivoGate=gateRede();
    if(motivoGate){
      // Mesmo contrato do adaptador: fallback com motivo fundido.
      const motivo=`npc=autoral recusada (${motivoGate})`;
      const fallbackCopia=fallbackPedonal?copiaProtegida(fallbackPedonal):null;
      fontePedonal=fallbackCopia?{...fallbackCopia,
        motivo:`${motivo}; fallback ${fallbackCopia.fonte}`,
        resumo:{...copiaProtegida(fallbackCopia.resumo),
          autoralRecusada:{fonte:'rede-autoral',recusada:true,
            motivo:motivoGate,approved:false}}}:null;
      resumo.npc.fonte=fontePedonal?.fonte??null;
      resumo.npc.motivo=motivo;
    }else{
      fontePedonal=prepararFontePedonalAutoral({ruasDoc,ruasFonte,
        config,marcosDoc,fallback:fallbackPedonal,groundAmostrador});
      resumo.npc.fonte=fontePedonal.fonte;
      resumo.npc.motivo=fontePedonal.motivo;
      resumo.npc.resumo=fontePedonal.resumo;
      // groundY viaja na config da simulação (urban passa ao NPCGrafo);
      // sem viagem autoral, fragmento mínimo só com groundY.
      if(fontePedonal.fonte==='rede-autoral'&&fontePedonal.groundY){
        configViagem={...(configViagem??{}),
          groundYNPC:fontePedonal.groundY};
      }
    }
  }
  return {configViagem,fontePedonal,resumo};
}
