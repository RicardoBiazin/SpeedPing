/*
 * Histórico das execuções, guardado só no navegador (localStorage). Nada disso vai para servidor.
 * Guarda as 500 mais recentes; ao passar disso, as mais antigas saem.
 */

import type { Armazenamento } from "./armazenamento.ts";
import type { Execucao } from "./tipos.ts";

export const CHAVE_HISTORICO = "speedping:historico:v1";
export const MAX_EXECUCOES = 500;

function pareceExecucao(x: unknown): x is Execucao {
  const e = x as Partial<Execucao> | null;
  return !!e && typeof e === "object" && typeof e.id === "string" && typeof e.quando === "string"
    && !Number.isNaN(Date.parse(e.quando)) && Array.isArray(e.locais);
}

/** Mais recente primeiro. Itens malformados são ignorados em vez de quebrar a tela. */
export function ler(st: Armazenamento): Execucao[] {
  try {
    const bruto = JSON.parse(st.getItem(CHAVE_HISTORICO) ?? "[]");
    if (!Array.isArray(bruto)) return [];
    return bruto.filter(pareceExecucao);
  } catch {
    return [];
  }
}

function salvar(st: Armazenamento, lista: Execucao[]): void {
  st.setItem(CHAVE_HISTORICO, JSON.stringify(lista.slice(0, MAX_EXECUCOES)));
}

export function adicionar(st: Armazenamento, e: Execucao): Execucao[] {
  const lista = [e, ...ler(st).filter((x) => x.id !== e.id)].slice(0, MAX_EXECUCOES);
  salvar(st, lista);
  return lista;
}

export function remover(st: Armazenamento, id: string): Execucao[] {
  const lista = ler(st).filter((x) => x.id !== id);
  salvar(st, lista);
  return lista;
}

export function limpar(st: Armazenamento): void {
  st.removeItem(CHAVE_HISTORICO);
}

export interface Filtro {
  /** Só execuções dos últimos N dias (0 ou ausente = todas). */
  dias?: number;
  /** Só execuções que incluem esse local ("cloudflare", "mlab:BR-SP"). */
  localId?: string;
  agora?: number;
}

export function filtrar(lista: Execucao[], f: Filtro): Execucao[] {
  const agora = f.agora ?? Date.now();
  const corte = f.dias && f.dias > 0 ? agora - f.dias * 86_400_000 : -Infinity;
  return lista.filter((e) => Date.parse(e.quando) >= corte && (!f.localId || e.locais.some((l) => l.id === f.localId)));
}

/** Ids de local que aparecem no histórico, para montar o filtro. */
export function locaisPresentes(lista: Execucao[]): Array<{ id: string; rotulo: string }> {
  const m = new Map<string, string>();
  for (const e of lista) for (const l of e.locais) if (!m.has(l.id)) m.set(l.id, l.rotulo);
  return [...m].map(([id, rotulo]) => ({ id, rotulo }));
}
