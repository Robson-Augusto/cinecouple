-- =====================================================================
--  CineCouple · Migração 002 (v2)
--  Para quem JÁ rodou o schema.sql da v1. Não apaga nada; pode rodar
--  mais de uma vez sem erro. Banco novo? Use só o db/schema.sql.
--
--  Adiciona:
--    · sessões marcadas ("vamos ver sexta às 21h?")
--    · events: o histórico da sala que alimenta o sininho e as notificações
--    · push_subscriptions: aparelhos que aceitaram notificações
-- =====================================================================

BEGIN;

-- Até qual evento cada pessoa já viu (para o contador do sininho)
ALTER TABLE members
  ADD COLUMN IF NOT EXISTS last_seen_event_id bigint NOT NULL DEFAULT 0;

-- Sessão marcada em cada indicação
ALTER TABLE movies
  ADD COLUMN IF NOT EXISTS session_at           timestamptz,
  ADD COLUMN IF NOT EXISTS session_by           uuid,
  ADD COLUMN IF NOT EXISTS session_confirmed_at timestamptz;

DO $$
BEGIN
  ALTER TABLE movies ADD CONSTRAINT movies_session_by_fk
    FOREIGN KEY (session_by, room_id) REFERENCES members (id, room_id) ON DELETE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$
BEGIN
  ALTER TABLE movies ADD CONSTRAINT movies_session_chk
    CHECK (session_at IS NOT NULL OR (session_by IS NULL AND session_confirmed_at IS NULL));
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

CREATE INDEX IF NOT EXISTS movies_session_idx
  ON movies (room_id, session_at) WHERE session_at IS NOT NULL;

-- Histórico da sala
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

-- Aparelhos inscritos para receber notificações (Web Push)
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
