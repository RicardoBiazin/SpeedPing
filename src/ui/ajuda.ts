/** Tela "Como funciona": o que cada número significa, de onde vêm os testes e o que fica guardado. */

import { h } from "./dom.ts";

export function criarTelaAjuda(): HTMLElement {
  return h("div", { class: "tela", "data-tela": "ajuda", hidden: true },
    h("section", { class: "bloco texto" },
      h("h2", null, "O que cada número quer dizer"),
      h("dl", null,
        h("dt", null, "Download e upload (Mbps)"),
        h("dd", null, "Quantos megabits por segundo chegam até você (download) e saem de você (upload). O teste abre várias conexões ao mesmo tempo para encher a linha e descobrir a capacidade real. Os primeiros segundos, em que o TCP ainda está acelerando, são descartados."),
        h("dt", null, "Ping (ms)"),
        h("dd", null, "O tempo que um pacotinho leva para ir ao servidor e voltar. Quanto menor, melhor. Abaixo de 50 ms é bom."),
        h("dt", null, "Jitter (ms)"),
        h("dd", null, "A oscilação do ping ao longo do teste. Acima de 30 ms a conexão fica instável e atrapalha jogos online e videochamadas."),
        h("dt", null, "Perda de pacotes (%)"),
        h("dd", null, "A parte dos pacotes que se perdeu no caminho. O ideal é 0%: qualquer perda causa travamentos em vídeo, jogo e chamada. É medida por um canal UDP do WebRTC que não retransmite nada, passando por um servidor TURN da Cloudflare."),
        h("dt", null, "Retransmissão TCP (%)"),
        h("dd", null, "Quanto do que o servidor enviou precisou ser reenviado. É um sinal indireto de perda no caminho até aquele servidor."))),
    h("section", { class: "bloco texto" },
      h("h2", null, "De onde vêm os testes"),
      h("ul", null,
        h("li", null, h("strong", null, "Cloudflare: "), "usa o ponto de presença mais próximo de você (automático). Não dá para escolher a cidade."),
        h("li", null, h("strong", null, "M-Lab (Measurement Lab): "), "servidores públicos de pesquisa. Dá para escolher o estado do Brasil ou outro país, e o teste roda no servidor mais próximo do centro dessa região. O M-Lab publica os resultados, inclusive o seu IP, e pede no máximo 40 testes por dia."),
        h("li", null, "Os locais rodam um depois do outro, nunca juntos, para um não atrapalhar o outro."))),
    h("section", { class: "bloco texto" },
      h("h2", null, "O que fica guardado"),
      h("p", null, "Os resultados ficam no seu navegador (localStorage) e nunca vão para um servidor do SpeedPing. O seu IP é visto pelos serviços que fazem o teste (Cloudflare, M-Lab e ipinfo.io, que informa o nome do provedor). Veja a ",
        h("a", { href: "/privacidade/", target: "_blank", rel: "noopener" }, "política de privacidade"), ".")),
    h("section", { class: "bloco texto" },
      h("h2", null, "Dicas para um resultado fiel"),
      h("ul", null,
        h("li", null, "Use cabo de rede, se puder: o Wi-Fi costuma ser a causa de jitter e perda."),
        h("li", null, "Pause downloads, nuvem e vídeo nos outros aparelhos durante o teste."),
        h("li", null, "Deixe a aba à vista até o fim."),
        h("li", null, "VPN, proxy e extensões que bloqueiam rede mudam o resultado."))),
  );
}
