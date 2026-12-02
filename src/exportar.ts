/*
 * Exportação do histórico: CSV (abre direto no Excel em português: separador ";", vírgula decimal,
 * BOM UTF-8) com uma linha por local de cada execução, e JSON com tudo.
 */

import type { Execucao } from "./tipos.ts";

const COLUNAS = [
  "data_hora", "ip", "provedor", "asn", "cidade", "local", "servidor", "download_mbps", "upload_mbps",
  "ping_ms", "jitter_ms", "perda_pct", "atrasados_pct", "retransmissao_tcp_pct", "dados_usados_mb",
  "duracao_s", "versao", "erro",
] as const;

/**
 * Texto livre vem de fora (nome do provedor, do servidor): se começar com = + - @ o Excel o trata
 * como fórmula. Um apóstrofo na frente neutraliza.
 */
function textoSeguro(s: string): string {
  return /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
}

function celula(v: string | number | null | undefined, texto = false): string {
  if (v == null) return "";
  let s = typeof v === "number" ? String(v).replace(".", ",") : v;
  if (texto) s = textoSeguro(s);
  return /[;"\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function paraCsv(lista: Execucao[]): string {
  const linhas: string[] = [COLUNAS.join(";")];
  for (const e of lista) {
    for (const l of e.locais) {
      linhas.push([
        celula(e.quando), celula(e.rede?.ip, true), celula(e.rede?.provedor, true), celula(e.rede?.asn, true),
        celula(e.rede?.cidade, true), celula(l.rotulo, true), celula(l.servidor?.nome, true),
        celula(l.downloadMbps), celula(l.uploadMbps), celula(l.pingMs), celula(l.jitterMs),
        celula(e.perda?.perdaPct), celula(e.perda?.atrasadosPct), celula(l.retransmissaoPct),
        celula(Math.round((l.bytes / 1e6) * 10) / 10), celula(e.duracaoS), celula(e.versao), celula(l.erro, true),
      ].join(";"));
    }
  }
  return "﻿" + linhas.join("\r\n") + "\r\n";
}

export function paraJson(lista: Execucao[]): string {
  return JSON.stringify({ aplicativo: "SpeedPing", exportadoEm: new Date().toISOString(), execucoes: lista }, null, 2);
}

export function nomeDoArquivo(extensao: "csv" | "json", agora: Date = new Date()): string {
  const z = (n: number) => String(n).padStart(2, "0");
  return `speedping-${agora.getFullYear()}${z(agora.getMonth() + 1)}${z(agora.getDate())}-${z(agora.getHours())}${z(agora.getMinutes())}.${extensao}`;
}
