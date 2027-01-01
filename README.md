# Kav

Ônibus ao vivo e rotas em Israel, sem anúncios. Abra em https://rafael-najm.github.io/kav/

- mapa com os ônibus à sua volta, com o número da linha, atualizado a cada 30 segundos
- o que sai perto de você, com a hora prevista pelo ônibus que está vindo
- rotas de porta a porta e guia passo a passo: quanto andar, quanto esperar, onde descer
- avisa quando o próximo ponto é o seu

## Como funciona

Site estático, sem servidor e sem chave. `js/data.js` fala com as fontes, `js/map.js` cuida do mapa, `js/ui.js` do painel e `js/app.js` das telas.

A hora prevista sai da posição do ônibus no trajeto comparada com a tabela da viagem. Entre um sinal e outro, a posição no mapa é estimada.

Para rodar: `python3 -m http.server` nesta pasta.

## Fontes

- Rotas, tabelas e busca: [Transitous](https://transitous.org/sources/), com dados do Ministério dos Transportes de Israel
- Ônibus ao vivo: [Open Bus Stride](https://open-bus-stride-api.hasadna.org.il/docs), da Hasadna
- Mapa: [OpenFreeMap](https://openfreemap.org), © OpenMapTiles, © [OpenStreetMap](https://www.openstreetmap.org/copyright)
- Ícones: [Lucide](https://lucide.dev) (ISC)

O Transitous só aceita uso não comercial e de código aberto, até cerca de 720 rotas por dia. Veja https://transitous.org/api/

Contato: abra uma issue. Licença: MIT.
