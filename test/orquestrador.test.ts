import { test } from "node:test";
import assert from "node:assert/strict";
import { executar, padrao, type Dependencias, type Evento, type Opcoes } from "../src/medicao/orquestrador.ts";
import type { Selecao } from "../src/locais.ts";

const CF: Selecao = { tipo: "cloudflare" };
const SP: Selecao = { tipo: "mlab", codigo: "BR-SP" };
const SC: Selecao = { tipo: "mlab", codigo: "BR-SC" };

function falsas(sobre: Partial<Dependencias> = {}): { d: Dependencias; log: string[] } {
  const log: string[] = [];
  const d: Dependencias = {
    rede: async () => ({ rede: { ip: "1.2.3.4", asn: "AS1", provedor: "Prov", cidade: "C", regiao: "R", pais: "BR" }, pontoCloudflare: "São Paulo (GRU)", colo: "GRU" }),
    servidoresIce: async () => [{ urls: ["turn:x:3478"], username: "u", credential: "c" }],
    perda: async () => ({ enviados: 200, recebidos: 199, perdaPct: 0.5, atrasadosPct: 0, rttMs: 20, jitterMs: 1 }),
    cfPing: async () => { log.push("cf-ping"); return { pingMs: 15, jitterMs: 2, rttCfMs: 14, meta: { colo: "GRU" }, cfL4: [], amostras: [] }; },
    cfDownload: async (o) => { log.push("cf-down"); o.aoAmostra?.(300, 0.5); return { mbps: 310.55, bytes: 100, retransPct: 0.3 }; },
    cfUpload: async () => { log.push("cf-up"); return { mbps: 90.04, bytes: 50, retransPct: null }; },
    mlLocalizar: async (s) => { log.push(`ml-loc:${s.codigo}`); return { maquina: `m-${s.codigo}`, cidade: "Sao Paulo", pais: "BR", urlDownload: "wss://d", urlUpload: "wss://u" }; },
    mlDownload: async () => { log.push("ml-down"); return { mbps: 200, bytes: 70, pingMs: 5, jitterMs: 0.4, retransPct: 1 }; },
    mlUpload: async () => { log.push("ml-up"); return { mbps: 80, bytes: 30, pingMs: null, jitterMs: null, retransPct: null }; },
    ...sobre,
  };
  return { d, log };
}

const OPC = (locais: Selecao[], extra: Partial<Opcoes> = {}): Opcoes => ({ locais, duracaoS: 5, fluxos: 4, medirPerda: true, versao: "0.1.0", ...extra });

test("1 local (Cloudflare): ping, download, upload, rede e perda", async () => {
  const { d, log } = falsas();
  const eventos: Evento[] = [];
  const e = await executar(OPC([CF]), (ev) => eventos.push(ev), new AbortController().signal, d);
  assert.deepEqual(log, ["cf-ping", "cf-down", "cf-up"]);
  assert.equal(e.locais.length, 1);
  const l = e.locais[0];
  assert.equal(l.id, "cloudflare");
  assert.equal(l.downloadMbps, 310.6, "arredonda em 1 casa");
  assert.equal(l.uploadMbps, 90);
  assert.equal(l.pingMs, 15);
  assert.equal(l.jitterMs, 2);
  assert.equal(l.retransmissaoPct, 0.3);
  assert.equal(l.bytes, 150);
  assert.equal(l.erro, null);
  assert.equal(l.servidor?.nome, "São Paulo (GRU)");
  assert.equal(l.servidor?.maquina, null, "o código GRU já vai no nome");
  assert.equal(e.rede?.provedor, "Prov");
  assert.equal(e.perda?.perdaPct, 0.5);
  assert.equal(e.perdaMotivo, null);
  assert.equal(e.versao, "0.1.0");
  assert.ok(eventos.some((x) => x.tipo === "velocidade" && x.fase === "download"));
  assert.ok(eventos.some((x) => x.tipo === "rede"));
  assert.ok(Date.parse(e.quando) > 0);
});

test("3 locais rodam em sequência, na ordem escolhida, nunca em paralelo", async () => {
  const { d, log } = falsas();
  const e = await executar(OPC([SP, CF, SC], { medirPerda: false }), () => {}, new AbortController().signal, d);
  assert.deepEqual(log, ["ml-loc:BR-SP", "ml-down", "ml-up", "cf-ping", "cf-down", "cf-up", "ml-loc:BR-SC", "ml-down", "ml-up"]);
  assert.deepEqual(e.locais.map((l) => l.id), ["mlab:BR-SP", "cloudflare", "mlab:BR-SC"]);
  assert.equal(e.locais[0].pingMs, 5, "ping da M-Lab vem do MinRTT");
  assert.equal(e.locais[0].servidor?.nome, "Sao Paulo, BR");
  assert.equal(e.locais[0].servidor?.maquina, "m-BR-SP");
  assert.equal(e.perda, null);
  assert.equal(e.perdaMotivo, "Desligada nas opções.");
});

test("falha num local não derruba os outros", async () => {
  const { d } = falsas({ mlLocalizar: async () => { throw new Error("M-Lab fora do ar"); } });
  const e = await executar(OPC([SP, CF]), () => {}, new AbortController().signal, d);
  assert.equal(e.locais[0].erro, "M-Lab fora do ar");
  assert.equal(e.locais[0].downloadMbps, null);
  assert.equal(e.locais[1].erro, null);
  assert.equal(e.locais[1].downloadMbps, 310.6);
});

test("falha só no upload guarda o download e registra o erro", async () => {
  const { d } = falsas({ cfUpload: async () => { throw new Error("upload recusado"); } });
  const e = await executar(OPC([CF], { medirPerda: false }), () => {}, new AbortController().signal, d);
  assert.equal(e.locais[0].downloadMbps, 310.6);
  assert.equal(e.locais[0].uploadMbps, null);
  assert.equal(e.locais[0].erro, "upload recusado");
});

test("perda: site sem TURN, falha da conexão e falha na rede não impedem o resto", async () => {
  let e = await executar(OPC([CF]), () => {}, new AbortController().signal, falsas({ servidoresIce: async () => null }).d);
  assert.equal(e.perda, null);
  assert.match(e.perdaMotivo!, /TURN/);
  assert.equal(e.locais[0].downloadMbps, 310.6);
  e = await executar(OPC([CF]), () => {}, new AbortController().signal, falsas({ perda: async () => { throw new Error("canal não abriu"); } }).d);
  assert.equal(e.perdaMotivo, "canal não abriu");
  assert.equal(e.locais[0].downloadMbps, 310.6);
  e = await executar(OPC([CF]), () => {}, new AbortController().signal, falsas({ rede: async () => { throw new Error("ipinfo caiu"); } }).d);
  assert.equal(e.rede, null);
  assert.equal(e.locais[0].downloadMbps, 310.6);
});

test("cancelar interrompe o teste", async () => {
  const ctl = new AbortController();
  const { d, log } = falsas({
    cfDownload: async () => { ctl.abort(); return { mbps: 1, bytes: 1, retransPct: null }; },
  });
  await assert.rejects(executar(OPC([CF, SP], { medirPerda: false }), () => {}, ctl.signal, d), (e: unknown) => e instanceof DOMException && e.name === "AbortError");
  assert.ok(!log.includes("cf-up"), "não segue para o upload");
  assert.ok(!log.some((x) => x.startsWith("ml-")), "nem para o próximo local");
});

test("as dependências padrão existem (a fiação real não ficou pela metade)", () => {
  for (const [k, v] of Object.entries(padrao)) assert.equal(typeof v, "function", k);
});
