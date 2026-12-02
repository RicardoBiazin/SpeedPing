/*
 * Perda de pacotes real, medida no navegador, sem servidor próprio.
 *
 * O navegador não manda ICMP nem UDP puro. A saída é o WebRTC: um canal de dados NÃO confiável
 * ({ordered:false, maxRetransmits:0}) viaja por UDP e não retransmite nada, então um pacote
 * perdido continua perdido. O mesmo princípio do packetlosstest.com e do speed.cloudflare.com.
 *
 * Aqui não existe um servidor de eco nosso. A página cria DOIS pares WebRTC (A e B) e força o
 * caminho por um servidor TURN da Cloudflare (iceTransportPolicy:'relay'). Os pacotes numerados
 * saem de A, sobem pela internet do visitante até o TURN, descem de volta e chegam em B. Quem
 * perde pacote no caminho (Wi-Fi ruim, roteador, provedor) perde aqui. Como A e B estão na mesma
 * página, o relógio é um só: dá para medir também o atraso e o jitter do caminho UDP.
 *
 * Limite: mede o caminho até a borda da Cloudflare mais próxima, não até cada local escolhido.
 */

import { arredondar, jitter, mediana, percentual } from "./estatistica.ts";
import type { ResultadoPerda } from "../tipos.ts";

export const TAMANHO_PACOTE = 200;
export const ATRASO_ACEITAVEL_MS = 200;

/**
 * Fecha as contas: `atrasos` tem, por número de sequência, o tempo (ms) entre enviar e receber.
 * O que não está no mapa se perdeu. Duplicados já entram uma vez só (o mapa).
 */
export function calcularPerda(enviados: number, atrasos: Map<number, number>, limiteMs = ATRASO_ACEITAVEL_MS): ResultadoPerda {
  const recebidos = atrasos.size;
  const ordem = [...atrasos.entries()].sort((a, b) => a[0] - b[0]).map(([, ms]) => ms);
  const lentos = ordem.filter((ms) => ms > limiteMs).length;
  return {
    enviados,
    recebidos,
    perdaPct: percentual(Math.max(0, enviados - recebidos), enviados),
    atrasadosPct: percentual(lentos, enviados),
    rttMs: arredondar(mediana(ordem), 1),
    jitterMs: arredondar(jitter(ordem), 1),
  };
}

export interface OpcoesPerda {
  iceServers: RTCIceServer[];
  /** 'relay' em produção (caminho pelo TURN). 'all' só nos testes locais, sem TURN. */
  politica?: RTCIceTransportPolicy;
  pacotesPorSegundo?: number;
  duracaoMs?: number;
  sinal?: AbortSignal;
  aoProgresso?: (fracao: number) => void;
}

const dorme = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** Mede a perda pelo caminho WebRTC. Lança erro se a conexão (TURN) não abrir. */
export async function medirPerda(o: OpcoesPerda): Promise<ResultadoPerda> {
  const pps = o.pacotesPorSegundo ?? 20;
  const duracao = o.duracaoMs ?? 10_000;
  const config: RTCConfiguration = { iceServers: o.iceServers, iceTransportPolicy: o.politica ?? "relay" };
  const a = new RTCPeerConnection(config);
  const b = new RTCPeerConnection(config);
  const enviadoEm = new Map<number, number>();
  const atrasos = new Map<number, number>();
  let parar = false;
  try {
    a.onicecandidate = (e) => { if (e.candidate) void b.addIceCandidate(e.candidate).catch(() => {}); };
    b.onicecandidate = (e) => { if (e.candidate) void a.addIceCandidate(e.candidate).catch(() => {}); };

    const canalA = a.createDataChannel("perda", { ordered: false, maxRetransmits: 0 });
    canalA.binaryType = "arraybuffer";
    b.ondatachannel = (ev) => {
      ev.channel.binaryType = "arraybuffer";
      ev.channel.onmessage = (m) => {
        const agora = performance.now();
        const dados = m.data as ArrayBuffer;
        if (!(dados instanceof ArrayBuffer) || dados.byteLength < 4) return;
        const seq = new DataView(dados).getUint32(0);
        const t0 = enviadoEm.get(seq);
        if (t0 != null && !atrasos.has(seq)) atrasos.set(seq, agora - t0);
      };
    };

    const aberto = new Promise<void>((resolve, reject) => {
      const prazo = setTimeout(() => reject(new Error("O canal UDP não abriu (TURN indisponível ou bloqueado pela rede).")), 10_000);
      canalA.onopen = () => {
        clearTimeout(prazo);
        resolve();
      };
      a.oniceconnectionstatechange = () => {
        if (a.iceConnectionState === "failed") {
          clearTimeout(prazo);
          reject(new Error("A conexão com o servidor TURN falhou."));
        }
      };
    });

    const oferta = await a.createOffer();
    await a.setLocalDescription(oferta);
    await b.setRemoteDescription(oferta);
    const resposta = await b.createAnswer();
    await b.setLocalDescription(resposta);
    await a.setRemoteDescription(resposta);
    await aberto;

    const total = Math.max(1, Math.round((pps * duracao) / 1000));
    const pacote = new Uint8Array(TAMANHO_PACOTE);
    const vista = new DataView(pacote.buffer);
    const inicio = performance.now();
    for (let seq = 0; seq < total && !parar && !o.sinal?.aborted; seq++) {
      // Cada pacote tem a hora marcada na tabela do envio, e não no relógio do laço, para o atraso ser fiel.
      vista.setUint32(0, seq);
      enviadoEm.set(seq, performance.now());
      if (canalA.readyState !== "open") break;
      canalA.send(pacote);
      o.aoProgresso?.((seq + 1) / total);
      const proximo = inicio + ((seq + 1) * 1000) / pps;
      await dorme(Math.max(0, proximo - performance.now()));
    }
    // Espera os retardatários antes de fechar a conta (um pacote lento ainda conta como recebido).
    await dorme(1500);
    return calcularPerda(enviadoEm.size, atrasos);
  } finally {
    parar = true;
    try { a.close(); } catch { /* já fechado */ }
    try { b.close(); } catch { /* já fechado */ }
  }
}

/**
 * Pede à função do site as credenciais TURN (vida curta). null = o site não tem TURN configurado.
 * Lança erro em qualquer outra falha.
 */
export async function buscarServidoresIce(sinal?: AbortSignal, buscar: typeof fetch = fetch): Promise<RTCIceServer[] | null> {
  const r = await buscar("/api/turn", { method: "POST", cache: "no-store", signal: sinal });
  if (r.status === 429) throw new Error("Muitos testes de perda de pacotes seguidos neste endereço. Tente de novo em 1 hora.");
  if (r.status === 503) {
    const j = (await r.json().catch(() => ({}))) as { motivo?: string };
    if (j.motivo === "limite-diario") throw new Error("O limite diário do teste de perda de pacotes foi atingido. Tente amanhã.");
    if (j.motivo === "contador") throw new Error("O teste de perda de pacotes está indisponível no momento.");
    return null;
  }
  if (!r.ok) throw new Error(`O site respondeu ${r.status} ao pedir o servidor TURN.`);
  const j = (await r.json()) as { iceServers?: unknown };
  const lista = Array.isArray(j.iceServers) ? j.iceServers : j.iceServers ? [j.iceServers] : [];
  const servidores = lista.filter((s): s is RTCIceServer => !!s && typeof s === "object" && "urls" in s);
  return servidores.length ? servidores : null;
}
