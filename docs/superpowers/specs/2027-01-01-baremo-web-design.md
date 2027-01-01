# Baremo Web: de app Electron para Nuxt + Postgres em Docker

## Context

O Baremo resolve uma dor do neuropsicólogo: reunir os resultados de todos os testes numa visão geral da avaliação. Hoje é um app desktop (Electron + SQLite), de um usuário só e com IA por chaves de cada empresa. Ele passa a ser um app web em Docker, com contas, catálogo flexível por usuário, IA pela Vercel AI Gateway e transcrição de áudio com separação de falantes. É um MVP de lançamento rápido: aproveitamos o máximo do código atual.

### Decisões do usuário

| Tema | Decisão |
|---|---|
| "Interpretações" | São as **classificações** (faixas) que já existem. Nada novo no modelo |
| Catálogo | Cada usuário tem o seu. O admin publica modelos, que o usuário copia e adapta |
| Chave de IA | **Só a chave do próprio usuário.** Sem chave do sistema, sem cota e **sem menção a planos** na interface. Uma assinatura pode vir depois |
| Cadastro | Aberto. O primeiro cadastro vira admin |
| Senha | O admin redefine a senha do usuário. Sem e-mail no MVP |
| Áudio | Sempre apagado depois de transcrito |
| Teste local | Chat pela ponte do Claude. Transcrição simulada, ou real com chave da Vercel |
| Desktop | Sai do repositório. A web importa o banco do desktop |
| Chat | Resposta ao vivo e formatada, painel lateral, atalhos e arquivos, organização das conversas |

### Não objetivos

Planos, cobrança e cota; envio de e-mail; gravação de áudio no navegador; várias instâncias do servidor; assinatura ICP-Brasil; tema escuro.

## Abordagem

Considerei três caminhos:

1. **Nuxt único, mantendo o contrato atual (escolhido).** As telas Vue chamam `api('patients:list', …)`, com entrada e saída validadas por Zod em `src/shared/contracts/`. Troco só o transporte: de IPC para uma rota do Nuxt. Telas, domínio puro, PDF e regras são reaproveitados.
2. Reescrever em rotas REST e páginas novas. Mais convencional, mas refaz cerca de 90 operações sem ganho para o usuário.
3. Manter o SQLite no servidor. Menos mudança, mas contraria o Postgres pedido e isola mal os usuários.

### Estrutura

- Raiz do repositório = app Nuxt 4, `ssr: false` (tudo exige login). `site/` continua separado.
- `src/renderer/src` → `app/`; `src/main` → `server/`; `src/shared` → `shared/`. Mover com `git mv` para preservar o histórico.
- Saem: `src/preload`, `src/main/{index,updater,paths}.ts`, `windows/`, `protocol/schemes.ts`, `electron*`, `build/`, `release.yml`. **As releases já publicadas no GitHub ficam**, pois quem usa o desktop precisa da última versão para importar.

### Servidor

- **Operações:** `server/api/rpc/[channel].post.ts` recebe a lógica de `src/main/ipc/register.ts` (validação Zod, envelope de erro, checagem de que todo canal tem handler). A origem confiável vira sessão + checagem de `Origin`. Cada canal declara `public | user | admin`; o padrão é `user`.
- **Fora do RPC:** upload multipart (anexos, catálogo, áudio, referências), download (PDF, anexos, exportações) e streaming do chat por SSE. Somem os canais com diálogo ou caminho de disco (`pickAndAdd`, `addFromPaths`, `openExternal`, `updates:*`, aviso de disco).
- **Banco:** Drizzle + `postgres`, imagem `pgvector/pgvector` (PG 18). Migrations novas pelo `drizzle-kit`, aplicadas na subida. Os repositórios são síncronos; os cerca de 190 `.get()/.all()/.run()` viram `await`. Essa é a parte mais extensa e mecânica.
- **Referências:** `sqlite-vec` + FTS5 → `pgvector` + `tsvector` em português. O modelo de embeddings local continua, agora em `worker_threads`, com cache em volume.
- **PDF:** os templates de `src/main/pdf/` ficam. Só `render.ts` muda: Chromium do contêiner via `playwright-core`, com JavaScript e rede bloqueados. A logo passa de `nativeImage` para `sharp`.

### Isolamento entre usuários e admin

Uma cláusula esquecida vazaria prontuário, então a garantia fica no banco:

- Toda tabela do usuário ganha `user_id`, chave primária `(user_id, id)` e chaves estrangeiras compostas. Isso também permite que dois usuários importem o mesmo catálogo sem conflito de ids.
- **Row Level Security** com `FORCE`. Cada operação roda em `withUser(userId, tx => …)`, que define `app.user_id` na transação. O app conecta com um papel sem `BYPASSRLS`; as migrations usam outro. Chamadas de IA e geração de PDF ficam fora da transação.
- **O admin não tem exceção na RLS.** Ele gerencia contas (bloquear, excluir, promover, redefinir senha), abre ou fecha o cadastro, publica modelos de catálogo e vê números de uso. Não vê nomes, resultados, documentos, conversas nem arquivos de pacientes. Ele também pode atender os próprios pacientes.
- **Senha:** em Usuários, o admin clica em **Redefinir senha** e recebe uma senha provisória, mostrada uma vez, para repassar ao usuário. Ela obriga a criar uma nova no próximo acesso e encerra as sessões abertas. A redefinição fica registrada e o usuário é avisado ao entrar. Um comando no servidor cobre o admin que perder a própria senha.
  - Limite aceito no MVP: com a senha provisória, o admin conseguiria entrar na conta. As telas e a API do admin continuam sem mostrar dados de pacientes.
- **Backup** contém todos os prontuários, portanto não aparece na tela do admin. Vira comando de servidor documentado (`pg_dump` + volume de arquivos).
- Limite a declarar no README: quem administra o **servidor** e o banco ainda consegue ler os dados, que não são cifrados de ponta a ponta.

### Contas

`nuxt-auth-utils` (cookie selado, senha com scrypt). Telas de entrar, criar conta e trocar senha. O primeiro usuário vira admin dentro de uma transação com trava, para dois cadastros simultâneos não gerarem dois admins. Situação da conta conferida no banco a cada pedido, limite de tentativas de login e proteção para não remover o último admin.

### IA pela Vercel AI Gateway

- Um cliente só, `server/ai/gateway.ts`, com AI SDK 7 (`ai` + `@ai-sdk/gateway`). Os três adaptadores e seus SDKs saem. O `orchestrator.ts` mantém o ciclo manual de ferramentas e a confirmação humana antes de gravar; só a chamada ao modelo muda, para `streamText`.
- **Chave:** `resolveAiCredential(userId)` é o único ponto que decide qual chave usar. Hoje devolve a do usuário ou o aviso "cadastre sua chave". É onde a assinatura entraria depois; nada mais é preparado agora. A chave é cifrada com AES-256-GCM, usando segredo do ambiente, e nunca volta ao navegador.
- **Modelos:** lista vinda de `/v1/models`, filtrada pelo que cada tarefa exige: chat pede `tool-use`; importação pede `structured-output`; transcrição aceita só os modelos com falantes que soubermos ler. O seletor tem busca e mostra preço, contexto, leitura de PDF/imagem e retenção zero de dados.
- **Arquivos:** se o modelo não lê PDF, o servidor extrai o texto (`unpdf`, `mammoth`, já no projeto). É o que faz PDFs funcionarem pela ponte. Imagem ou PDF escaneado em modelo sem visão mostra aviso claro.
- **Consentimento:** textos reescritos para a Gateway e nova versão, o que pede novo aceite. Pseudonimização continua ligada por padrão.
- **Ambiente:** `AI_GATEWAY_BASE_URL` e `AI_GATEWAY_MODELS_URL`, os mesmos nomes do README da ponte. Vazias = Vercel.

### Transcrição com falantes

1. Na ficha do paciente ou na avaliação, enviar o áudio e confirmar o consentimento para aquele envio.
2. `ffmpeg` converte para mono compactado. A tarefa roda em segundo plano, com estado no banco.
3. O áudio é apagado assim que a transcrição é gravada. Se falhar, fica até 24 h para nova tentativa e depois é removido, inclusive após reinício do servidor.
4. Revisão: renomear "Falante 1" para Profissional, Paciente ou Responsável, corrigir texto e trocar o falante de um trecho. Enquanto a página está aberta, dá para ouvir o trecho pelo arquivo do próprio computador.
5. Usar: criar documento a partir dela, ou consultá-la no chat por uma ferramenta de leitura nova no `AgentReadRepository`.

Modelo inicial: `microsoft/mai-transcribe-2` (formato de falantes documentado, retenção zero, cerca de US$ 0,10 por hora); `elevenlabs/scribe-v3` como segunda opção. `TRANSCRIPTION_MODE=simulada` devolve texto fictício, identificado como tal; `gateway` chama a Vercel com a chave do usuário.

**A confirmar com chave real antes de concluir esta parte:** qualidade em português, tamanho máximo de envio e formato dos falantes.

### Catálogo por arquivo

Um botão **Importar arquivo** para funções, instrumentos e classificações:

| Arquivo | Leitura |
|---|---|
| Planilha modelo (`.xlsx`/`.csv`, baixável) ou JSON do Baremo | Direta, sem IA e sem chave |
| PDF, DOCX, TXT ou planilha fora do modelo | IA extrai no formato do catálogo, marcando o que não encontrou |

Todos geram um **rascunho editável**: árvore à esquerda, faixas à direita, erros destacados. Nada é gravado antes da confirmação. Reaproveitar `parseCatalogFile`, `planCatalogImport`, `applyCatalogImport` e `validateRangeSet`. O formato `baremo/catalog@1` ganha o campo opcional `cognitiveFunctions`. A IA nunca inventa limites ausentes.

Modelos do admin usam o mesmo formato. Ao publicar, um aviso lembra que tabelas de manuais comerciais podem ter direitos autorais.

### Cadastro manual

- Tela única **Catálogo**, com abas Instrumentos e Funções e busca na árvore.
- **Novo teste** numa página só: nome e função, subtestes colados um por linha, e faixas com conjuntos prontos, herdadas pelos subtestes.
- Criar função sem sair do instrumento, duplicar instrumento e arrastar para reordenar (os botões continuam para teclado).
- Editor de faixas com régua colorida ao vivo e campos que não cortam o texto; hoje "Muito rebaixado" e as cores aparecem truncados.

### Chat

- Texto surgindo aos poucos, Markdown formatado com `marked` e sanitizado por DOMPurify.
- Painel lateral recolhível na avaliação, nos resultados e no documento, ciente da tela aberta. A tela cheia continua. `AssistantView.vue` (844 linhas) é dividido em conversa, composição e confirmação, usados nos dois lugares.
- Sugestões prontas, anexar arquivo (vira anexo do paciente) e trocar de modelo na própria conversa.
- Título automático, renomear, copiar, refazer resposta e transformar em documento.
- A confirmação de gravação passa a conferir se o pedido é do mesmo usuário.

### Melhorias visuais

- Menu com ícones, recolhível e utilizável no celular; usuário e sair no rodapé.
- Primeiros passos na conta vazia: perfil, catálogo, paciente, avaliação e, opcional, chave de IA.
- Pacientes: última avaliação e quantidade na lista.
- Avaliação: abas Resultados, Documentos, Arquivos e Transcrições, no lugar da rolagem longa. "Editar / Remover" empilhados viram ícones com rótulo acessível.
- Panorama: nomes completos em duas linhas, resumo no topo ("7 de 12 funções abaixo do esperado") e comparação compacta.
- Estados de carregamento e salvamento visíveis. Textos como "nenhum dado sai deste computador" corrigidos para a web.

### Importar do desktop

Em "Meus dados", o usuário envia `baremo.db` ou um `.zip` com `baremo.db` e `arquivos/`. Leitura com `node:sqlite`, somente leitura; aceita só o schema 6 (versão 0.19) e pede para atualizar o desktop se for anterior. Prévia com contagens, gravação numa transação e reenvio sem duplicar. Não traz chaves nem a base de referências, que precisa ser reenviada.

### Docker

- `Dockerfile` em etapas, base Debian slim (o `onnxruntime` não roda em Alpine), com Chromium e ffmpeg, sem root.
- `compose.yaml`: `app` em `127.0.0.1:3030`, `db` sem porta exposta, volumes de banco, arquivos e modelos, e checagem de saúde.
- `compose.ponte.yaml`: aponta para `host.docker.internal:47821` e liga a transcrição simulada.
- `.env.example` e script que gera os segredos. Em produção, HTTPS por um proxy à frente.

## Ordem de execução

Branch `feat/web`, um commit ou mais por etapa, com testes passando em cada uma. Primeiro passo: gravar este desenho em `docs/superpowers/specs/2027-01-01-baremo-web-design.md`.

1. **Base:** Nuxt, Docker, Postgres, RLS, contas e admin.
2. **Porte:** repositórios, operações, telas, anexos, PDF e referências. Retirada do Electron.
3. **IA:** Gateway, chave, modelos e chat novo. Teste pela ponte.
4. **Catálogo:** importação, cadastro novo e modelos do admin.
5. **Transcrição.**
6. **Importação do desktop, melhorias visuais, README, CI e textos do `site/`** (hoje anuncia app para Windows, macOS e Linux, com dados no computador).

## Verificação

- **Unidade e segurança (Vitest):** migrar as suítes atuais para PGlite, que é Postgres em memória e dispensa Docker. Os testes de migrations do SQLite saem junto com elas. Continuam bloqueantes isolamento por paciente, XSS, caminho de arquivo e HTML de impressão.
- **Novo teste bloqueante de isolamento entre contas:** chama **todas** as operações e rotas de arquivo como usuário B e como admin, com ids válidos do usuário A. Falha se surgir operação sem cobertura. Roda também no Postgres real, com o papel do app.
- **Contas:** dois primeiros cadastros simultâneos, usuário bloqueado com sessão aberta, último admin. Senha redefinida: sessões antigas caem, troca obrigatória antes de qualquer outra operação, e só admin redefine.
- **Gateway:** servidor falso que fala o protocolo, sem chave real no CI.
- **Áudio:** conferir em disco que o arquivo sumiu após sucesso, e após 24 h em caso de falha.
- **Ponta a ponta (Playwright, no Compose):** criar admin → importar planilha → paciente → avaliação → resultados → panorama → PDF.
- **Manual com a ponte:** `docker compose -f compose.yaml -f compose.ponte.yaml up -d --build`, abrir `http://localhost:3030`, cadastrar qualquer texto como chave, escolher Claude Sonnet, pedir resumo e rascunho de documento, importar um PDF de catálogo e transcrever em modo simulado. Como admin, redefinir a senha de um segundo usuário e concluir a troca. Conferir as telas em desktop e celular.
- `lint`, `typecheck`, testes e build em paralelo.

Ao final, o app fica rodando localmente, apontado para a ponte. Push, PR e publicação só quando você pedir.
