-- =====================================================================
--  CineCouple · Schema v2 para Neon (PostgreSQL 15+)
--  Rode uma vez no SQL Editor do Neon (ou: psql "$DATABASE_URL" -f db/schema.sql)
-- =====================================================================
--  Modelo:
--    rooms    → a sala privada (código de 6 caracteres)
--    members  → as duas pessoas da sala (slot 1 e 2), com humor e token de acesso
--    movies   → cada indicação, sempre de um membro para o outro (+ sessão marcada)
--    reviews  → o review emocional de cada pessoa sobre um título assistido
--    events   → histórico da sala (alimenta o sininho e as notificações)
--    push_subscriptions → aparelhos que aceitaram notificações
--
--  Já tem a v1 rodando? Não rode este arquivo: use db/migrations/002_v2.sql.
--
--  As FKs compostas (id, room_id) garantem no próprio banco que uma
--  indicação ou review nunca misture pessoas de salas diferentes.
-- =====================================================================

BEGIN;

-- ---------------------------------------------------------------------
-- rooms
-- ---------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS rooms (
  id          uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  -- Alfabeto sem caracteres ambíguos (sem I, L, O, 0 e 1)
  code        char(6)     NOT NULL UNIQUE
                          CHECK (code ~ '^[A-HJKMNP-Z2-9]{6}$'),
  -- Contador usado para numerar os ingressos da sala (Nº 001, Nº 002…)
  ticket_seq  integer     NOT NULL DEFAULT 0 CHECK (ticket_seq >= 0),
  created_at  timestamptz NOT NULL DEFAULT now()
);

-- ---------------------------------------------------------------------
-- members (no máximo 2 por sala: slot 1 = quem criou, slot 2 = quem entrou)
-- ---------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS members (
  id               uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  room_id          uuid        NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
  slot             smallint    NOT NULL CHECK (slot IN (1, 2)),
  name             varchar(30) NOT NULL CHECK (length(btrim(name)) > 0),
  -- SHA-256 (hex) do token secreto do aparelho; o token em si nunca é gravado
  token_hash       char(64)    NOT NULL UNIQUE,
  mood             varchar(20)
                   CHECK (mood IS NULL OR mood IN (
                     'pipoca', 'chorar', 'rir', 'saudade',
                     'aconchego', 'adrenalina', 'pensar', 'leve'
                   )),
  mood_updated_at  timestamptz,
  -- Até qual evento a pessoa já viu (contador do sininho)
  last_seen_event_id bigint    NOT NULL DEFAULT 0,
  created_at       timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT members_room_slot_key UNIQUE (room_id, slot),
  -- Alvo das FKs compostas de movies/reviews
  CONSTRAINT members_id_room_key   UNIQUE (id, room_id)
);

-- ---------------------------------------------------------------------
-- movies (indicações)
-- ---------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS movies (
  id              uuid         PRIMARY KEY DEFAULT gen_random_uuid(),
  room_id         uuid         NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
  ticket_no       integer      NOT NULL CHECK (ticket_no > 0),
  from_member_id  uuid         NOT NULL,
  to_member_id    uuid         NOT NULL,

  -- Dados canônicos do TMDB (buscados pelo servidor, nunca confiados ao cliente)
  tmdb_id         integer      NOT NULL CHECK (tmdb_id > 0),
  media_type      varchar(5)   NOT NULL CHECK (media_type IN ('movie', 'tv')),
  title           varchar(300) NOT NULL,
  original_title  varchar(300),
  release_year    smallint     CHECK (release_year BETWEEN 1870 AND 2200),
  poster_path     varchar(200),
  backdrop_path   varchar(200),
  overview        text,

  -- O lado pessoal da indicação
  platform        varchar(40),
  vibe            varchar(20)  NOT NULL CHECK (vibe IN (
                    'rir', 'chorar', 'quentinho', 'tensao',
                    'pensar', 'nostalgia', 'pipoca', 'romance'
                  )),
  dedication      varchar(500) NOT NULL CHECK (length(btrim(dedication)) > 0),

  status          varchar(10)  NOT NULL DEFAULT 'to_watch'
                               CHECK (status IN ('to_watch', 'watched')),
  created_at      timestamptz  NOT NULL DEFAULT now(),
  watched_at      timestamptz,

  -- Sessão marcada ("vamos ver sexta às 21h?")
  session_at           timestamptz,
  session_by           uuid,
  session_confirmed_at timestamptz,

  CONSTRAINT movies_from_member_fk FOREIGN KEY (from_member_id, room_id)
    REFERENCES members (id, room_id) ON DELETE CASCADE,
  CONSTRAINT movies_to_member_fk   FOREIGN KEY (to_member_id, room_id)
    REFERENCES members (id, room_id) ON DELETE CASCADE,
  CONSTRAINT movies_session_by_fk  FOREIGN KEY (session_by, room_id)
    REFERENCES members (id, room_id) ON DELETE CASCADE,
  CONSTRAINT movies_session_chk    CHECK (session_at IS NOT NULL OR (session_by IS NULL AND session_confirmed_at IS NULL)),
  CONSTRAINT movies_not_self_chk   CHECK (from_member_id <> to_member_id),
  CONSTRAINT movies_watched_chk    CHECK ((status = 'watched') = (watched_at IS NOT NULL)),
  -- A mesma pessoa não recebe o mesmo título duas vezes
  CONSTRAINT movies_unique_pick    UNIQUE (room_id, to_member_id, media_type, tmdb_id),
  CONSTRAINT movies_ticket_key     UNIQUE (room_id, ticket_no),
  CONSTRAINT movies_id_room_key    UNIQUE (id, room_id)
);

-- Listas da sala filtradas por status (Para Você / Minhas Indicações / Passaporte)
CREATE INDEX IF NOT EXISTS movies_room_status_idx
  ON movies (room_id, status, created_at DESC);
-- Índices nas FKs para deletes em cascata e filtros por pessoa
CREATE INDEX IF NOT EXISTS movies_from_member_idx ON movies (from_member_id);
CREATE INDEX IF NOT EXISTS movies_to_member_idx   ON movies (to_member_id);
CREATE INDEX IF NOT EXISTS movies_session_idx
  ON movies (room_id, session_at) WHERE session_at IS NOT NULL;

-- ---------------------------------------------------------------------
-- reviews (o "ritual do assistido"; uma por pessoa por título)
-- ---------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS reviews (
  id          uuid          PRIMARY KEY DEFAULT gen_random_uuid(),
  movie_id    uuid          NOT NULL,
  room_id     uuid          NOT NULL,
  member_id   uuid          NOT NULL,
  reactions   text[]        NOT NULL DEFAULT '{}'
                            CHECK (cardinality(reactions) <= 3),
  rating      smallint      NOT NULL CHECK (rating BETWEEN 1 AND 5),
  message     varchar(1000),
  created_at  timestamptz   NOT NULL DEFAULT now(),
  updated_at  timestamptz   NOT NULL DEFAULT now(),

  CONSTRAINT reviews_movie_fk  FOREIGN KEY (movie_id, room_id)
    REFERENCES movies (id, room_id) ON DELETE CASCADE,
  CONSTRAINT reviews_member_fk FOREIGN KEY (member_id, room_id)
    REFERENCES members (id, room_id) ON DELETE CASCADE,
  CONSTRAINT reviews_one_per_member UNIQUE (movie_id, member_id)
);

CREATE INDEX IF NOT EXISTS reviews_member_idx ON reviews (member_id);
CREATE INDEX IF NOT EXISTS reviews_room_idx   ON reviews (room_id);

-- ---------------------------------------------------------------------
-- events (histórico da sala)
-- ---------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS events (
  id          bigint       GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  room_id     uuid         NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
  actor_id    uuid         NOT NULL,
  movie_id    uuid,
  type        varchar(20)  NOT NULL CHECK (type IN (
                'recommend', 'review', 'mood', 'nudge',
                'session', 'session_ok', 'session_cancel'
              )),
  data        jsonb        NOT NULL DEFAULT '{}'::jsonb,
  created_at  timestamptz  NOT NULL DEFAULT now(),
  CONSTRAINT events_actor_fk FOREIGN KEY (actor_id, room_id)
    REFERENCES members (id, room_id) ON DELETE CASCADE,
  CONSTRAINT events_movie_fk FOREIGN KEY (movie_id, room_id)
    REFERENCES movies (id, room_id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS events_room_idx  ON events (room_id, id DESC);
CREATE INDEX IF NOT EXISTS events_movie_idx ON events (movie_id, type, created_at DESC);
CREATE INDEX IF NOT EXISTS events_actor_idx ON events (actor_id);

-- ---------------------------------------------------------------------
-- push_subscriptions (Web Push)
-- ---------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS push_subscriptions (
  id          uuid          PRIMARY KEY DEFAULT gen_random_uuid(),
  member_id   uuid          NOT NULL REFERENCES members(id) ON DELETE CASCADE,
  endpoint    text          NOT NULL UNIQUE CHECK (endpoint ~ '^https://'),
  p256dh      varchar(200)  NOT NULL,
  auth        varchar(100)  NOT NULL,
  created_at  timestamptz   NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS push_subscriptions_member_idx ON push_subscriptions (member_id);

COMMIT;
