# SpeedPing

**Página da ferramenta:** https://biazin.com.br/ferramentas/speedping/

Teste de velocidade da internet que roda no navegador. Mede **download e upload** (várias conexões ao mesmo tempo), **ping**, **jitter** e **perda de pacotes**, em **1 a 3 locais** à escolha, mostra o IP público, o provedor e o servidor usado, e guarda **histórico** com **exportação** em CSV e JSON.

Versão atual: **0.1.2**. Código aberto, licença MIT.

## O que mede

- **Download e upload (Mbps)**: de 1 a 8 conexões simultâneas; os primeiros segundos (o TCP ainda acelerando) são descartados.
- **Ping e jitter (ms)**: o jitter é a média da diferença entre pings consecutivos. Acima de 30 ms o app avisa.
- **Perda de pacotes (%)**: canal de dados WebRTC **não confiável** (`ordered:false`, `maxRetransmits:0`), que viaja por UDP e não retransmite. Pacotes numerados saem de um par WebRTC, passam por um servidor **TURN da Cloudflare** e chegam ao outro par, na mesma página. Mede também pacotes atrasados (acima de 200 ms), a latência e o jitter do caminho UDP. É o mesmo princípio do speed.cloudflare.com e do packetlosstest.com, mas sem servidor de eco próprio. Limite: mede o caminho até a borda da Cloudflare mais próxima, não até cada local.
- **Retransmissão TCP (%)**: sinal indireto de perda até cada servidor (vem do `cfL4` da Cloudflare e do `TCPInfo` do ndt7).
- **Rede**: IP público, ASN e provedor (cabeçalhos `cf-meta-*` da Cloudflare + ipinfo.io).

## Locais de teste

| Local | Como é escolhido | Protocolo |
|---|---|---|
| Cloudflare | automático (ponto de presença mais próximo, anycast); entra no máximo uma vez | HTTP/2 em `speed.cloudflare.com/__down` e `__up` |
| M-Lab | por estado do Brasil (`BR-SP`...) ou por país (`US`...) | ndt7 (WebSocket), servidor localizado por `locate.measurementlab.net` |

**Aviso sobre a M-Lab:** ela publica os resultados dos testes, inclusive o IP, e pede no máximo 40 testes por dia por pessoa. O app pede aceite antes do primeiro uso e conta o limite no navegador. O cliente ndt7 é próprio (o `@m-lab/ndt7` descarta o parâmetro `region`).

## Desenvolvimento

```
npm install
npm run dev          # servidor de desenvolvimento (sem o portão nem a função TURN)
npm test             # testes de unidade (node --test)
npm run typecheck
npm run build        # gera dist/
npm run preview      # serve o build com os cabeçalhos do netlify.toml, na porta 4181
npm run fumaca       # abre um Chrome de verdade contra o preview e roda um teste completo
```

- **Versão**: mora no `package.json` (o Vite a injeta como `__VERSAO__`). O teste confere `package-lock.json`, a `/sobre/` e este README.
- **Histórico**: `localStorage`, até 500 testes. Nada vai para servidor.
- **Estrutura**: `src/medicao/` (motores: `cloudflare.ts`, `mlab.ts`, `perda.ts`, `rede.ts`, `orquestrador.ts`), `src/ui/` (telas em DOM puro, sem framework), `src/turn/nucleo.ts` (lógica da função), `netlify/` (portão anti-robô e função `/api/turn`), `public/sobre/` e `public/privacidade/` (páginas estáticas indexáveis).

## Publicação (Netlify)

Variáveis do site:

| Variável | Para quê |
|---|---|
| `PORTAO_SEGREDO` | obrigatória: assina o cookie do portão anti-robô (sem ela o site responde 500 de propósito) |
| `CF_TURN_KEY_ID`, `CF_TURN_API_TOKEN` | opcionais (secret): chave TURN da Cloudflare (Realtime > TURN Server). Sem elas a perda de pacotes aparece como "indisponível" e o resto funciona |
| `REDIRECIONAR_DOMINIO` | `1` depois que o domínio próprio estiver no ar |

O TURN da Cloudflare dá 1.000 GB por mês e cobra US$ 0,05 por GB depois disso; um teste de perda gasta cerca de 80 KB. Como não encontrei teto de gasto nem alerta no painel da Cloudflare, a função `/api/turn` limita sozinha (contadores no Netlify Blobs): **2.000 credenciais por dia** (UTC) no total e **10 por hora por IP**, com credenciais de **60 s**. Passou do teto, a tela mostra o motivo e o resto do teste segue. Os contadores não são atômicos, então o teto é aproximado; se o contador falhar, a função recusa (falha fechada). Para mudar os limites, edite `LIMITE_DIA` e `LIMITE_IP_HORA` em `src/turn/nucleo.ts`.

## Visibilidade para agentes de IA

Só a página de apresentação (`/sobre/`), a política (`/privacidade/`), o `robots.txt`, o `sitemap.xml` e o `llms.txt` são públicos; o aplicativo fica atrás de uma verificação anti-robô.

## Licença

MIT. Veja [LICENSE](LICENSE).

## Código de conduta

Veja [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md).
