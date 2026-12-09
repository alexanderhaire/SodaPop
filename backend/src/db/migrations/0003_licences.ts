export const version = 3;
export const name = "licences";

export const sql = /* sql */ `
-- ---------------------------------------------------------------------------
-- Owner's licences
--
-- A member works through an authority's steps here, then enters the licence
-- (or HISA registration) number. SodaPop staff check it against the
-- authority's records. A checked licence that has not expired lets the member
-- hold more of a horse than its usual per-member limit, up to the limit the
-- stable set for licensed owners.
-- ---------------------------------------------------------------------------
CREATE TABLE owner_licences (
  id              UUID PRIMARY KEY,
  user_id         UUID NOT NULL REFERENCES users (id),
  authority       TEXT NOT NULL,
  status          TEXT NOT NULL DEFAULT 'in_progress'
                    CHECK (status IN ('in_progress', 'submitted', 'verified', 'rejected')),
  steps_done      JSONB NOT NULL DEFAULT '[]',
  help_requested  BOOLEAN NOT NULL DEFAULT FALSE,
  licence_number  TEXT,
  expires_on      DATE,
  submitted_at    TIMESTAMPTZ,
  reviewed_at     TIMESTAMPTZ,
  reviewed_by     UUID REFERENCES users (id),
  review_note     TEXT,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (user_id, authority)
);
CREATE INDEX owner_licences_status_idx ON owner_licences (status);

ALTER TABLE offerings
  ADD COLUMN licensed_max_units_per_member INTEGER
    CHECK (licensed_max_units_per_member IS NULL OR licensed_max_units_per_member > 0);
`;
