import { test } from "node:test";
import assert from "node:assert/strict";
import {
  lerCfL4, lerMeta, lerTrace, melhorCfL4, nomeColo, retransmissaoPct, tempoDoServidorMs,
} from "../src/medicao/cloudflare.ts";
import { montarRede, separarOrg } from "../src/medicao/rede.ts";

// Valor real devolvido por speed.cloudflare.com/__down (02/12/2026).
const SERVER_TIMING = 'cfSpeedEdge;dur=5, cfSpeedWorker;dur=14, cfL4;desc="?proto=TCP&rtt=15992&min_rtt=15987&rtt_var=6006&sent=5&recv=6&lost=0&retrans=0&sent_bytes=2857&recv_bytes=702&delivery_rate=254506&cwnd=53&unsent_bytes=0&cid=a36d0d140418f39b&ts=210&x=0"';

test("Server-Timing: soma o tempo de processamento da Cloudflare", () => {
  assert.equal(tempoDoServidorMs(SERVER_TIMING), 19);
  assert.equal(tempoDoServidorMs("cfSpeedWorker;dur=2.5"), 2.5);
  assert.equal(tempoDoServidorMs(null), 0);
  assert.equal(tempoDoServidorMs("outro;dur=9"), 0);
});

test("cfL4: estatísticas TCP da conexão", () => {
  const l4 = lerCfL4(SERVER_TIMING)!;
  assert.equal(l4.rtt, 15992);
  assert.equal(l4.minRtt, 15987);
  assert.equal(l4.sent, 5);
  assert.equal(l4.lost, 0);
  assert.equal(l4.retrans, 0);
  assert.equal(lerCfL4("cfSpeedEdge;dur=5"), null);
  assert.equal(lerCfL4(null), null);
  assert.equal(lerCfL4('cfL4;desc="?proto=TCP&sent=abc"')?.sent, undefined);
});

test("retransmissão: precisa de pacotes suficientes para valer", () => {
  assert.equal(retransmissaoPct({ sent: 10, retrans: 5 }), null, "amostra pequena");
  assert.equal(retransmissaoPct({ sent: 1000, retrans: 15 }), 1.5);
  assert.equal(retransmissaoPct({ sent: 1000, retrans: 0 }), 0);
  assert.equal(retransmissaoPct({ sent: 1000 }), null);
  assert.equal(retransmissaoPct(null), null);
});

test("de vários cfL4, vale o da conexão com mais pacotes (os números são acumulados)", () => {
  assert.deepEqual(melhorCfL4([{ sent: 5 }, { sent: 900, retrans: 9 }, { sent: 300 }]), { sent: 900, retrans: 9 });
  assert.equal(melhorCfL4([]), null);
  assert.equal(melhorCfL4([{ rtt: 1 }]), null);
});

test("cabeçalhos cf-meta-*", () => {
  const h = new Headers({ "cf-meta-ip": "200.1.2.3", "cf-meta-asn": "28573", "cf-meta-city": "Florianopolis", "cf-meta-country": "BR", "cf-meta-colo": "GRU" });
  assert.deepEqual(lerMeta(h), { ip: "200.1.2.3", asn: "28573", cidade: "Florianopolis", pais: "BR", colo: "GRU" });
  assert.deepEqual(lerMeta(new Headers()), { ip: undefined, asn: undefined, cidade: undefined, pais: undefined, colo: undefined });
});

// Resposta real de speed.cloudflare.com/cdn-cgi/trace (02/12/2026), é daqui que saem o colo, o país e o IP.
const TRACE = ["fl=1002f63", "h=speed.cloudflare.com", "ip=2804:14d:ba7f:80a3:55b2:f47c:9ae:c413", "ts=1796214359.000",
  "visit_scheme=https", "colo=GRU", "http=http/1.1", "loc=BR", "tls=TLSv1.3", ""].join("\n");
const ESPERADO = { ip: "2804:14d:ba7f:80a3:55b2:f47c:9ae:c413", pais: "BR", colo: "GRU" };
const VAZIO = { ip: undefined, pais: undefined, colo: undefined };

test("trace da Cloudflare: IP, país e ponto de presença", () => {
  assert.deepEqual(lerTrace(TRACE), ESPERADO);
  assert.deepEqual(lerTrace(TRACE.split("\n").join("\r\n")), ESPERADO);
  assert.deepEqual(lerTrace(""), VAZIO);
  assert.deepEqual(lerTrace(["lixo sem igual", "=x", "colo="].join("\n")), VAZIO);
});

test("nome do ponto de presença", () => {
  assert.equal(nomeColo("gru"), "São Paulo (GRU)");
  assert.equal(nomeColo("XYZ"), "XYZ");
  assert.equal(nomeColo(undefined), "Cloudflare");
});

test("identificação da rede: ASN e provedor saem do campo org do ipinfo", () => {
  assert.deepEqual(separarOrg("AS28573 Claro NXT Telecomunicacoes Ltda"), { asn: "AS28573", nome: "Claro NXT Telecomunicacoes Ltda" });
  assert.deepEqual(separarOrg("Provedor sem ASN"), { asn: null, nome: "Provedor sem ASN" });
  assert.deepEqual(separarOrg("AS123"), { asn: "AS123", nome: null });
  assert.deepEqual(separarOrg(undefined), { asn: null, nome: null });
});

test("montarRede: ipinfo manda, Cloudflare completa o que faltar", () => {
  const r = montarRede({ ip: "9.9.9.9", asn: "28573", cidade: "Cf City", pais: "BR", colo: "GRU" },
    { ip: "200.1.2.3", city: "Florianópolis", region: "Santa Catarina", country: "BR", org: "AS28573 Claro NXT" });
  assert.deepEqual(r, { ip: "200.1.2.3", asn: "AS28573", provedor: "Claro NXT", cidade: "Florianópolis", regiao: "Santa Catarina", pais: "BR" });
  const so = montarRede({ ip: "9.9.9.9", asn: "28573", cidade: "Cf City", pais: "BR" }, null);
  assert.deepEqual(so, { ip: "9.9.9.9", asn: "AS28573", provedor: null, cidade: "Cf City", regiao: null, pais: "BR" });
  assert.deepEqual(montarRede(null, null), { ip: null, asn: null, provedor: null, cidade: null, regiao: null, pais: null });
});
