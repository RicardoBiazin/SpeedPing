/*
 * Contas puras das medições (sem rede, sem DOM): testáveis em Node.
 */

export interface Amostra {
  /** Milissegundos desde o início da fase. */
  t: number;
  /** Bytes acumulados desde o início da fase. */
  bytes: number;
}

export function media(xs: number[]): number | null {
  if (xs.length === 0) return null;
  return xs.reduce((a, b) => a + b, 0) / xs.length;
}

export function mediana(xs: number[]): number | null {
  if (xs.length === 0) return null;
  const o = [...xs].sort((a, b) => a - b);
  const m = o.length >> 1;
  return o.length % 2 ? o[m] : (o[m - 1] + o[m]) / 2;
}

/** Jitter = média da diferença absoluta entre amostras consecutivas (como no RFC 3550, sem suavização). */
export function jitter(xs: number[]): number | null {
  if (xs.length < 2) return null;
  let soma = 0;
  for (let i = 1; i < xs.length; i++) soma += Math.abs(xs[i] - xs[i - 1]);
  return soma / (xs.length - 1);
}

export function mbps(bytes: number, ms: number): number {
  if (!(ms > 0) || !(bytes >= 0)) return 0;
  return (bytes * 8) / (ms / 1000) / 1e6;
}

/** Tempo de aquecimento descartado: 25% da duração, entre 0,8 s e 2,5 s (o TCP ainda está abrindo a janela). */
export function aquecimentoMs(duracaoMs: number): number {
  return Math.min(2500, Math.max(800, duracaoMs * 0.25));
}

/**
 * Velocidade na parte estável do teste: bytes entre o fim do aquecimento e a última amostra.
 * Se sobrar menos de meio segundo depois do aquecimento, usa o teste inteiro.
 */
export function mbpsEstavel(amostras: Amostra[], aquecimento: number): number | null {
  if (amostras.length < 2) return null;
  const ord = [...amostras].sort((a, b) => a.t - b.t);
  const fim = ord[ord.length - 1];
  const inicio = ord.find((a) => a.t >= aquecimento) ?? ord[0];
  const base = fim.t - inicio.t >= 500 ? inicio : ord[0];
  if (fim.t <= base.t) return null;
  return mbps(fim.bytes - base.bytes, fim.t - base.t);
}

/** Velocidade instantânea (para o ponteiro): janela dos últimos `janelaMs` milissegundos. */
export function mbpsRecente(amostras: Amostra[], janelaMs = 600): number {
  if (amostras.length < 2) return 0;
  const fim = amostras[amostras.length - 1];
  let ini = amostras[0];
  for (let i = amostras.length - 2; i >= 0; i--) {
    ini = amostras[i];
    if (fim.t - ini.t >= janelaMs) break;
  }
  return mbps(fim.bytes - ini.bytes, fim.t - ini.t);
}

export function arredondar(x: number | null | undefined, casas = 1): number | null {
  if (x == null || !Number.isFinite(x)) return null;
  const f = 10 ** casas;
  return Math.round(x * f) / f;
}

/** Perda em % (0 a 100) com uma casa; `enviados` zero devolve null. */
export function percentual(parte: number, total: number): number | null {
  if (!(total > 0)) return null;
  return arredondar((parte / total) * 100, 2);
}
