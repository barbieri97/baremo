# Baremo

App web para neuropsicólogos reunirem os resultados de todos os testes de uma
avaliação numa visão por função cognitiva, e dela gerarem documentos e PDF.

Você aplica e corrige os testes como já faz e lança só os **escores finais**. O
Baremo classifica cada um pelas faixas que você cadastrou, monta o panorama e os
gráficos, e ajuda a redigir o laudo.

Feito com Nuxt e Postgres. Roda em Docker.

## Subir

Precisa de Docker e Node 22.13 ou mais novo.

```bash
npm run segredos
docker compose up -d --build
```

Abra `http://localhost:3030`. **A primeira conta criada vira a administradora.**

`npm run segredos` cria o `.env`. Guarde uma cópia: sem `BAREMO_SECRET`, as
chaves de IA salvas se perdem e todos precisam entrar de novo.

### Publicar na internet

O Compose só abre a porta para o próprio computador. Ponha à frente um proxy com
**HTTPS** (Caddy, Nginx, Traefik) que repasse os cabeçalhos `Host` e
`X-Forwarded-Proto`. Depois de criar a sua conta, decida em **Administração** se
o cadastro continua aberto.

### Testar com a ponte do Claude

Com a ponte rodando na porta 47821:

```bash
docker compose -f compose.yaml -f compose.ponte.yaml up -d --build
```

Em **Configurações > Inteligência artificial**, qualquer texto serve como chave.
A transcrição fica simulada: devolve um texto fictício e não gasta nada.

## Quem vê o quê

- Cada conta tem os próprios pacientes, catálogo, documentos e chave de IA. A
  separação é feita pelo próprio banco (Row Level Security), não só pelas telas.
- **Administração** gerencia contas, redefine senhas, publica modelos de catálogo
  e vê números de uso. Não mostra nomes, resultados, documentos nem conversas.

Dois limites que você precisa conhecer:

1. **Quem administra o servidor consegue ler os dados.** O banco e os arquivos
   não são cifrados de ponta a ponta. Ative a criptografia de disco do servidor
   e restrinja quem tem acesso a ele.
2. **Quem redefine a senha conhece a senha provisória** até a pessoa trocá-la. O
   uso fica registrado, e a pessoa é avisada ao entrar.

Se a conta administradora perder a própria senha:

```bash
docker compose exec app node scripts/redefinir-senha.mjs email@exemplo.com
```

## Inteligência artificial

É opcional e vem desligada. Cada pessoa usa a **própria chave** da
[Vercel AI Gateway](https://vercel.com/ai-gateway) e escolhe o modelo. A chave
fica cifrada no servidor e não volta a ser exibida.

Com ela ligada, trechos do prontuário vão para a Vercel e para o provedor do
modelo. Para reduzir a exposição:

- cada paciente pede uma autorização própria;
- o nome vira iniciais e a data de nascimento vira idade (pode ser desligado);
- os pedidos exigem provedores que não treinam com o que recebem;
- nada é gravado no prontuário sem a sua confirmação.

**Áudio:** a gravação é apagada do servidor assim que a transcrição termina. Se
falhar, fica até 24 horas para nova tentativa.

## Catálogo por arquivo

Em **Catálogo > Importar arquivo**, envie a planilha modelo (baixada ali mesmo),
um catálogo exportado do Baremo ou, com IA, um PDF, DOCX ou TXT. Você confere e
corrige tudo antes de gravar. Importar nunca apaga o que já existe e não muda
resultados já lançados.

O Baremo não traz tabelas normativas: elas pertencem aos manuais dos testes.

## Vindo do aplicativo para computador

Atualize o aplicativo para a versão 0.19, feche-o e envie em **Meus dados** o
arquivo `baremo.db`, ou um `.zip` com ele e a pasta `arquivos`. O `baremo.db` fica
em `%APPDATA%\baremo` (Windows), `~/Library/Application Support/baremo` (macOS) ou
`~/.config/baremo` (Linux). Chaves de IA e a base de referências não vêm junto.

## Backup

O backup contém **todos os prontuários**; guarde-o cifrado. São duas partes, o
banco e os arquivos enviados:

```bash
docker compose exec -T db pg_dump -U baremo -Fc baremo > baremo.dump
docker compose cp app:/dados ./arquivos-baremo
```

Guarde também o `.env`. Para restaurar num servidor novo, com o mesmo `.env`:

```bash
docker compose up -d db
docker compose exec -T db pg_restore -U baremo -d baremo < baremo.dump
docker compose up -d --build
docker compose cp ./arquivos-baremo/. app:/dados
```

## Assinatura digital

O Baremo não assina documentos. Exporte o PDF e assine no gov.br ou no Assinador
ITI.

## Desenvolver

```bash
npm install
npm run dev
```

Exige `DATABASE_URL` (Postgres com `pgvector`) e `BAREMO_SECRET` no ambiente.

| Comando | O que faz |
| --- | --- |
| `npm run lint` | Regras de código, incluindo o isolamento do módulo de IA |
| `npm run typecheck` | Tipos do servidor e das telas |
| `npm test` | Testes de unidade e de segurança, em Postgres na memória. Com `TEST_DATABASE_URL`, num Postgres real |
| `npm run test:e2e` | Caminho principal no navegador, depois de `npm run build` e com `DATABASE_URL` de um banco vazio |

```
app/      telas (Vue)
server/   API, banco, PDF, IA
shared/   contratos (Zod) e regras puras, usados pelos dois lados
site/     página de apresentação, separada do app
```

Para entender o código:

- **`shared/contracts/` é a fonte única da API.** Cada operação declara entrada,
  saída e quem pode chamar. As telas usam `POST /api/rpc/<operação>`.
- **Todo acesso a dados passa por `withUser`** (`server/db/index.ts`), que informa
  ao banco de quem é o pedido. Sem isso, as tabelas aparecem vazias.
- **A classificação é gravada no resultado.** Mudar uma faixa não altera laudo já
  emitido; reprocessar é uma ação à parte, com prévia.
- **A IA só lê dados pelo `AgentReadRepository`**, preso a um paciente. O lint
  impede que `server/ai/` importe os repositórios gerais.

O desenho completo está em
[docs/superpowers/specs](docs/superpowers/specs/2027-01-01-baremo-web-design.md).
