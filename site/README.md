# Site do Baremo

Página de apresentação em Nuxt 4, gerada como arquivos estáticos. É independente do aplicativo.

## Rodar

Requer Node 22.

```bash
cd site
npm ci
npm run dev        # desenvolvimento, http://localhost:3000
npm run build      # gera .output/public
npm run preview    # serve o resultado
npm run lint
npm run typecheck
```

Antes de publicar, defina o domínio; ele entra na URL canônica, no Open Graph e no sitemap:

```bash
NUXT_PUBLIC_SITE_URL=https://seu-dominio npm run build
```

A Vercel só publica quando algo muda em `site/` (`ignoreCommand` em `vercel.json`).

## Onde mexer

- Textos, perguntas e enquadramento 3D de cada funcionalidade: `app/data/conteudo.ts`.
- No lançamento: preencha `ACAO.url`, no mesmo arquivo. Enquanto estiver vazio, a página mostra
  "Lançamento em breve" no lugar do botão.
- Contato para clínicas: `CONTATO_CLINICAS.url`, no mesmo arquivo. Preço e rodapé: `app/app.vue`.
- Para achar o que falta: `grep -rn "PENDENTE" app`.

## Como o 3D funciona

São duas cenas com o mesmo notebook, desenhado em código, e as capturas do app como textura.
A página funciona inteira sem elas: o HTML traz imagens, e o 3D entra por cima quando pode.

- Não carrega com movimento reduzido, economia de dados ou sem WebGL 2 acelerado.
- Abaixo de 768 px, só carrega após a primeira interação. A segunda cena exige 1024 px.
- Se o contexto WebGL se perde, a imagem volta.

## Refazer as imagens

```bash
npm run imagens                                   # WebP a partir de capturas/desktop
npm run build && npm run preview                  # em outro terminal:
node scripts/gerar-poster.mjs http://localhost:3000   # pôsteres e og.png; depois, novo build
```

O pôster precisa do Playwright (`CHROMIUM_PATH` indica um Chromium já instalado).
Licenças em `CREDITS.md`.

As capturas do app saem do app web compilado, com um banco vazio e descartável, e só têm dados
fictícios. Na raiz do repositório:

```bash
docker run -d --rm --name baremo-capturas-db -p 127.0.0.1:5447:5432 \
  -e POSTGRES_USER=baremo -e POSTGRES_PASSWORD=teste -e POSTGRES_DB=baremo pgvector/pgvector:pg18
npm run build
DATABASE_URL=postgres://baremo:teste@127.0.0.1:5447/baremo PORT=3131 DATA_DIR=/tmp/baremo-capturas \
  BAREMO_SECRET=segredo-descartavel-so-para-capturas-0000 node .output/server/index.mjs
# em outro terminal:
node site/scripts/capturar.mjs http://127.0.0.1:3131 site/capturas/desktop
docker stop baremo-capturas-db
```

Se o layout do app mudar, confira os recortes em `scripts/gerar-imagens.mjs`.
