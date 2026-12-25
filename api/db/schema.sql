CREATE TABLE IF NOT EXISTS players (
  id uuid PRIMARY KEY,
  device_id_hash text NOT NULL UNIQUE,
  country_code text NOT NULL DEFAULT 'Indonesia',
  is_bot boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  last_seen_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE players ADD COLUMN IF NOT EXISTS is_bot boolean NOT NULL DEFAULT false;

CREATE TABLE IF NOT EXISTS google_identities (
  google_sub text PRIMARY KEY,
  player_id uuid NOT NULL UNIQUE REFERENCES players(id) ON DELETE CASCADE,
  email text NOT NULL,
  display_name text,
  avatar_url text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS auth_sessions (
  token_hash text PRIMARY KEY,
  player_id uuid NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  last_seen_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS auth_sessions_player_expiry_idx ON auth_sessions(player_id, expires_at);

CREATE TABLE IF NOT EXISTS google_identities (
  google_sub text PRIMARY KEY,
  player_id uuid NOT NULL UNIQUE REFERENCES players(id) ON DELETE CASCADE,
  email text NOT NULL,
  display_name text,
  avatar_url text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS auth_sessions (
  token_hash text PRIMARY KEY,
  player_id uuid NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  last_seen_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS auth_sessions_player_expiry_idx ON auth_sessions(player_id, expires_at);

CREATE TABLE IF NOT EXISTS bot_devices (
  country_code text PRIMARY KEY,
  player_id uuid NOT NULL UNIQUE REFERENCES players(id) ON DELETE CASCADE,
  device_id uuid NOT NULL UNIQUE,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS player_ratings (
  player_id uuid NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  mode text NOT NULL CHECK (mode IN ('mainstream', 'arthouse', 'world', 'cinephile', 'mixed', 'deep-cuts')),
  rating integer NOT NULL DEFAULT 1200,
  games integer NOT NULL DEFAULT 0,
  wins integer NOT NULL DEFAULT 0,
  draws integer NOT NULL DEFAULT 0,
  losses integer NOT NULL DEFAULT 0,
  correct_answers integer NOT NULL DEFAULT 0,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (player_id, mode)
);

CREATE TABLE IF NOT EXISTS country_ratings (
  country_code text NOT NULL,
  mode text NOT NULL CHECK (mode IN ('mainstream', 'arthouse', 'world', 'cinephile', 'mixed', 'deep-cuts')),
  rating integer NOT NULL DEFAULT 1500,
  games integer NOT NULL DEFAULT 0,
  wins integer NOT NULL DEFAULT 0,
  draws integer NOT NULL DEFAULT 0,
  losses integer NOT NULL DEFAULT 0,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (country_code, mode)
);

ALTER TABLE country_ratings ALTER COLUMN rating SET DEFAULT 1500;
ALTER TABLE player_ratings DROP CONSTRAINT IF EXISTS player_ratings_mode_check;
ALTER TABLE player_ratings ADD CONSTRAINT player_ratings_mode_check CHECK (mode IN ('mainstream', 'arthouse', 'world', 'cinephile', 'mixed', 'deep-cuts'));
ALTER TABLE country_ratings DROP CONSTRAINT IF EXISTS country_ratings_mode_check;
ALTER TABLE country_ratings ADD CONSTRAINT country_ratings_mode_check CHECK (mode IN ('mainstream', 'arthouse', 'world', 'cinephile', 'mixed', 'deep-cuts'));

CREATE TABLE IF NOT EXISTS matches (
  id uuid PRIMARY KEY,
  mode text NOT NULL CHECK (mode IN ('mainstream', 'arthouse', 'world', 'cinephile', 'mixed', 'deep-cuts')),
  status text NOT NULL CHECK (status IN ('active', 'completed', 'abandoned')),
  player_a_id uuid NOT NULL REFERENCES players(id),
  player_b_id uuid NOT NULL REFERENCES players(id),
  country_a text NOT NULL,
  country_b text NOT NULL,
  questions jsonb NOT NULL,
  current_round integer NOT NULL DEFAULT 0,
  deadline_at timestamptz NOT NULL,
  reveal_until timestamptz,
  score_a integer NOT NULL DEFAULT 0,
  score_b integer NOT NULL DEFAULT 0,
  correct_a integer NOT NULL DEFAULT 0,
  correct_b integer NOT NULL DEFAULT 0,
  rated boolean NOT NULL DEFAULT true,
  forfeit_player_id uuid REFERENCES players(id) ON DELETE SET NULL,
  scoring_version smallint NOT NULL DEFAULT 2,
  created_at timestamptz NOT NULL DEFAULT now(),
  completed_at timestamptz,
  rating_settled boolean NOT NULL DEFAULT false,
  rating_reason text,
  version integer NOT NULL DEFAULT 1
);

ALTER TABLE matches ADD COLUMN IF NOT EXISTS correct_a integer NOT NULL DEFAULT 0;
ALTER TABLE matches ADD COLUMN IF NOT EXISTS correct_b integer NOT NULL DEFAULT 0;
ALTER TABLE matches ADD COLUMN IF NOT EXISTS rated boolean NOT NULL DEFAULT true;
ALTER TABLE matches ADD COLUMN IF NOT EXISTS forfeit_player_id uuid REFERENCES players(id) ON DELETE SET NULL;
ALTER TABLE matches ADD COLUMN IF NOT EXISTS reveal_until timestamptz;
ALTER TABLE matches ADD COLUMN IF NOT EXISTS scoring_version smallint NOT NULL DEFAULT 1;
ALTER TABLE matches ADD COLUMN IF NOT EXISTS rating_reason text;

CREATE INDEX IF NOT EXISTS matches_player_a_active_idx ON matches(player_a_id, created_at DESC) WHERE status = 'active';
CREATE INDEX IF NOT EXISTS matches_player_b_active_idx ON matches(player_b_id, created_at DESC) WHERE status = 'active';
ALTER TABLE matches DROP CONSTRAINT IF EXISTS matches_mode_check;
ALTER TABLE matches ADD CONSTRAINT matches_mode_check CHECK (mode IN ('mainstream', 'arthouse', 'world', 'cinephile', 'mixed', 'deep-cuts'));

CREATE TABLE IF NOT EXISTS match_answers (
  match_id uuid NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
  round_index integer NOT NULL,
  player_id uuid NOT NULL REFERENCES players(id),
  option_index integer NOT NULL,
  is_correct boolean NOT NULL,
  points integer NOT NULL DEFAULT 0,
  idempotency_key text NOT NULL,
  submitted_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (match_id, round_index, player_id),
  UNIQUE (player_id, idempotency_key)
);

ALTER TABLE match_answers ADD COLUMN IF NOT EXISTS points integer NOT NULL DEFAULT 0;

UPDATE match_answers SET points = 150 WHERE points = 0 AND is_correct;
UPDATE matches AS m SET
  correct_a = (SELECT count(*) FROM match_answers a WHERE a.match_id = m.id AND a.player_id = m.player_a_id AND a.is_correct),
  correct_b = (SELECT count(*) FROM match_answers a WHERE a.match_id = m.id AND a.player_id = m.player_b_id AND a.is_correct),
  score_a = score_a * 150,
  score_b = score_b * 150,
  scoring_version = 2
WHERE scoring_version = 1;
ALTER TABLE matches ALTER COLUMN scoring_version SET DEFAULT 2;

CREATE TABLE IF NOT EXISTS rating_events (
  match_id uuid NOT NULL REFERENCES matches(id),
  scope text NOT NULL CHECK (scope IN ('player', 'country')),
  subject_id text NOT NULL,
  mode text NOT NULL,
  before_rating integer NOT NULL,
  after_rating integer NOT NULL,
  delta integer NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (match_id, scope, subject_id)
);

-- Bots call the API from the server itself and used to be moved to the fallback country.
UPDATE players AS p SET country_code = b.country_code
FROM bot_devices b
WHERE b.player_id = p.id AND p.is_bot AND p.country_code IS DISTINCT FROM b.country_code;

-- Public player and country statistics.
CREATE INDEX IF NOT EXISTS matches_player_a_completed_idx ON matches(player_a_id, completed_at DESC, id DESC) WHERE status = 'completed';
CREATE INDEX IF NOT EXISTS matches_player_b_completed_idx ON matches(player_b_id, completed_at DESC, id DESC) WHERE status = 'completed';
CREATE INDEX IF NOT EXISTS matches_country_a_completed_idx ON matches(country_a, completed_at DESC, id DESC) WHERE status = 'completed' AND rated AND country_a <> country_b;
CREATE INDEX IF NOT EXISTS matches_country_b_completed_idx ON matches(country_b, completed_at DESC, id DESC) WHERE status = 'completed' AND rated AND country_a <> country_b;
CREATE INDEX IF NOT EXISTS player_ratings_ranked_idx ON player_ratings(mode, rating DESC, player_id DESC) WHERE games >= 5;
CREATE INDEX IF NOT EXISTS players_human_country_idx ON players(country_code) WHERE NOT is_bot;
CREATE INDEX IF NOT EXISTS rating_events_subject_idx ON rating_events(subject_id, mode, created_at DESC);

-- Chosen by signed-in players and shown publicly in place of the generated handle.
ALTER TABLE players ADD COLUMN IF NOT EXISTS username text;
ALTER TABLE players ADD COLUMN IF NOT EXISTS username_changed_at timestamptz;
CREATE UNIQUE INDEX IF NOT EXISTS players_username_idx ON players (lower(username));
