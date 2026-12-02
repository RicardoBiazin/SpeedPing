/** Ponteiro (velocímetro) desenhado em canvas, sem biblioteca. */

import { cssVar, h } from "./dom.ts";
import { escalaDoPonteiro, fmtMbps } from "../formato.ts";

export interface Velocimetro {
  el: HTMLElement;
  definir(mbps: number, rotulo: string): void;
  zerar(rotulo: string): void;
}

export function criarVelocimetro(): Velocimetro {
  const canvas = h("canvas", { width: 560, height: 340, role: "img", "aria-label": "Velocímetro" });
  const valor = h("div", { class: "vel-valor", "aria-live": "off" }, "0");
  const unidade = h("div", { class: "vel-unidade" }, "Mbps");
  const fase = h("div", { class: "vel-fase" }, "");
  const el = h("div", { class: "velocimetro" }, canvas, h("div", { class: "vel-texto" }, valor, unidade, fase));

  let escala = 10;
  let exibido = 0;
  let alvo = 0;
  let animando = false;

  function desenhar() {
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    const w = canvas.width;
    const hgt = canvas.height;
    ctx.clearRect(0, 0, w, hgt);
    const cx = w / 2;
    const cy = hgt - 40;
    const r = Math.min(cx - 30, cy - 20);
    const ini = Math.PI * 0.85;
    const fim = Math.PI * 2.15;
    const frac = Math.min(1, exibido / escala);
    ctx.lineCap = "round";
    ctx.lineWidth = 26;
    ctx.strokeStyle = cssVar("--trilho");
    ctx.beginPath();
    ctx.arc(cx, cy, r, ini, fim);
    ctx.stroke();
    if (frac > 0.002) {
      ctx.strokeStyle = cssVar("--realce");
      ctx.beginPath();
      ctx.arc(cx, cy, r, ini, ini + (fim - ini) * frac);
      ctx.stroke();
    }
    ctx.fillStyle = cssVar("--texto-2");
    ctx.font = "20px system-ui, sans-serif";
    ctx.textAlign = "center";
    for (const t of [0, 0.25, 0.5, 0.75, 1]) {
      const ang = ini + (fim - ini) * t;
      const rx = cx + Math.cos(ang) * (r + 34);
      const ry = cy + Math.sin(ang) * (r + 34) + 6;
      ctx.fillText(String(Math.round(escala * t)), rx, ry);
    }
  }

  function passo() {
    const antes = exibido;
    exibido += (alvo - exibido) * 0.25;
    if (Math.abs(alvo - exibido) < escala * 0.001) exibido = alvo;
    valor.textContent = fmtMbps(exibido);
    desenhar();
    if (exibido !== alvo || antes !== exibido) requestAnimationFrame(passo);
    else animando = false;
  }

  function animar() {
    if (animando) return;
    animando = true;
    requestAnimationFrame(passo);
  }

  desenhar();
  return {
    el,
    definir(mbps, rotulo) {
      escala = Math.max(escala, escalaDoPonteiro(mbps));
      alvo = mbps;
      fase.textContent = rotulo;
      animar();
    },
    zerar(rotulo) {
      escala = 10;
      alvo = 0;
      exibido = 0;
      valor.textContent = "0";
      fase.textContent = rotulo;
      desenhar();
    },
  };
}
