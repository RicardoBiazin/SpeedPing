/*
 * Limite de uso da M-Lab e aceite da política de dados dela.
 *
 * A M-Lab pede que uma pessoa não passe de 40 testes por dia. O SpeedPing conta cada local M-Lab
 * rodado como 1 teste, por dia do calendário local, e recusa o que passar disso. A contagem fica
 * só neste navegador: é uma trava de cortesia, não de segurança.
 */

import type { Armazenamento } from "./armazenamento.ts";

export const LIMITE_DIA = 40;
const CHAVE_COTA = "speedping:mlab-cota:v1";
const CHAVE_ACEITE = "speedping:mlab-aceite:v1";

export function diaLocal(d: Date = new Date()): string {
  const z = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${z(d.getMonth() + 1)}-${z(d.getDate())}`;
}

export function usadosHoje(st: Armazenamento, d: Date = new Date()): number {
  try {
    const j = JSON.parse(st.getItem(CHAVE_COTA) ?? "null");
    if (j && j.dia === diaLocal(d) && Number.isInteger(j.n) && j.n >= 0) return j.n;
  } catch { /* corrompido: conta do zero */ }
  return 0;
}

export function restantesHoje(st: Armazenamento, d: Date = new Date()): number {
  return Math.max(0, LIMITE_DIA - usadosHoje(st, d));
}

export function podeTestar(st: Armazenamento, quantos: number, d: Date = new Date()): boolean {
  return quantos <= restantesHoje(st, d);
}

export function registrarUso(st: Armazenamento, quantos: number, d: Date = new Date()): void {
  st.setItem(CHAVE_COTA, JSON.stringify({ dia: diaLocal(d), n: usadosHoje(st, d) + quantos }));
}

export function aceitouPolitica(st: Armazenamento): boolean {
  return st.getItem(CHAVE_ACEITE) === "1";
}

export function aceitarPolitica(st: Armazenamento): void {
  st.setItem(CHAVE_ACEITE, "1");
}
