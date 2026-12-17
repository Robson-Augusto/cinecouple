# CineCouple v2

Uma sala de cinema privada para duas pessoas: indicações com dedicatória, trailer, sessões marcadas, novidades com notificação no celular, roleta e um passaporte com a sintonia da dupla.

**Stack:** HTML + Tailwind (CDN) + JavaScript puro (módulos ES) · Cloudflare Pages Functions · Neon (PostgreSQL serverless) · API do TMDB · Web Push (VAPID) · ícones [Heroicons](https://heroicons.com) (MIT).

## O que mudou na v2
- **Visual de app de streaming:** fundo quase preto, âmbar como destaque, fonte Archivo, grade de pôsteres e tela de detalhes com imagem de fundo.
- **Trailer** dentro do detalhe (YouTube sem cookies), com preferência pelo dublado.
- **Sessão marcada:** uma pessoa escolhe dia e hora, a outra topa. Aparece um banner "Próxima sessão" e dá para baixar o evento para a agenda (.ics, com lembrete 30 min antes).
- **Cutucar:** lembrete para a dupla assistir algo que você indicou (no máximo 1 por título a cada 12 h).
- **Novidades:** sininho com contador e histórico (indicou, assistiu, topou a sessão, cutucou, mudou o humor).
- **Notificações push** no celular e no computador, mesmo com o app fechado.
- **Sintonia da dupla** no Passaporte: média das notas, % de notas parecidas e vibe favorita.
- **Instalável** como app (PWA), com ícone próprio.

```
cinecouple/
├── public/                      ← o site (pasta de saída do Pages)
│   ├── index.html
│   ├── sw.js                    ← service worker (só notificações)
│   ├── manifest.webmanifest     ← instalar como app
│   ├── icons/
│   ├── css/cinecouple.css
│   └── js/
│       ├── app.js               ← ponto de entrada: estado, abas, polling, ações
│       ├── detail.js            ← detalhe, trailer, sessão, cutucar
│       ├── notifications.js     ← sininho e inscrição push
│       ├── recommend.js · review.js · roulette.js
│       ├── render.js            ← templates
│       ├── icons.js             ← Heroicons em SVG inline
│       ├── api.js · session.js · kv.js · config.js · utils.js
├── functions/api/[[route]].js   ← API REST inteira
├── db/schema.sql                ← banco novo (v2 completo)
├── db/migrations/002_v2.sql     ← quem já tem a v1 rodando
└── scripts/gerar-chaves-vapid.mjs
```

---

## Atualizar quem já tem a v1 no ar

1. **Banco:** no SQL Editor do Neon, rode `db/migrations/002_v2.sql`. Ela só acrescenta colunas e tabelas; nenhum dado é apagado, e pode ser rodada mais de uma vez.
2. **Chaves das notificações (opcional, mas recomendado):**
   ```bash
   node scripts/gerar-chaves-vapid.mjs seu@email.com
   ```
   Copie as três linhas que aparecem (`VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT`) para **Settings → Variables and Secrets** do projeto no Pages, com o tipo **Secret**. Sem elas, o sininho e o histórico funcionam normalmente; só o aviso no celular fica desligado.
3. **Código:** substitua os arquivos do repositório pelos desta versão e faça o push. O Pages publica sozinho.
4. Se você adicionou segredos novos depois do deploy, clique em **Retry deployment** para eles valerem.

## Deploy do zero

1. **Neon:** crie o projeto (região **AWS São Paulo**), rode `db/schema.sql` no SQL Editor e copie a connection string.
2. **TMDB:** em themoviedb.org → Configurações → API, copie o **Token de Leitura da API** (começa com `eyJ`).
3. **Cloudflare:** Workers & Pages → Create application → no rodapé, **Continue to Pages** → **Import an existing Git repository**.
   | Campo | Valor |
   |---|---|
   | Framework preset | `None` |
   | Build command | `npm install` |
   | Build output directory | `public` |
4. **Segredos** (Settings → Variables and Secrets, tipo **Secret**): `DATABASE_URL`, `TMDB_API_KEY` e, para notificações, `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT`. Depois, **Retry deployment**.

## Notificações: como funcionam
- Cada pessoa ativa no próprio aparelho, pelo sininho → **Ativar notificações**.
- **Android, Windows, Mac, Linux:** funciona no Chrome, Edge e Firefox.
- **iPhone/iPad (iOS 16.4+):** só funciona com o app instalado. No Safari, toque em **Compartilhar → Adicionar à Tela de Início**, abra o CineCouple pelo ícone e ative pelo sininho. O próprio app mostra essa instrução.
- O aviso sai quando a outra pessoa indica, assiste, marca ou topa uma sessão, cutuca ou muda o humor.
- Trocar as chaves VAPID desliga as inscrições antigas: cada pessoa precisa ativar de novo.

## Rodar localmente
```bash
npm install
cp .dev.vars.example .dev.vars   # preencha as variáveis
npm run dev                      # http://localhost:8788
```

## API

Rotas autenticadas usam os headers `X-Room-Code` e `X-Member-Token`.

| Método | Rota | O que faz |
|---|---|---|
| POST | `/api/rooms` | cria a sala e a pessoa 1 |
| POST | `/api/rooms/join` | entra como pessoa 2 |
| GET | `/api/tmdb/trending` | pôsteres da tela inicial (público, cache de 6 h) |
| GET | `/api/room` | estado completo: membros, indicações, reviews, novidades |
| GET | `/api/events?after=` | novidades recentes (usado pelo service worker) |
| POST | `/api/me/seen` | marca as novidades como vistas |
| PATCH | `/api/me/mood` | atualiza o humor |
| GET | `/api/tmdb?query=` | busca no TMDB |
| GET | `/api/tmdb/details?type=&id=` | detalhes, trailer e onde assistir |
| POST | `/api/movies` | nova indicação |
| DELETE | `/api/movies/:id` | retira uma indicação sua ainda não assistida |
| POST | `/api/movies/:id/reviews` | salva ou edita seu review |
| POST | `/api/movies/:id/nudge` | cutuca a dupla |
| PUT / DELETE | `/api/movies/:id/session` | marca ou desmarca a sessão |
| POST | `/api/movies/:id/session/confirm` | a outra pessoa topa |
| POST / DELETE | `/api/push` | inscreve ou remove este aparelho das notificações |

## Decisões de projeto
- **Push sem conteúdo:** o servidor só "cutuca" o aparelho (assinatura VAPID com WebCrypto, sem bibliotecas). O service worker busca o texto em `/api/events` com a sessão guardada no IndexedDB. Assim, nenhum texto da dupla passa pelos servidores de push do Google ou da Apple.
- **Segurança da sessão:** o código da sala só serve para entrar enquanto há vaga. Depois, cada aparelho usa um token aleatório de 256 bits, guardado no banco só como hash SHA-256. Para abrir em outro aparelho: **Sua sala → Copiar meu link de acesso**.
- **Dados do TMDB vêm do servidor** na hora de salvar: título, pôster e sinopse nunca vêm do navegador.
- **Variáveis de ambiente:** lidas de `context.env`, com `process.env` como reserva.
- **Sincronização:** a sala atualiza a cada 25 s, quando a aba volta ao foco e quando chega um push com o app aberto.

## Para produção
- **Tailwind via CDN** compila o CSS no navegador. Para carregar mais rápido, gere o CSS com o CLI do Tailwind.
- **Limite de requisições:** uma regra de *Rate limiting* no WAF da Cloudflare para `/api/rooms*` (ex.: 10 por minuto por IP) dificulta tentativas de adivinhar códigos.
- **Créditos:** os termos do TMDB exigem o aviso de atribuição que já está no rodapé.
