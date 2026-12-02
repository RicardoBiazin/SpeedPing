/*
 * Roda um teste completo, na ordem:
 *   1. identifica a rede (IP, provedor);
 *   2. perda de pacotes pelo TURN (se ligada e se o site tiver TURN);
 *   3. para cada local escolhido, EM SEQUÊNCIA (nunca em paralelo, senão um teste atrapalha o outro):
 *      ping + jitter, download, upload.
 * Uma falha num local não derruba os outros: o erro vai no resultado daquele local.
 */

import { arredondar } from "./estatistica.ts";
import * as cf from "./cloudflare.ts";
import * as ml from "./mlab.ts";
import { buscarServidoresIce, medirPerda } from "./perda.ts";
import { identificarRede } from "./rede.ts";
import { idDoLocal, rotulo, type Selecao } from "../locais.ts";
import type { Execucao, Rede, ResultadoLocal, ResultadoPerda } from "../tipos.ts";

export type Fase = "rede" | "perda" | "ping" | "download" | "upload" | "fim";

export type Evento =
  | { tipo: "etapa"; fase: Fase; localIdx: number | null; texto: string }
  | { tipo: "velocidade"; localIdx: number; fase: "download" | "upload"; mbps: number; fracao: number }
  | { tipo: "perda"; fracao: number }
  | { tipo: "rede"; rede: Rede }
  | { tipo: "local"; localIdx: number; resultado: ResultadoLocal };

export interface Opcoes {
  locais: Selecao[];
  duracaoS: number;
  fluxos: number;
  medirPerda: boolean;
  versao: string;
}

/** As operações que tocam a rede, trocáveis nos testes. */
export interface Dependencias {
  rede(sinal: AbortSignal): Promise<{ rede: Rede; pontoCloudflare: string; colo: string | null }>;
  servidoresIce(sinal: AbortSignal): Promise<RTCIceServer[] | null>;
  perda(iceServers: RTCIceServer[], sinal: AbortSignal, aoProgresso: (f: number) => void): Promise<ResultadoPerda>;
  cfPing: typeof cf.medirPing;
  cfDownload: typeof cf.medirDownload;
  cfUpload: typeof cf.medirUpload;
  mlLocalizar: typeof ml.localizar;
  mlDownload: typeof ml.medirDownloadNdt7;
  mlUpload: typeof ml.medirUploadNdt7;
}

export const padrao: Dependencias = {
  rede: (s) => identificarRede(s),
  servidoresIce: (s) => buscarServidoresIce(s),
  perda: (iceServers, sinal, aoProgresso) => medirPerda({ iceServers, sinal, aoProgresso }),
  cfPing: cf.medirPing,
  cfDownload: cf.medirDownload,
  cfUpload: cf.medirUpload,
  mlLocalizar: ml.localizar,
  mlDownload: ml.medirDownloadNdt7,
  mlUpload: ml.medirUploadNdt7,
};

function mensagem(e: unknown): string {
  return e instanceof Error && e.message ? e.message : String(e);
}

async function tentar<T>(fn: () => Promise<T>): Promise<{ ok: true; valor: T } | { ok: false; erro: string }> {
  try {
    return { ok: true, valor: await fn() };
  } catch (e) {
    return { ok: false, erro: mensagem(e) };
  }
}

const dorme = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

function cancelado(sinal: AbortSignal) {
  if (sinal.aborted) throw new DOMException("Teste cancelado.", "AbortError");
}

export async function executar(
  o: Opcoes, aoEvento: (e: Evento) => void, sinal: AbortSignal, d: Dependencias = padrao,
): Promise<Execucao> {
  const inicio = Date.now();
  const duracaoMs = o.duracaoS * 1000;
  let rede: Rede | null = null;
  let pontoCf = "Cloudflare";
  let perda: ResultadoPerda | null = null;
  let perdaMotivo: string | null = null;

  aoEvento({ tipo: "etapa", fase: "rede", localIdx: null, texto: "Identificando sua rede…" });
  const r = await tentar(() => d.rede(sinal));
  cancelado(sinal);
  if (r.ok) {
    rede = r.valor.rede;
    pontoCf = r.valor.pontoCloudflare;
    aoEvento({ tipo: "rede", rede });
  }

  if (o.medirPerda) {
    aoEvento({ tipo: "etapa", fase: "perda", localIdx: null, texto: "Medindo a perda de pacotes (UDP)…" });
    const ice = await tentar(() => d.servidoresIce(sinal));
    cancelado(sinal);
    if (!ice.ok) perdaMotivo = ice.erro;
    else if (ice.valor === null) perdaMotivo = "Este site ainda não tem o servidor TURN configurado.";
    else {
      const p = await tentar(() => d.perda(ice.valor!, sinal, (fracao) => aoEvento({ tipo: "perda", fracao })));
      cancelado(sinal);
      if (p.ok) perda = p.valor;
      else perdaMotivo = p.erro;
    }
  } else perdaMotivo = "Desligada nas opções.";

  const locais: ResultadoLocal[] = [];
  for (let i = 0; i < o.locais.length; i++) {
    cancelado(sinal);
    if (i > 0) await dorme(600);
    const sel = o.locais[i];
    const res: ResultadoLocal = {
      id: idDoLocal(sel), rotulo: rotulo(sel), servidor: null, downloadMbps: null, uploadMbps: null,
      pingMs: null, jitterMs: null, retransmissaoPct: null, bytes: 0, erro: null,
    };
    const erros: string[] = [];
    const publicar = () => aoEvento({ tipo: "local", localIdx: i, resultado: { ...res } });
    const aoAmostra = (fase: "download" | "upload") => (mbps: number, fracao: number) =>
      aoEvento({ tipo: "velocidade", localIdx: i, fase, mbps, fracao });

    if (sel.tipo === "cloudflare") {
      aoEvento({ tipo: "etapa", fase: "ping", localIdx: i, texto: `${res.rotulo}: medindo o ping…` });
      const ping = await tentar(() => d.cfPing(sinal));
      cancelado(sinal);
      if (ping.ok) {
        res.pingMs = arredondar(ping.valor.pingMs);
        res.jitterMs = arredondar(ping.valor.jitterMs);
        res.servidor = { nome: pontoCf, maquina: null };
      } else erros.push(ping.erro);
      publicar();

      aoEvento({ tipo: "etapa", fase: "download", localIdx: i, texto: `${res.rotulo}: baixando…` });
      const dl = await tentar(() => d.cfDownload({ duracaoMs, fluxos: o.fluxos, sinal, aoAmostra: aoAmostra("download") }));
      cancelado(sinal);
      if (dl.ok) {
        res.downloadMbps = arredondar(dl.valor.mbps);
        res.retransmissaoPct = dl.valor.retransPct;
        res.bytes += dl.valor.bytes;
      } else erros.push(dl.erro);
      publicar();

      aoEvento({ tipo: "etapa", fase: "upload", localIdx: i, texto: `${res.rotulo}: enviando…` });
      const ul = await tentar(() => d.cfUpload({ duracaoMs, fluxos: o.fluxos, sinal, aoAmostra: aoAmostra("upload") }));
      cancelado(sinal);
      if (ul.ok) {
        res.uploadMbps = arredondar(ul.valor.mbps);
        res.bytes += ul.valor.bytes;
      } else erros.push(ul.erro);
    } else {
      aoEvento({ tipo: "etapa", fase: "ping", localIdx: i, texto: `${res.rotulo}: procurando o servidor…` });
      const srv = await tentar(() => d.mlLocalizar(sel, o.versao, sinal));
      cancelado(sinal);
      if (!srv.ok) erros.push(srv.erro);
      else {
        const s = srv.valor;
        res.servidor = { nome: [s.cidade, s.pais].filter(Boolean).join(", ") || "servidor M-Lab", maquina: s.maquina || null };
        publicar();
        aoEvento({ tipo: "etapa", fase: "download", localIdx: i, texto: `${res.rotulo}: baixando…` });
        const dl = await tentar(() => d.mlDownload(s.urlDownload, { duracaoMs, sinal, aoAmostra: aoAmostra("download") }));
        cancelado(sinal);
        if (dl.ok) {
          res.downloadMbps = arredondar(dl.valor.mbps);
          res.pingMs = arredondar(dl.valor.pingMs);
          res.jitterMs = arredondar(dl.valor.jitterMs);
          res.retransmissaoPct = dl.valor.retransPct;
          res.bytes += dl.valor.bytes;
        } else erros.push(dl.erro);
        publicar();

        aoEvento({ tipo: "etapa", fase: "upload", localIdx: i, texto: `${res.rotulo}: enviando…` });
        const ul = await tentar(() => d.mlUpload(s.urlUpload, { duracaoMs, sinal, aoAmostra: aoAmostra("upload") }));
        cancelado(sinal);
        if (ul.ok) {
          res.uploadMbps = arredondar(ul.valor.mbps);
          res.bytes += ul.valor.bytes;
        } else erros.push(ul.erro);
      }
    }
    res.erro = erros.length ? erros.join(" · ") : null;
    locais.push(res);
    publicar();
  }

  aoEvento({ tipo: "etapa", fase: "fim", localIdx: null, texto: "Pronto." });
  return {
    id: `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
    quando: new Date(inicio).toISOString(),
    versao: o.versao,
    duracaoS: Math.round((Date.now() - inicio) / 1000),
    rede, perda, perdaMotivo, locais,
  };
}
