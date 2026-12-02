import { test } from "node:test";
import assert from "node:assert/strict";
import { nomeDoArquivo, paraCsv, paraJson } from "../src/exportar.ts";
import type { Execucao, ResultadoLocal } from "../src/tipos.ts";

function local(p: Partial<ResultadoLocal> = {}): ResultadoLocal {
  return {
    id: "cloudflare", rotulo: "Cloudflare · ponto mais próximo", servidor: { nome: "São Paulo (GRU)", maquina: "GRU" },
    downloadMbps: 312.5, uploadMbps: 95.2, pingMs: 14.3, jitterMs: 2.1, retransmissaoPct: 0.12, bytes: 250_000_000, erro: null, ...p,
  };
}

function exec(p: Partial<Execucao> = {}): Execucao {
  return {
    id: "a1", quando: "2026-12-02T15:04:00.000Z", versao: "0.1.0", duracaoS: 41,
    rede: { ip: "200.1.2.3", asn: "AS28573", provedor: "Claro NXT", cidade: "Florianópolis", regiao: "SC", pais: "BR" },
    perda: { enviados: 200, recebidos: 199, perdaPct: 0.5, atrasadosPct: 0, rttMs: 18, jitterMs: 1.5 },
    perdaMotivo: null, locais: [local()], ...p,
  };
}

test("CSV: BOM, separador ; e vírgula decimal, uma linha por local", () => {
  const csv = paraCsv([exec({ locais: [local(), local({ id: "mlab:BR-SP", rotulo: "M-Lab · São Paulo (SP)", downloadMbps: 100 })] })]);
  assert.ok(csv.startsWith("﻿"));
  // (trim() comeria o BOM: o JS o trata como espaço em branco)
  const linhas = csv.replace(/\r\n$/, "").split("\r\n");
  assert.equal(linhas.length, 3, "cabeçalho + 2 locais");
  assert.match(linhas[0], /^﻿data_hora;ip;provedor;asn;cidade;local;servidor;download_mbps;/);
  const c = linhas[1].split(";");
  assert.equal(c.length, linhas[0].split(";").length);
  assert.equal(c[7], "312,5");
  assert.equal(c[11], "0,5", "perda da execução repetida em cada linha");
  assert.equal(c[14], "250", "MB usados");
  assert.ok(csv.endsWith("\r\n"));
});

test("CSV: aspas, ponto e vírgula e quebra de linha dentro do campo", () => {
  const csv = paraCsv([exec({ rede: { ip: "1.1.1.1", asn: null, provedor: 'Prov "X"; Ltda\nfilial', cidade: null, regiao: null, pais: null } })]);
  assert.ok(csv.includes('"Prov ""X""; Ltda\nfilial"'));
});

test("CSV: texto que começa com = + - @ vira texto, não fórmula do Excel", () => {
  const csv = paraCsv([exec({ rede: { ip: "1.1.1.1", asn: null, provedor: '=HYPERLINK("http://x")', cidade: "+55", regiao: null, pais: null } })]);
  assert.ok(csv.includes(`"'=HYPERLINK(""http://x"")"`), csv);
  assert.ok(csv.includes(";'+55;"));
  const erro = paraCsv([exec({ locais: [local({ erro: "-cmd|calc" })] })]);
  assert.ok(erro.includes(";'-cmd|calc"));
});

test("CSV: campos vazios e execução sem rede nem perda", () => {
  const csv = paraCsv([exec({ rede: null, perda: null, locais: [local({ downloadMbps: null, servidor: null })] })]);
  const c = csv.trim().split("\r\n")[1].split(";");
  assert.equal(c[1], "");
  assert.equal(c[6], "");
  assert.equal(c[7], "");
  assert.equal(c[11], "");
  assert.equal(paraCsv([]).trim().split("\r\n").length, 1, "só o cabeçalho");
});

test("JSON: volta inteiro", () => {
  const e = exec();
  const j = JSON.parse(paraJson([e]));
  assert.equal(j.aplicativo, "SpeedPing");
  assert.deepEqual(j.execucoes, [e]);
});

test("nome do arquivo", () => {
  assert.equal(nomeDoArquivo("csv", new Date(2026, 11, 2, 9, 5)), "speedping-20261202-0905.csv");
  assert.equal(nomeDoArquivo("json", new Date(2026, 0, 15, 23, 59)), "speedping-20260115-2359.json");
});
