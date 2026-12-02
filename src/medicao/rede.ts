/*
 * Identificação da rede do visitante: IP público, provedor (ISP) e localização aproximada.
 *
 * Fontes: o /cdn-cgi/trace da Cloudflare (IP, país e ponto de presença) e o ipinfo.io (nome do
 * provedor, ASN e cidade). Se o ipinfo falhar, o teste segue: o provedor fica sem nome. Nada disso é
 * guardado em servidor nosso.
 */

import { BASE, lerTrace, nomeColo, type MetaCf } from "./cloudflare.ts";
import type { Rede } from "../tipos.ts";

/** "AS28573 Claro NXT Telecomunicacoes Ltda" -> { asn: "AS28573", nome: "Claro NXT Telecomunicacoes Ltda" } */
export function separarOrg(org: unknown): { asn: string | null; nome: string | null } {
  if (typeof org !== "string" || !org.trim()) return { asn: null, nome: null };
  const m = /^(AS\d+)\s*(.*)$/i.exec(org.trim());
  if (!m) return { asn: null, nome: org.trim() };
  return { asn: m[1].toUpperCase(), nome: m[2].trim() || null };
}

export function montarRede(cf: MetaCf | null, ipinfo: Record<string, unknown> | null): Rede {
  const org = separarOrg(ipinfo?.org);
  const texto = (x: unknown): string | null => (typeof x === "string" && x.trim() ? x.trim() : null);
  return {
    ip: texto(ipinfo?.ip) ?? cf?.ip ?? null,
    asn: org.asn ?? (cf?.asn ? `AS${cf.asn}` : null),
    provedor: org.nome,
    cidade: texto(ipinfo?.city) ?? cf?.cidade ?? null,
    regiao: texto(ipinfo?.region),
    pais: texto(ipinfo?.country) ?? cf?.pais ?? null,
  };
}

export interface RedeEPonto {
  rede: Rede;
  /** Ponto de presença da Cloudflare que atendeu, ex.: "São Paulo (GRU)". */
  pontoCloudflare: string;
  /** Código do ponto de presença (IATA), ex.: "GRU". */
  colo: string | null;
}

export async function identificarRede(sinal?: AbortSignal): Promise<RedeEPonto> {
  const [cf, info] = await Promise.allSettled([
    fetch(`${BASE}/cdn-cgi/trace`, { cache: "no-store", signal: sinal }).then(async (r) => (r.ok ? lerTrace(await r.text()) : null)),
    fetch("https://ipinfo.io/json", { cache: "no-store", signal: sinal }).then((r) => (r.ok ? r.json() : null)),
  ]);
  const meta = cf.status === "fulfilled" ? cf.value : null;
  const dados = info.status === "fulfilled" ? (info.value as Record<string, unknown> | null) : null;
  return { rede: montarRede(meta, dados), pontoCloudflare: nomeColo(meta?.colo), colo: meta?.colo ?? null };
}
