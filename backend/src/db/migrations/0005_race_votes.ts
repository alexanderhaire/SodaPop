export const version = 5;
export const name = "race_votes";

export const sql = /* sql */ `
-- ---------------------------------------------------------------------------
-- Owners' votes on the horse's next race
--
-- The stable puts forward two to six races the horse is eligible for and fit
-- to run in, and marks the trainer's pick. Owners vote with the shares they
-- held when the vote opened (the roll); the stable's own shares do not vote.
-- Nobody sees the count until the vote closes. The result is then posted as
-- news for everyone at the same moment, by SodaPop rather than the stable,
-- which is why an update may now have no author.
-- ---------------------------------------------------------------------------
ALTER TABLE updates ALTER COLUMN author_user_id DROP NOT NULL;

CREATE TABLE race_votes (
  id                   UUID PRIMARY KEY,
  offering_id          UUID NOT NULL REFERENCES offerings (id) ON DELETE CASCADE,
  status               TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'closed', 'called_off')),
  note                 TEXT,
  opened_by_user_id    UUID NOT NULL REFERENCES users (id),
  opened_at            TIMESTAMPTZ NOT NULL,
  closes_at            TIMESTAMPTZ NOT NULL CHECK (closes_at > opened_at),
  shares_eligible      INTEGER NOT NULL CHECK (shares_eligible > 0),
  people_eligible      INTEGER NOT NULL CHECK (people_eligible > 0),
  closed_at            TIMESTAMPTZ,
  winner_option_id     UUID,
  decided_by           TEXT CHECK (decided_by IN ('votes', 'tie', 'no_votes')),
  stop_reason          TEXT,
  stopped_at           TIMESTAMPTZ,
  stopped_by_user_id   UUID REFERENCES users (id),
  CHECK ((status = 'closed') = (closed_at IS NOT NULL AND winner_option_id IS NOT NULL AND decided_by IS NOT NULL)),
  CHECK ((status = 'called_off') <= (stop_reason IS NOT NULL)),
  CHECK ((stop_reason IS NULL) = (stopped_at IS NULL))
);

-- One open vote per horse at a time.
CREATE UNIQUE INDEX race_votes_one_open_idx ON race_votes (offering_id) WHERE status = 'open';
CREATE INDEX race_votes_due_idx ON race_votes (closes_at) WHERE status = 'open';
CREATE INDEX race_votes_offering_idx ON race_votes (offering_id, opened_at DESC);

CREATE TABLE race_vote_options (
  id                    UUID PRIMARY KEY,
  vote_id               UUID NOT NULL REFERENCES race_votes (id) ON DELETE CASCADE,
  position              INTEGER NOT NULL CHECK (position >= 0),
  is_trainer_pick       BOOLEAN NOT NULL DEFAULT FALSE,
  race_date             DATE NOT NULL,
  track                 TEXT NOT NULL,
  race_number           INTEGER CHECK (race_number BETWEEN 1 AND 20),
  race_name             TEXT,
  race_class            TEXT NOT NULL,
  surface               TEXT NOT NULL CHECK (surface IN ('dirt', 'turf', 'synthetic')),
  distance              TEXT NOT NULL,
  purse_cents           BIGINT NOT NULL CHECK (purse_cents > 0),
  claiming_price_cents  BIGINT CHECK (claiming_price_cents > 0),
  conditions            TEXT,
  UNIQUE (vote_id, position),
  UNIQUE (vote_id, id)
);
CREATE UNIQUE INDEX race_vote_options_one_pick_idx ON race_vote_options (vote_id) WHERE is_trainer_pick;

ALTER TABLE race_votes
  ADD CONSTRAINT race_votes_winner_fk FOREIGN KEY (id, winner_option_id) REFERENCES race_vote_options (vote_id, id);

-- Who may vote, and with how many shares: owners' holdings when the vote opened.
CREATE TABLE race_vote_rolls (
  vote_id   UUID NOT NULL REFERENCES race_votes (id) ON DELETE CASCADE,
  user_id   UUID NOT NULL REFERENCES users (id),
  units     INTEGER NOT NULL CHECK (units > 0),
  PRIMARY KEY (vote_id, user_id)
);

-- One ballot per owner, which they can change until the vote closes.
CREATE TABLE race_vote_ballots (
  vote_id    UUID NOT NULL,
  user_id    UUID NOT NULL,
  option_id  UUID NOT NULL,
  cast_at    TIMESTAMPTZ NOT NULL,
  PRIMARY KEY (vote_id, user_id),
  FOREIGN KEY (vote_id, user_id) REFERENCES race_vote_rolls (vote_id, user_id) ON DELETE CASCADE,
  FOREIGN KEY (vote_id, option_id) REFERENCES race_vote_options (vote_id, id) ON DELETE CASCADE
);
`;
