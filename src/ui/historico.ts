/** Tela "Histórico": tabela, gráfico, filtros e exportação. Tudo vem do localStorage do navegador. */

import type { Armazenamento } from "../armazenamento.ts";
import { nomeDoArquivo, paraCsv, paraJson } from "../exportar.ts";
import { fmtBytes, fmtDataHora, fmtMbps, fmtMs, fmtPct } from "../formato.ts";
import { filtrar, ler, limpar as limparHistorico, locaisPresentes, remover } from "../historico.ts";
import type { Execucao } from "../tipos.ts";
import { baixarArquivo, h, limpar } from "./dom.ts";
import { desenharGrafico, montarSeries, type Metrica } from "./grafico.ts";

export interface TelaHistorico {
  el: HTMLElement;
  atualizar(): void;
}

const METRICAS: Array<[Metrica, string, string]> = [
  ["downloadMbps", "Download", "Mbps"], ["uploadMbps", "Upload", "Mbps"], ["pingMs", "Ping", "ms"],
];

export function criarTelaHistorico(st: Armazenamento, persistente: boolean): TelaHistorico {
  const periodo = h("select", { id: "filtro-periodo", "aria-label": "Período" },
    h("option", { value: "0" }, "Todo o período"), h("option", { value: "1" }, "Últimas 24 horas"),
    h("option", { value: "7" }, "Últimos 7 dias"), h("option", { value: "30" }, "Últimos 30 dias"));
  const local = h("select", { id: "filtro-local", "aria-label": "Local" });
  const metrica = h("select", { id: "filtro-metrica", "aria-label": "Métrica do gráfico" },
    ...METRICAS.map(([v, n]) => h("option", { value: v }, n)));
  const canvas = h("canvas", { width: 1000, height: 380, role: "img", "aria-label": "Gráfico do histórico" });
  const legenda = h("div", { class: "legenda" });
  const corpo = h("tbody");
  const vazio = h("p", { class: "nota", hidden: true }, "Nenhum teste guardado ainda. Faça um teste na aba Teste.");
  const resumo = h("p", { class: "nota" });
  let visiveis: Execucao[] = [];

  function atualizar() {
    const todas = ler(st);
    const atual = local.value;
    limpar(local);
    local.append(h("option", { value: "" }, "Todos os locais"));
    for (const l of locaisPresentes(todas)) local.append(h("option", { value: l.id }, l.rotulo));
    local.value = [...local.options].some((o) => o.value === atual) ? atual : "";

    visiveis = filtrar(todas, { dias: Number(periodo.value), localId: local.value || undefined });
    resumo.textContent = `${visiveis.length} de ${todas.length} testes${persistente ? "" : " (este navegador não guarda dados: o histórico some ao fechar a aba)"}.`;
    vazio.hidden = todas.length > 0;
    limpar(corpo);
    for (const e of visiveis) {
      const locais = local.value ? e.locais.filter((l) => l.id === local.value) : e.locais;
      locais.forEach((l, i) => {
        corpo.append(h("tr", { "data-exec": e.id },
          i === 0 ? h("td", { rowspan: locais.length }, fmtDataHora(e.quando)) : null,
          h("td", { class: "col-local" }, l.rotulo, l.servidor ? h("small", { class: "maquina bloco-linha" }, l.servidor.nome) : null),
          h("td", { class: "num" }, fmtMbps(l.downloadMbps)),
          h("td", { class: "num" }, fmtMbps(l.uploadMbps)),
          h("td", { class: "num" }, fmtMs(l.pingMs)),
          h("td", { class: "num" }, fmtMs(l.jitterMs)),
          i === 0 ? h("td", { class: "num", rowspan: locais.length }, fmtPct(e.perda?.perdaPct)) : null,
          i === 0 ? h("td", { rowspan: locais.length }, e.rede?.provedor ?? "—", e.rede?.ip ? h("small", { class: "maquina" }, ` ${e.rede.ip}`) : null) : null,
          i === 0 ? h("td", { class: "num", rowspan: locais.length }, fmtBytes(e.locais.reduce((s, x) => s + x.bytes, 0))) : null,
          i === 0 ? h("td", { rowspan: locais.length }, h("button", { type: "button", class: "mini", "aria-label": "Apagar este teste", onclick: () => { remover(st, e.id); atualizar(); } }, "Apagar")) : null,
        ));
      });
    }

    const [chave, , unidade] = METRICAS.find(([v]) => v === metrica.value) ?? METRICAS[0];
    const series = montarSeries(visiveis.filter((e) => !local.value || e.locais.some((l) => l.id === local.value)), chave)
      .filter((s) => !local.value || s.id === local.value);
    desenharGrafico(canvas, series, unidade);
    limpar(legenda);
    for (const s of series) legenda.append(h("span", { class: "chip" }, h("i", { class: "ponto", style: undefined, "data-cor": s.cor }), s.rotulo));
    for (const p of legenda.querySelectorAll<HTMLElement>(".ponto")) p.style.background = p.dataset.cor ?? "";
  }

  for (const el of [periodo, local, metrica]) el.addEventListener("change", atualizar);

  const el = h("div", { class: "tela", "data-tela": "historico", hidden: true },
    h("section", { class: "bloco" },
      h("h2", null, "Histórico"),
      h("p", { class: "nota" }, "Os resultados ficam só neste navegador: nada é enviado para servidor. Limpar os dados do site apaga tudo."),
      h("div", { class: "opcoes" },
        h("label", null, h("span", null, "Período"), periodo),
        h("label", null, h("span", null, "Local"), local),
        h("label", null, h("span", null, "Gráfico"), metrica)),
      resumo, vazio, canvas, legenda),
    h("section", { class: "bloco" },
      h("div", { class: "tabela-rolagem" },
        h("table", { id: "tabela-historico" },
          h("thead", null, h("tr", null,
            ...["Data", "Local", "Download (Mbps)", "Upload (Mbps)", "Ping (ms)", "Jitter (ms)", "Perda", "Provedor / IP", "Dados", ""].map((t) => h("th", null, t)))),
          corpo)),
      h("div", { class: "acoes" },
        h("button", { type: "button", id: "exportar-csv", onclick: () => baixarArquivo(nomeDoArquivo("csv"), paraCsv(visiveis), "text/csv;charset=utf-8") }, "Exportar CSV"),
        h("button", { type: "button", id: "exportar-json", onclick: () => baixarArquivo(nomeDoArquivo("json"), paraJson(visiveis), "application/json") }, "Exportar JSON"),
        h("button", { type: "button", class: "perigo", id: "limpar-historico", onclick: () => { if (confirm("Apagar todo o histórico deste navegador?")) { limparHistorico(st); atualizar(); } } }, "Limpar histórico"))),
  );
  return { el, atualizar };
}
