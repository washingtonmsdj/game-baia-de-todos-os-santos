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
export function resolverRedeAutoral(opcoes={}){
  const {viagem=null,npc=null,carros=null,ruasOptIn=false,
    trafficEnabled=false,ruasDoc=null,ruasFonte=null,config=null,
    sinais=null,junction=null,marcosDoc=null,fallbackPedonal=null,
    groundAmostrador=null,dimensoesCarro=null}=opcoes??{};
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
      fontePedonal=fallbackPedonal?{...fallbackPedonal,
        motivo:`${motivo}; fallback ${fallbackPedonal.fonte}`,
        resumo:{...fallbackPedonal.resumo,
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
