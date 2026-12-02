/** Formatação para a tela (pt-BR) e a classificação dos resultados (ok / atenção / ruim). */

const nf = (casas: number) => new Intl.NumberFormat("pt-BR", { minimumFractionDigits: casas, maximumFractionDigits: casas });
const f0 = nf(0);
const f1 = nf(1);
const f2 = nf(2);

export function fmtMbps(x: number | null | undefined): string {
  if (x == null) return "—";
  return x >= 100 ? f0.format(x) : x >= 10 ? f1.format(x) : f2.format(x);
}

export function fmtMs(x: number | null | undefined): string {
  if (x == null) return "—";
  return x >= 100 ? f0.format(x) : f1.format(x);
}

export function fmtPct(x: number | null | undefined): string {
  return x == null ? "—" : `${f2.format(x)}%`;
}

export function fmtBytes(b: number): string {
  if (b >= 1e9) return `${f2.format(b / 1e9)} GB`;
  if (b >= 1e6) return `${f1.format(b / 1e6)} MB`;
  return `${f0.format(b / 1e3)} KB`;
}

export function fmtDataHora(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" });
}

export type Nivel = "ok" | "atencao" | "ruim";

/** Perda de pacotes: o ideal é 0%; até 2% já dá travadas; acima disso é ruim. */
export function nivelPerda(pct: number | null | undefined): Nivel | null {
  if (pct == null) return null;
  return pct <= 0 ? "ok" : pct <= 2 ? "atencao" : "ruim";
}

/** Jitter: acima de 30 ms já prejudica jogos e videochamadas. */
export function nivelJitter(ms: number | null | undefined): Nivel | null {
  if (ms == null) return null;
  return ms <= 30 ? "ok" : ms <= 60 ? "atencao" : "ruim";
}

export function nivelPing(ms: number | null | undefined): Nivel | null {
  if (ms == null) return null;
  return ms <= 50 ? "ok" : ms <= 100 ? "atencao" : "ruim";
}

/** Escala do ponteiro: o menor degrau que comporta o valor com folga. */
export function escalaDoPonteiro(mbps: number): number {
  const degraus = [10, 25, 50, 100, 250, 500, 1000, 2500, 5000, 10000];
  return degraus.find((g) => mbps * 1.15 <= g) ?? 10000;
}
