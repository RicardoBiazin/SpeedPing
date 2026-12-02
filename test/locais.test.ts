import { test } from "node:test";
import assert from "node:assert/strict";
import {
  codigoValido, idDoLocal, MAX_LOCAIS, PAISES, quantosMlab, rotulo, selecaoDoId, UFS, validarSelecao, type Selecao,
} from "../src/locais.ts";
import { escolherServidor, lerMedicao, retransmissaoNdt7, urlLocate } from "../src/medicao/mlab.ts";

const CF: Selecao = { tipo: "cloudflare" };
const SP: Selecao = { tipo: "mlab", codigo: "BR-SP" };
const SC: Selecao = { tipo: "mlab", codigo: "BR-SC" };
const US: Selecao = { tipo: "mlab", codigo: "US" };

test("a lista tem as 27 UFs e todos os códigos são válidos", () => {
  assert.equal(UFS.length, 27);
  assert.equal(new Set(UFS.map(([c]) => c)).size, 27);
  for (const [c] of [...UFS, ...PAISES]) assert.ok(codigoValido(c), c);
  assert.equal(codigoValido("BR-XX"), false);
});

test("seleção: de 1 a 3 locais, sem repetir", () => {
  assert.equal(MAX_LOCAIS, 3);
  assert.equal(validarSelecao([CF]), null);
  assert.equal(validarSelecao([CF, SP, SC]), null);
  assert.equal(validarSelecao([CF, SP, US]), null);
  assert.match(validarSelecao([])!, /pelo menos 1/);
  assert.match(validarSelecao([CF, SP, SC, US])!, /no máximo 3/);
});

test("seleção: Cloudflare só uma vez, M-Lab não repete região", () => {
  assert.match(validarSelecao([CF, CF])!, /Cloudflare só pode entrar uma vez/);
  assert.match(validarSelecao([SP, SC, SP])!, /Não repita/);
  assert.match(validarSelecao([{ tipo: "mlab", codigo: "BR-ZZ" }])!, /desconhecido/);
});

test("rótulos, ids e volta do id para a seleção", () => {
  assert.equal(rotulo(CF), "Cloudflare · ponto mais próximo");
  assert.equal(rotulo(SP), "M-Lab · São Paulo (SP)");
  assert.equal(rotulo(US), "M-Lab · Estados Unidos");
  assert.equal(idDoLocal(CF), "cloudflare");
  assert.equal(idDoLocal(SC), "mlab:BR-SC");
  for (const s of [CF, SP, US]) assert.deepEqual(selecaoDoId(idDoLocal(s)), s);
  assert.equal(selecaoDoId("mlab:BR-ZZ"), null);
  assert.equal(selecaoDoId("lixo"), null);
  assert.equal(selecaoDoId(""), null);
  assert.equal(quantosMlab([CF, SP, SC]), 2);
});

test("URL do serviço de localização da M-Lab", () => {
  const u = new URL(urlLocate(SP as Selecao & { tipo: "mlab" }, "0.1.0"));
  assert.equal(u.origin + u.pathname, "https://locate.measurementlab.net/v2/nearest/ndt/ndt7");
  assert.equal(u.searchParams.get("region"), "BR-SP");
  assert.equal(u.searchParams.get("country"), null);
  assert.equal(u.searchParams.get("client_name"), "speedping");
  assert.equal(u.searchParams.get("client_version"), "0.1.0");
  const p = new URL(urlLocate(US as Selecao & { tipo: "mlab" }, "0.1.0"));
  assert.equal(p.searchParams.get("country"), "US");
  assert.equal(p.searchParams.get("strict"), "true", "só servidores dentro do país");
  assert.equal(p.searchParams.get("region"), null);
});

const RESPOSTA = {
  results: [
    { machine: "sem-urls", location: { city: "X", country: "BR" }, urls: {} },
    {
      machine: "mlab2-gru03.mlab-oti.measurement-lab.org", hostname: "h", location: { city: "Sao Paulo", country: "BR" },
      urls: {
        "ws:///ndt/v7/download": "ws://h/ndt/v7/download?access_token=a",
        "wss:///ndt/v7/download": "wss://h/ndt/v7/download?access_token=a",
        "wss:///ndt/v7/upload": "wss://h/ndt/v7/upload?access_token=b",
      },
    },
  ],
};

test("escolher o servidor da resposta da M-Lab (pula os sem endereço wss)", () => {
  const s = escolherServidor(RESPOSTA);
  assert.equal(s.maquina, "mlab2-gru03.mlab-oti.measurement-lab.org");
  assert.equal(s.cidade, "Sao Paulo");
  assert.equal(s.pais, "BR");
  assert.equal(s.urlDownload, "wss://h/ndt/v7/download?access_token=a");
  assert.equal(s.urlUpload, "wss://h/ndt/v7/upload?access_token=b");
});

test("resposta da M-Lab sem servidor útil vira erro claro", () => {
  assert.throws(() => escolherServidor({ results: [] }), /não tem servidor/);
  assert.throws(() => escolherServidor({}), /não devolveu/);
  assert.throws(() => escolherServidor(null), /não devolveu/);
  assert.throws(() => escolherServidor({ results: [{ urls: { "wss:///ndt/v7/download": "http://x" } }] }), /não tem servidor/);
});

test("medição ndt7: converte microssegundos em milissegundos", () => {
  const m = lerMedicao(JSON.stringify({
    TCPInfo: { MinRTT: 1738, RTT: 7390, RTTVar: 198, ElapsedTime: 2_915_706, BytesReceived: 3099, BytesSent: 337_853_862, BytesRetrans: 4_589_424 },
  }))!;
  assert.equal(m.minRttMs, 1.738);
  assert.equal(m.rttVarMs, 0.198);
  assert.equal(m.elapsedMs, 2915.706);
  assert.equal(m.bytesReceived, 3099);
  assert.equal(retransmissaoNdt7(m), 1.36);
});

test("medição ndt7: lixo e mensagens sem TCPInfo são ignorados", () => {
  assert.equal(lerMedicao("não é json"), null);
  assert.equal(lerMedicao("{}"), null);
  assert.equal(lerMedicao('{"TCPInfo":null}'), null);
  assert.equal(retransmissaoNdt7(null), null);
  assert.equal(retransmissaoNdt7({ bytesSent: 500, bytesRetrans: 5 }), null, "poucos bytes: não conclui nada");
  const m = lerMedicao('{"TCPInfo":{"MinRTT":"x","RTT":null}}')!;
  assert.equal(m.minRttMs, undefined);
  assert.equal(m.rttMs, undefined);
});
