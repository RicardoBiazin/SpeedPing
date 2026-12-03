import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const raiz = (p: string) => new URL(`../${p}`, import.meta.url);
const ler = (p: string) => readFileSync(raiz(p), "utf8");
const pacote = JSON.parse(ler("package.json"));
const PUBLICAS = ["public/sobre/index.html", "public/privacidade/index.html"];
const TODAS = [...PUBLICAS, "index.html"];
const TOKEN = /data-cf-beacon='\{"token": "([0-9a-f]{32})"\}'/g;

function meta(html: string, chave: string): string | null {
  const m = html.match(new RegExp(`<meta (?:property|name)="${chave}" content="([^"]*)"`));
  return m ? m[1] : null;
}

test("og.png existe, é PNG 1200x630 e pesa menos de 300 KB", () => {
  const b = readFileSync(raiz("public/og.png"));
  assert.equal(b.subarray(1, 4).toString(), "PNG");
  assert.equal(b.readUInt32BE(16), 1200);
  assert.equal(b.readUInt32BE(20), 630);
  assert.ok(b.length < 300 * 1024, `og.png com ${b.length} bytes`);
});

test("páginas públicas: og:image, twitter:card e metadados completos", () => {
  for (const p of PUBLICAS) {
    const h = ler(p);
    assert.equal(meta(h, "og:image"), "https://speedping.biazin.com.br/og.png", p);
    assert.equal(meta(h, "og:image:width"), "1200", p);
    assert.equal(meta(h, "og:image:height"), "630", p);
    assert.ok(meta(h, "og:image:alt"), p);
    assert.equal(meta(h, "twitter:card"), "summary_large_image", p);
    assert.equal(meta(h, "twitter:image"), "https://speedping.biazin.com.br/og.png", p);
    for (const k of ["og:title", "og:description", "og:url", "og:type"]) assert.ok(meta(h, k), `${p} sem ${k}`);
    const canon = h.match(/<link rel="canonical" href="([^"]+)"/)![1];
    assert.equal(meta(h, "og:url"), canon, `${p}: og:url diferente do canonical`);
  }
});

test("JSON-LD da /sobre/ é válido e tem os campos esperados", () => {
  const h = ler("public/sobre/index.html");
  const blocos = [...h.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)];
  assert.equal(blocos.length, 1);
  const ld = JSON.parse(blocos[0][1]);
  const app = ld["@graph"].find((x: { "@type": string }) => x["@type"] === "WebApplication");
  assert.equal(app.name, "SpeedPing");
  assert.equal(app.applicationCategory, "UtilitiesApplication");
  assert.equal(app.softwareVersion, pacote.version);
  assert.equal(app.offers.price, "0");
  assert.equal(app.offers.priceCurrency, "BRL");
  assert.equal(app.author.url, "https://biazin.com.br/");
  assert.equal(app.image, "https://speedping.biazin.com.br/og.png");
  const faq = ld["@graph"].find((x: { "@type": string }) => x["@type"] === "FAQPage");
  for (const q of faq.mainEntity) assert.ok(h.includes(`<summary>${q.name}</summary>`), `FAQ fora do texto visível: ${q.name}`);
});

test("rodapé das páginas públicas liga ao site principal", () => {
  for (const p of PUBLICAS) {
    const h = ler(p);
    assert.ok(h.includes('href="https://biazin.com.br/">Mais ferramentas gratuitas'), p);
    assert.ok(h.includes('href="https://biazin.com.br/ferramentas/speedping/"'), p);
  }
});

test("beacon do Cloudflare Web Analytics: uma vez por página, mesmo token, sem script inline", () => {
  const tokens = new Set<string>();
  for (const p of TODAS) {
    const h = ler(p);
    assert.equal(h.split("static.cloudflareinsights.com/beacon.min.js").length - 1, 1, p);
    const t = [...h.matchAll(TOKEN)].map((m) => m[1]);
    assert.equal(t.length, 1, `${p}: token do beacon`);
    t.forEach((x) => tokens.add(x));
    // Só o JSON-LD pode ser <script> sem src (não executa).
    for (const m of h.matchAll(/<script(?![^>]*\bsrc=)([^>]*)>/g)) assert.match(m[1], /ld\+json/, `${p}: script inline`);
  }
  assert.equal(tokens.size, 1);
});

test("CSP do netlify.toml libera o beacon sem unsafe-inline", () => {
  const toml = ler("netlify.toml");
  const csp = toml.match(/Content-Security-Policy = "([^"]+)"/)![1];
  const dir = (n: string) => csp.split(";").map((s) => s.trim()).find((s) => s.startsWith(n + " "))!;
  assert.ok(dir("script-src").includes("https://static.cloudflareinsights.com"));
  assert.ok(dir("connect-src").includes("https://cloudflareinsights.com"));
  assert.ok(!csp.includes("unsafe-inline"));
  assert.ok(!csp.includes("unsafe-eval"));
});
