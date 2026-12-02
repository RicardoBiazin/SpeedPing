/*
 * Teste contra os servidores públicos do Measurement Lab (M-Lab) pelo protocolo ndt7.
 *
 * Por que o cliente é próprio e não o @m-lab/ndt7: o pacote sobrescreve a consulta do serviço de
 * localização e perde o parâmetro `region`, que é o que deixa o visitante escolher o local.
 *
 * Fluxo: 1) consulta https://locate.measurementlab.net/v2/nearest/ndt/ndt7?region=BR-SP e recebe
 * servidores com endereços wss já assinados (access_token de vida curta, por isso a consulta é
 * feita logo antes de cada teste); 2) abre um WebSocket com o subprotocolo net.measurementlab.ndt.v7;
 * 3) download: o servidor despeja dados e manda a cada ~250 ms uma medição em JSON (TCPInfo);
 *    upload: o navegador despeja dados e a medição do servidor diz quantos bytes chegaram.
 *
 * Importante: a M-Lab PUBLICA os resultados, junto com o IP do visitante. O aviso e o aceite estão
 * na tela, e os limites dela (40 testes por dia por pessoa) são contados em cota.ts.
 */

import { aquecimentoMs, mbpsEstavel, mbpsRecente, mediana, percentual, type Amostra } from "./estatistica.ts";
import type { Selecao } from "../locais.ts";

export const LOCATE = "https://locate.measurementlab.net/v2/nearest/ndt/ndt7";
const SUBPROTOCOLO = "net.measurementlab.ndt.v7";

export interface ServidorMlab {
  maquina: string;
  cidade: string;
  pais: string;
  urlDownload: string;
  urlUpload: string;
}

export interface MedicaoNdt7 {
  /** Todos em milissegundos (o servidor manda microssegundos). */
  minRttMs?: number;
  rttMs?: number;
  rttVarMs?: number;
  elapsedMs?: number;
  bytesReceived?: number;
  bytesSent?: number;
  bytesRetrans?: number;
}

export function urlLocate(s: Selecao & { tipo: "mlab" }, versao: string): string {
  const p = new URLSearchParams();
  if (/^[A-Z]{2}-[A-Z]{2}$/.test(s.codigo)) p.set("region", s.codigo);
  else {
    p.set("country", s.codigo);
    p.set("strict", "true");
  }
  p.set("client_name", "speedping");
  p.set("client_version", versao);
  return `${LOCATE}?${p.toString()}`;
}

/** Pega o primeiro servidor da resposta do serviço de localização (o mais próximo do centro da região). */
export function escolherServidor(json: unknown): ServidorMlab {
  const lista = (json as { results?: unknown } | null)?.results;
  if (!Array.isArray(lista)) throw new Error("A M-Lab não devolveu servidores para esse local.");
  for (const r of lista as Array<Record<string, any>>) {
    const urls = (r?.urls ?? {}) as Record<string, string>;
    const down = urls["wss:///ndt/v7/download"];
    const up = urls["wss:///ndt/v7/upload"];
    if (typeof down === "string" && typeof up === "string" && down.startsWith("wss://") && up.startsWith("wss://")) {
      return {
        maquina: String(r.machine ?? r.hostname ?? ""),
        cidade: String(r.location?.city ?? ""),
        pais: String(r.location?.country ?? ""),
        urlDownload: down,
        urlUpload: up,
      };
    }
  }
  throw new Error("A M-Lab não tem servidor disponível para esse local.");
}

export async function localizar(s: Selecao & { tipo: "mlab" }, versao: string, sinal?: AbortSignal): Promise<ServidorMlab> {
  const r = await fetch(urlLocate(s, versao), { cache: "no-store", signal: sinal });
  if (r.status === 429) throw new Error("A M-Lab recusou: limite de testes atingido. Tente mais tarde.");
  if (!r.ok) throw new Error(`Serviço de localização da M-Lab respondeu ${r.status}.`);
  return escolherServidor(await r.json());
}

const ms = (us: unknown): number | undefined => (typeof us === "number" && Number.isFinite(us) ? us / 1000 : undefined);
const num = (x: unknown): number | undefined => (typeof x === "number" && Number.isFinite(x) ? x : undefined);

/** Lê uma medição do servidor ndt7 (texto JSON). Devolve null se não for uma medição. */
export function lerMedicao(texto: string): MedicaoNdt7 | null {
  let j: any;
  try {
    j = JSON.parse(texto);
  } catch {
    return null;
  }
  const t = j?.TCPInfo;
  if (!t || typeof t !== "object") return null;
  return {
    minRttMs: ms(t.MinRTT), rttMs: ms(t.RTT), rttVarMs: ms(t.RTTVar), elapsedMs: ms(t.ElapsedTime),
    bytesReceived: num(t.BytesReceived), bytesSent: num(t.BytesSent), bytesRetrans: num(t.BytesRetrans),
  };
}

export function retransmissaoNdt7(m: MedicaoNdt7 | null): number | null {
  if (!m || m.bytesSent == null || m.bytesRetrans == null || m.bytesSent < 100_000) return null;
  return percentual(m.bytesRetrans, m.bytesSent);
}

function abrir(url: string, sinal?: AbortSignal): Promise<WebSocket> {
  return new Promise((resolve, reject) => {
    if (sinal?.aborted) return reject(new Error("Cancelado."));
    const ws = new WebSocket(url, SUBPROTOCOLO);
    ws.binaryType = "arraybuffer";
    const prazo = setTimeout(() => {
      ws.close();
      reject(new Error("Tempo esgotado ao conectar no servidor da M-Lab."));
    }, 8000);
    ws.onopen = () => {
      clearTimeout(prazo);
      resolve(ws);
    };
    ws.onerror = () => {
      clearTimeout(prazo);
      reject(new Error("Não foi possível conectar no servidor da M-Lab (limite de testes ou bloqueio de rede)."));
    };
  });
}

export interface OpcoesNdt7 {
  duracaoMs: number;
  sinal?: AbortSignal;
  aoAmostra?: (mbps: number, fracao: number) => void;
}

export interface ResultadoNdt7 {
  mbps: number | null;
  bytes: number;
  pingMs: number | null;
  jitterMs: number | null;
  retransPct: number | null;
}

/** Download pelo ndt7: conta os bytes que chegam; as medições do servidor dão ping (MinRTT) e jitter (RTTVar). */
export async function medirDownloadNdt7(url: string, o: OpcoesNdt7): Promise<ResultadoNdt7> {
  const ws = await abrir(url, o.sinal);
  let total = 0;
  const amostras: Amostra[] = [{ t: 0, bytes: 0 }];
  const medicoes: MedicaoNdt7[] = [];
  const t0 = performance.now();
  await new Promise<void>((resolve) => {
    const terminar = () => {
      clearInterval(relogio);
      clearTimeout(fim);
      o.sinal?.removeEventListener("abort", terminar);
      try { ws.close(1000); } catch { /* já fechado */ }
      resolve();
    };
    const relogio = setInterval(() => {
      const t = performance.now() - t0;
      amostras.push({ t, bytes: total });
      o.aoAmostra?.(mbpsRecente(amostras), Math.min(1, t / o.duracaoMs));
    }, 100);
    const fim = setTimeout(terminar, o.duracaoMs);
    o.sinal?.addEventListener("abort", terminar, { once: true });
    ws.onmessage = (e) => {
      if (typeof e.data === "string") {
        total += e.data.length;
        const m = lerMedicao(e.data);
        if (m) medicoes.push(m);
      } else total += (e.data as ArrayBuffer).byteLength;
    };
    ws.onclose = terminar;
    ws.onerror = terminar;
  });
  amostras.push({ t: Math.min(performance.now() - t0, o.duracaoMs), bytes: total });
  const minimos = medicoes.map((m) => m.minRttMs).filter((x): x is number => x != null);
  const variacoes = medicoes.map((m) => m.rttVarMs).filter((x): x is number => x != null);
  return {
    mbps: o.sinal?.aborted ? null : mbpsEstavel(amostras, aquecimentoMs(o.duracaoMs)),
    bytes: total,
    pingMs: minimos.length ? Math.min(...minimos) : null,
    jitterMs: mediana(variacoes),
    retransPct: retransmissaoNdt7(medicoes[medicoes.length - 1] ?? null),
  };
}

/** Upload pelo ndt7: o navegador despeja dados; a velocidade vem do que o SERVIDOR diz ter recebido. */
export async function medirUploadNdt7(url: string, o: OpcoesNdt7): Promise<ResultadoNdt7> {
  const ws = await abrir(url, o.sinal);
  const bloco = new Uint8Array(256 * 1024);
  for (let i = 0; i < bloco.length; i += 65536) crypto.getRandomValues(bloco.subarray(i, i + 65536));
  const amostras: Amostra[] = [{ t: 0, bytes: 0 }];
  const t0 = performance.now();
  let parou = false;
  let ultimoServidor = 0;
  await new Promise<void>((resolve) => {
    const terminar = () => {
      parou = true;
      clearTimeout(fim);
      o.sinal?.removeEventListener("abort", terminar);
      try { ws.close(1000); } catch { /* já fechado */ }
      resolve();
    };
    const fim = setTimeout(terminar, o.duracaoMs);
    o.sinal?.addEventListener("abort", terminar, { once: true });
    const encher = () => {
      if (parou) return;
      let n = 0;
      while (ws.bufferedAmount < 8_000_000 && n++ < 32) {
        ws.send(bloco);
      }
      setTimeout(encher, 4);
    };
    ws.onmessage = (e) => {
      if (typeof e.data !== "string") return;
      const m = lerMedicao(e.data);
      if (m?.bytesReceived != null && m.elapsedMs != null && m.elapsedMs > ultimoServidor) {
        ultimoServidor = m.elapsedMs;
        amostras.push({ t: m.elapsedMs, bytes: m.bytesReceived });
        o.aoAmostra?.(mbpsRecente(amostras, 800), Math.min(1, (performance.now() - t0) / o.duracaoMs));
      }
    };
    ws.onclose = terminar;
    ws.onerror = terminar;
    encher();
  });
  const bytes = amostras[amostras.length - 1]?.bytes ?? 0;
  return {
    mbps: o.sinal?.aborted ? null : mbpsEstavel(amostras, aquecimentoMs(o.duracaoMs)),
    bytes,
    pingMs: null,
    jitterMs: null,
    retransPct: null,
  };
}
