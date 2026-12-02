/** Gráfico de linhas simples em canvas para o histórico: uma série por local, eixo X é o tempo. */

import { cssVar } from "./dom.ts";
import type { Execucao } from "../tipos.ts";

export type Metrica = "downloadMbps" | "uploadMbps" | "pingMs";

export interface Serie {
  id: string;
  rotulo: string;
  cor: string;
  pontos: Array<{ t: number; v: number }>;
}

const CORES = ["#2f6fed", "#1a9e55", "#e0861a", "#a23ee0", "#d6336c", "#0f9db5"];

/** Uma série por local, só com os pontos que têm valor para a métrica. Ordenadas no tempo. */
export function montarSeries(lista: Execucao[], metrica: Metrica): Serie[] {
  const mapa = new Map<string, Serie>();
  for (const e of lista) {
    const t = Date.parse(e.quando);
    for (const l of e.locais) {
      const v = l[metrica];
      if (v == null) continue;
      let s = mapa.get(l.id);
      if (!s) {
        s = { id: l.id, rotulo: l.rotulo, cor: CORES[mapa.size % CORES.length], pontos: [] };
        mapa.set(l.id, s);
      }
      s.pontos.push({ t, v });
    }
  }
  for (const s of mapa.values()) s.pontos.sort((a, b) => a.t - b.t);
  return [...mapa.values()];
}

export function desenharGrafico(canvas: HTMLCanvasElement, series: Serie[], unidade: string): void {
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  const w = canvas.width;
  const h = canvas.height;
  ctx.clearRect(0, 0, w, h);
  const todos = series.flatMap((s) => s.pontos);
  ctx.font = "22px system-ui, sans-serif";
  ctx.textAlign = "center";
  if (todos.length === 0) {
    ctx.fillStyle = cssVar("--texto-2");
    ctx.fillText("Sem dados para este filtro.", w / 2, h / 2);
    return;
  }
  const mg = { e: 78, d: 20, c: 20, b: 44 };
  const tMin = Math.min(...todos.map((p) => p.t));
  let tMax = Math.max(...todos.map((p) => p.t));
  if (tMax === tMin) tMax = tMin + 1;
  const vMax = Math.max(...todos.map((p) => p.v)) * 1.1 || 1;
  const x = (t: number) => mg.e + ((t - tMin) / (tMax - tMin)) * (w - mg.e - mg.d);
  const y = (v: number) => h - mg.b - (v / vMax) * (h - mg.b - mg.c);

  ctx.strokeStyle = cssVar("--borda");
  ctx.fillStyle = cssVar("--texto-2");
  ctx.lineWidth = 1;
  ctx.textAlign = "right";
  for (let i = 0; i <= 4; i++) {
    const v = (vMax / 4) * i;
    ctx.beginPath();
    ctx.moveTo(mg.e, y(v));
    ctx.lineTo(w - mg.d, y(v));
    ctx.stroke();
    ctx.fillText(v >= 100 ? v.toFixed(0) : v.toFixed(1), mg.e - 8, y(v) + 7);
  }
  ctx.textAlign = "center";
  const data = (t: number) => new Date(t).toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit" });
  ctx.fillText(data(tMin), mg.e + 20, h - 14);
  if (tMax - tMin > 1) ctx.fillText(data(tMax), w - mg.d - 20, h - 14);
  ctx.save();
  ctx.translate(18, h / 2);
  ctx.rotate(-Math.PI / 2);
  ctx.fillText(unidade, 0, 0);
  ctx.restore();

  for (const s of series) {
    ctx.strokeStyle = s.cor;
    ctx.fillStyle = s.cor;
    ctx.lineWidth = 3;
    ctx.beginPath();
    s.pontos.forEach((p, i) => (i === 0 ? ctx.moveTo(x(p.t), y(p.v)) : ctx.lineTo(x(p.t), y(p.v))));
    ctx.stroke();
    for (const p of s.pontos) {
      ctx.beginPath();
      ctx.arc(x(p.t), y(p.v), 5, 0, Math.PI * 2);
      ctx.fill();
    }
  }
}
