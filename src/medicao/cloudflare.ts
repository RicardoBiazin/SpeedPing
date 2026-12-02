/*
 * Teste contra a rede da Cloudflare (speed.cloudflare.com), que responde pelo ponto de presença
 * mais próximo (anycast): ping, jitter, download e upload com várias conexões ao mesmo tempo.
 *
 * Os endereços __down e __up são os mesmos que o speed.cloudflare.com usa. Mandam
 * Access-Control-Allow-Origin e Timing-Allow-Origin "*", e expõem os cabeçalhos cf-meta-*
 * (IP, ASN, cidade e ponto de presença do visitante) e o Server-Timing, onde o campo cfL4
 * traz as estatísticas TCP da conexão (pacotes enviados e retransmitidos).
 *
 * Este é o ÚNICO arquivo que conhece o serviço: se a Cloudflare mudar ou fechar o acesso,
 * troca-se só ele.
 */

import {
  aquecimentoMs, jitter, mbpsEstavel, mbpsRecente, mediana, percentual,
  type Amostra,
} from "./estatistica.ts";

export const BASE = "https://speed.cloudflare.com";
const TAMANHO_DOWNLOAD = 25_000_000;
const TAMANHO_UPLOAD = 4 * 1024 * 1024;

export interface MetaCf {
  ip?: string;
  asn?: string;
  cidade?: string;
  pais?: string;
  colo?: string;
}

export interface CfL4 {
  rtt?: number;
  minRtt?: number;
  sent?: number;
  lost?: number;
  retrans?: number;
}

/** Pontos de presença da Cloudflare mais comuns para quem testa do Brasil (IATA -> cidade). */
export const COLOS: Record<string, string> = {
  GRU: "São Paulo", VCP: "Campinas", GIG: "Rio de Janeiro", SDU: "Rio de Janeiro", CNF: "Belo Horizonte",
  BSB: "Brasília", CWB: "Curitiba", FLN: "Florianópolis", POA: "Porto Alegre", SSA: "Salvador", REC: "Recife",
  FOR: "Fortaleza", BEL: "Belém", MAO: "Manaus", GYN: "Goiânia", CGB: "Cuiabá", NAT: "Natal", VIX: "Vitória",
  ITJ: "Itajaí", JOI: "Joinville", LDB: "Londrina", RAO: "Ribeirão Preto", SJP: "São José do Rio Preto",
  MIA: "Miami", EZE: "Buenos Aires", SCL: "Santiago", LIM: "Lima", BOG: "Bogotá", MVD: "Montevidéu",
  LIS: "Lisboa", MAD: "Madri", LHR: "Londres", FRA: "Frankfurt", AMS: "Amsterdã", JFK: "Nova York",
  EWR: "Nova York", ORD: "Chicago", DFW: "Dallas", LAX: "Los Angeles", SEA: "Seattle", ATL: "Atlanta",
};

export function nomeColo(colo: string | undefined): string {
  if (!colo) return "Cloudflare";
  const c = colo.toUpperCase();
  return COLOS[c] ? `${COLOS[c]} (${c})` : c;
}

/** Soma o tempo que a Cloudflare gastou processando o pedido (sai do tempo medido no navegador). */
export function tempoDoServidorMs(serverTiming: string | null | undefined): number {
  if (!serverTiming) return 0;
  let total = 0;
  for (const m of serverTiming.matchAll(/(cfSpeedWorker|cfSpeedEdge);dur=([\d.]+)/g)) total += Number(m[2]);
  return Number.isFinite(total) ? total : 0;
}

/** Lê o campo cfL4 do Server-Timing: ?proto=TCP&rtt=15992&min_rtt=15987&sent=5&lost=0&retrans=0 (RTT em µs). */
export function lerCfL4(serverTiming: string | null | undefined): CfL4 | null {
  const m = /cfL4;desc="\??([^"]*)"/.exec(serverTiming ?? "");
  if (!m) return null;
  const p = new URLSearchParams(m[1]);
  const n = (k: string): number | undefined => {
    const v = p.get(k);
    if (v == null || v === "") return undefined;
    const x = Number(v);
    return Number.isFinite(x) ? x : undefined;
  };
  return { rtt: n("rtt"), minRtt: n("min_rtt"), sent: n("sent"), lost: n("lost"), retrans: n("retrans") };
}

/**
 * O /cdn-cgi/trace (texto "chave=valor", com Access-Control-Allow-Origin "*") é a fonte do IP, do
 * país e do ponto de presença (colo). Os cabeçalhos cf-meta-colo/-city/-country que o __down
 * declara como expostos NÃO existem de fato (a resposta traz "colo:", "city:"..., que o navegador
 * não consegue ler por CORS): só cf-meta-ip chega. Conferido em 02/12/2026.
 */
export function lerTrace(texto: string): MetaCf {
  const campos = new Map<string, string>();
  for (const linha of texto.split(/\r?\n/)) {
    const i = linha.indexOf("=");
    if (i > 0) campos.set(linha.slice(0, i).trim(), linha.slice(i + 1).trim());
  }
  const v = (k: string) => campos.get(k) || undefined;
  return { ip: v("ip"), pais: v("loc"), colo: v("colo") };
}

export function lerMeta(h: { get(nome: string): string | null }): MetaCf {
  const v = (k: string) => h.get(k) || undefined;
  return {
    ip: v("cf-meta-ip"), asn: v("cf-meta-asn"), cidade: v("cf-meta-city"),
    pais: v("cf-meta-country"), colo: v("cf-meta-colo"),
  };
}

/** Do conjunto de cfL4 vistos, o da conexão com mais pacotes enviados (os números são acumulados). */
export function melhorCfL4(vistos: CfL4[]): CfL4 | null {
  let melhor: CfL4 | null = null;
  for (const c of vistos) if (c.sent != null && (melhor == null || c.sent > (melhor.sent ?? -1))) melhor = c;
  return melhor;
}

export function retransmissaoPct(c: CfL4 | null): number | null {
  if (!c || c.sent == null || c.retrans == null || c.sent < 20) return null;
  return percentual(c.retrans, c.sent);
}

function ligar(externo: AbortSignal | undefined, ctl: AbortController): () => void {
  if (!externo) return () => {};
  if (externo.aborted) ctl.abort();
  const f = () => ctl.abort();
  externo.addEventListener("abort", f, { once: true });
  return () => externo.removeEventListener("abort", f);
}

const unico = () => Math.random().toString(36).slice(2, 10);

export interface ResultadoPing {
  pingMs: number | null;
  jitterMs: number | null;
  /** RTT TCP medido pela própria Cloudflare (min_rtt do cfL4), só para conferência. */
  rttCfMs: number | null;
  meta: MetaCf;
  cfL4: CfL4[];
  amostras: number[];
}

/** 20 pedidos de 0 byte em sequência; o primeiro (que abre a conexão TLS) é descartado. */
export async function medirPing(sinal?: AbortSignal, quantidade = 20): Promise<ResultadoPing> {
  const tempos: number[] = [];
  const cfL4: CfL4[] = [];
  let meta: MetaCf = {};
  let rttCf: number | null = null;
  for (let i = 0; i < quantidade + 1; i++) {
    if (sinal?.aborted) break;
    const t0 = performance.now();
    const r = await fetch(`${BASE}/__down?bytes=0&r=${unico()}`, { cache: "no-store", signal: sinal });
    const t1 = performance.now();
    await r.arrayBuffer();
    const st = r.headers.get("server-timing");
    if (i === 0) {
      meta = lerMeta(r.headers);
      continue;
    }
    tempos.push(Math.max(0.5, t1 - t0 - tempoDoServidorMs(st)));
    const l4 = lerCfL4(st);
    if (l4) {
      cfL4.push(l4);
      if (l4.minRtt != null) rttCf = l4.minRtt / 1000;
    }
  }
  return { pingMs: mediana(tempos), jitterMs: jitter(tempos), rttCfMs: rttCf, meta, cfL4, amostras: tempos };
}

export interface ResultadoFase {
  mbps: number | null;
  bytes: number;
  retransPct: number | null;
}

export interface OpcoesFase {
  duracaoMs: number;
  fluxos: number;
  sinal?: AbortSignal;
  /** Velocidade instantânea e fração do tempo já passada (0 a 1), a cada ~100 ms. */
  aoAmostra?: (mbps: number, fracao: number) => void;
}

/** Download: `fluxos` conexões baixando blocos de 25 MB em laço até o tempo acabar. */
export async function medirDownload(o: OpcoesFase): Promise<ResultadoFase> {
  const ctl = new AbortController();
  const desligar = ligar(o.sinal, ctl);
  const vistos: CfL4[] = [];
  let total = 0;
  const amostras: Amostra[] = [{ t: 0, bytes: 0 }];
  const t0 = performance.now();

  const fluxo = async () => {
    while (!ctl.signal.aborted) {
      try {
        const r = await fetch(`${BASE}/__down?bytes=${TAMANHO_DOWNLOAD}&r=${unico()}`, { cache: "no-store", signal: ctl.signal });
        const l4 = lerCfL4(r.headers.get("server-timing"));
        if (l4) vistos.push(l4);
        const leitor = r.body!.getReader();
        for (;;) {
          const { done, value } = await leitor.read();
          if (done) break;
          total += value.byteLength;
        }
      } catch {
        if (ctl.signal.aborted) return;
        await new Promise((res) => setTimeout(res, 200));
      }
    }
  };

  const relogio = setInterval(() => {
    const t = performance.now() - t0;
    amostras.push({ t, bytes: total });
    o.aoAmostra?.(mbpsRecente(amostras), Math.min(1, t / o.duracaoMs));
  }, 100);
  const fim = setTimeout(() => ctl.abort(), o.duracaoMs);
  const tarefas = Array.from({ length: o.fluxos }, fluxo);
  await Promise.allSettled(tarefas);
  clearInterval(relogio);
  clearTimeout(fim);
  desligar();
  amostras.push({ t: Math.min(performance.now() - t0, o.duracaoMs), bytes: total });

  // Uma última sondagem na conexão já aquecida traz as estatísticas TCP acumuladas do teste.
  if (!o.sinal?.aborted) {
    try {
      const r = await fetch(`${BASE}/__down?bytes=0&r=${unico()}`, { cache: "no-store", signal: o.sinal });
      await r.arrayBuffer();
      const l4 = lerCfL4(r.headers.get("server-timing"));
      if (l4) vistos.push(l4);
    } catch { /* sem a sondagem final, vale o que já foi visto */ }
  }
  return {
    mbps: mbpsEstavel(amostras, aquecimentoMs(o.duracaoMs)),
    bytes: total,
    retransPct: retransmissaoPct(melhorCfL4(vistos)),
  };
}

/** Upload: `fluxos` conexões enviando blocos de 4 MB em laço (XMLHttpRequest, que informa o progresso do envio). */
export async function medirUpload(o: OpcoesFase): Promise<ResultadoFase> {
  const ctl = new AbortController();
  const desligar = ligar(o.sinal, ctl);
  const dados = new Uint8Array(TAMANHO_UPLOAD);
  // getRandomValues aceita no máximo 64 KiB por chamada.
  for (let i = 0; i < dados.length; i += 65536) crypto.getRandomValues(dados.subarray(i, Math.min(i + 65536, dados.length)));
  const bloco = new Blob([dados], { type: "application/octet-stream" });

  let concluidos = 0;
  const emVoo = new Array<number>(o.fluxos).fill(0);
  const soma = () => concluidos + emVoo.reduce((a, b) => a + b, 0);
  const amostras: Amostra[] = [{ t: 0, bytes: 0 }];
  const t0 = performance.now();

  const enviar = (i: number) => new Promise<void>((resolve) => {
    const x = new XMLHttpRequest();
    const abortar = () => x.abort();
    ctl.signal.addEventListener("abort", abortar, { once: true });
    const fechar = () => {
      ctl.signal.removeEventListener("abort", abortar);
      emVoo[i] = 0;
      resolve();
    };
    x.open("POST", `${BASE}/__up?r=${unico()}`);
    x.setRequestHeader("Content-Type", "application/octet-stream");
    x.upload.onprogress = (e) => { emVoo[i] = e.loaded; };
    x.onload = () => {
      if (x.status >= 200 && x.status < 300) concluidos += bloco.size;
      fechar();
    };
    x.onerror = fechar;
    x.onabort = fechar;
    x.ontimeout = fechar;
    x.send(bloco);
  });

  const fluxo = async (i: number) => {
    while (!ctl.signal.aborted) await enviar(i);
  };

  const relogio = setInterval(() => {
    const t = performance.now() - t0;
    amostras.push({ t, bytes: soma() });
    o.aoAmostra?.(mbpsRecente(amostras), Math.min(1, t / o.duracaoMs));
  }, 100);
  const fim = setTimeout(() => ctl.abort(), o.duracaoMs);
  await Promise.allSettled(Array.from({ length: o.fluxos }, (_, i) => fluxo(i)));
  clearInterval(relogio);
  clearTimeout(fim);
  desligar();
  const bytes = soma();
  amostras.push({ t: Math.min(performance.now() - t0, o.duracaoMs), bytes });
  return { mbps: mbpsEstavel(amostras, aquecimentoMs(o.duracaoMs)), bytes, retransPct: null };
}
