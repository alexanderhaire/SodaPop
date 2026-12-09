export const version = 1;
export const name = "init";

export const sql = /* sql */ `
-- ---------------------------------------------------------------------------
-- People
-- ---------------------------------------------------------------------------
CREATE TABLE users (
  id                    UUID PRIMARY KEY,
  email                 TEXT NOT NULL UNIQUE,
  password_hash         TEXT NOT NULL,
  full_name             TEXT NOT NULL,
  role                  TEXT NOT NULL DEFAULT 'member' CHECK (role IN ('member', 'admin')),
  country               TEXT,
  region                TEXT,
  phone                 TEXT,
  kyc_status            TEXT NOT NULL DEFAULT 'not_started'
                          CHECK (kyc_status IN ('not_started', 'pending', 'verified', 'rejected')),
  accreditation_status  TEXT NOT NULL DEFAULT 'not_provided'
                          CHECK (accreditation_status IN ('not_provided', 'self_certified', 'verified')),
  created_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at            TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE sessions (
  id            UUID PRIMARY KEY,
  user_id       UUID NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  token_hash    TEXT NOT NULL UNIQUE,
  user_agent    TEXT,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at    TIMESTAMPTZ NOT NULL
);
CREATE INDEX sessions_user_idx ON sessions (user_id);

-- ---------------------------------------------------------------------------
-- Stables and horses
-- ---------------------------------------------------------------------------
CREATE TABLE stables (
  id                   UUID PRIMARY KEY,
  owner_user_id        UUID NOT NULL REFERENCES users (id),
  slug                 TEXT NOT NULL UNIQUE,
  name                 TEXT NOT NULL,
  location             TEXT,
  about                TEXT,
  license_info         TEXT,
  silks                JSONB NOT NULL,
  verification_status  TEXT NOT NULL DEFAULT 'unverified'
                         CHECK (verification_status IN ('unverified', 'pending', 'verified')),
  created_at           TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at           TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX stables_owner_idx ON stables (owner_user_id);

CREATE TABLE horses (
  id                    UUID PRIMARY KEY,
  stable_id             UUID NOT NULL REFERENCES stables (id),
  slug                  TEXT NOT NULL UNIQUE,
  name                  TEXT NOT NULL,
  breed                 TEXT NOT NULL,
  sex                   TEXT NOT NULL,
  color                 TEXT,
  foaled_year           INTEGER NOT NULL,
  sire                  TEXT,
  dam                   TEXT,
  dam_sire              TEXT,
  registration_number   TEXT,
  trainer_name          TEXT NOT NULL,
  trainer_base          TEXT NOT NULL,
  status                TEXT NOT NULL,
  story                 TEXT NOT NULL,
  photo_url             TEXT,
  prior_starts          INTEGER NOT NULL DEFAULT 0 CHECK (prior_starts >= 0),
  prior_wins            INTEGER NOT NULL DEFAULT 0 CHECK (prior_wins >= 0),
  prior_seconds         INTEGER NOT NULL DEFAULT 0 CHECK (prior_seconds >= 0),
  prior_thirds          INTEGER NOT NULL DEFAULT 0 CHECK (prior_thirds >= 0),
  prior_earnings_cents  BIGINT NOT NULL DEFAULT 0 CHECK (prior_earnings_cents >= 0),
  created_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at            TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX horses_stable_idx ON horses (stable_id);

-- ---------------------------------------------------------------------------
-- Offerings: the sale of shares in one horse, and afterwards the co-ownership
-- that runs it.
-- ---------------------------------------------------------------------------
CREATE TABLE offerings (
  id                        UUID PRIMARY KEY,
  horse_id                  UUID NOT NULL UNIQUE REFERENCES horses (id),
  stable_id                 UUID NOT NULL REFERENCES stables (id),
  status                    TEXT NOT NULL DEFAULT 'draft'
                              CHECK (status IN ('draft', 'in_review', 'changes_requested', 'live',
                                                'active', 'wound_up', 'withdrawn')),

  -- deal terms
  structure                 TEXT NOT NULL CHECK (structure IN ('prepaid', 'pay_as_you_go')),
  valuation_cents           BIGINT NOT NULL CHECK (valuation_cents > 0),
  valuation_basis           TEXT NOT NULL,
  acquisition_cost_cents    BIGINT CHECK (acquisition_cost_cents IS NULL OR acquisition_cost_cents >= 0),
  acquisition_note          TEXT,
  units_total               INTEGER NOT NULL CHECK (units_total > 0),
  units_retained            INTEGER NOT NULL CHECK (units_retained >= 0),
  unit_price_cents          BIGINT NOT NULL CHECK (unit_price_cents > 0),
  reserve_months            INTEGER NOT NULL CHECK (reserve_months >= 0),
  monthly_cost_cents        BIGINT NOT NULL CHECK (monthly_cost_cents >= 0),
  setup_costs_cents         BIGINT NOT NULL DEFAULT 0 CHECK (setup_costs_cents >= 0),
  placement_fee_bps         INTEGER NOT NULL CHECK (placement_fee_bps BETWEEN 0 AND 1500),
  min_units_to_close        INTEGER NOT NULL DEFAULT 0 CHECK (min_units_to_close >= 0),
  max_units_per_member      INTEGER CHECK (max_units_per_member IS NULL OR max_units_per_member > 0),
  closes_on                 DATE,
  sale_carry_bps            INTEGER NOT NULL DEFAULT 0 CHECK (sale_carry_bps BETWEEN 0 AND 3000),
  perks                     TEXT,
  risk_notes                TEXT,
  jurisdiction              TEXT NOT NULL,

  -- economics inputs, stored exactly as agreed
  cost_profile              JSONB NOT NULL,
  race_terms                JSONB NOT NULL,
  purse_schedule            JSONB NOT NULL,
  racing_assumptions        JSONB NOT NULL,

  -- compliance, set at review
  securities_path           TEXT NOT NULL DEFAULT 'undetermined',
  investor_eligibility      TEXT NOT NULL DEFAULT 'all' CHECK (investor_eligibility IN ('all', 'accredited_only')),
  licensing_threshold_bps   INTEGER CHECK (licensing_threshold_bps IS NULL OR licensing_threshold_bps BETWEEN 0 AND 10000),

  -- lifecycle
  submitted_at              TIMESTAMPTZ,
  reviewed_at               TIMESTAMPTZ,
  reviewed_by               UUID REFERENCES users (id),
  review_notes              TEXT,
  went_live_at              TIMESTAMPTZ,
  closed_at                 TIMESTAMPTZ,
  closing_statement         JSONB,
  wound_up_at               TIMESTAMPTZ,
  wind_up                   JSONB,
  created_at                TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at                TIMESTAMPTZ NOT NULL DEFAULT now(),

  CHECK (units_retained < units_total)
);
CREATE INDEX offerings_status_idx ON offerings (status);
CREATE INDEX offerings_stable_idx ON offerings (stable_id);

CREATE TABLE offering_documents (
  id            UUID PRIMARY KEY,
  offering_id   UUID NOT NULL REFERENCES offerings (id) ON DELETE CASCADE,
  kind          TEXT NOT NULL,
  title         TEXT NOT NULL,
  url           TEXT NOT NULL,
  visibility    TEXT NOT NULL CHECK (visibility IN ('public', 'owners')),
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX offering_documents_offering_idx ON offering_documents (offering_id);

-- A member's commitment to buy shares. "reserved" holds the shares; "funded"
-- means the money has arrived and the shares are theirs.
CREATE TABLE subscriptions (
  id                 UUID PRIMARY KEY,
  offering_id        UUID NOT NULL REFERENCES offerings (id),
  user_id            UUID NOT NULL REFERENCES users (id),
  units              INTEGER NOT NULL CHECK (units > 0),
  unit_price_cents   BIGINT NOT NULL CHECK (unit_price_cents > 0),
  total_cents        BIGINT NOT NULL CHECK (total_cents > 0),
  status             TEXT NOT NULL CHECK (status IN ('reserved', 'funded', 'cancelled', 'refunded')),
  acknowledgements   JSONB NOT NULL,
  payment_method     TEXT,
  payment_reference  TEXT,
  cancelled_reason   TEXT,
  created_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  funded_at          TIMESTAMPTZ,
  cancelled_at       TIMESTAMPTZ
);
CREATE INDEX subscriptions_offering_idx ON subscriptions (offering_id, status);
CREATE INDEX subscriptions_user_idx ON subscriptions (user_id);

-- Who owns how many shares. Rows for the listing stable's own shares are
-- flagged is_stable.
CREATE TABLE holdings (
  offering_id   UUID NOT NULL REFERENCES offerings (id),
  user_id       UUID NOT NULL REFERENCES users (id),
  units         INTEGER NOT NULL CHECK (units >= 0),
  is_stable     BOOLEAN NOT NULL DEFAULT FALSE,
  acquired_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (offering_id, user_id)
);
CREATE INDEX holdings_user_idx ON holdings (user_id);

-- ---------------------------------------------------------------------------
-- Racing and money
-- ---------------------------------------------------------------------------
CREATE TABLE races (
  id                  UUID PRIMARY KEY,
  offering_id         UUID NOT NULL REFERENCES offerings (id),
  race_date           DATE NOT NULL,
  track               TEXT NOT NULL,
  race_name           TEXT,
  race_class          TEXT NOT NULL,
  surface             TEXT,
  distance            TEXT,
  purse_cents         BIGINT NOT NULL CHECK (purse_cents >= 0),
  field_size          INTEGER NOT NULL CHECK (field_size > 0),
  finish_position     INTEGER CHECK (finish_position IS NULL OR finish_position > 0),
  dead_heat_count     INTEGER NOT NULL DEFAULT 1 CHECK (dead_heat_count > 0),
  jockey_name         TEXT,
  gross_purse_cents   BIGINT NOT NULL CHECK (gross_purse_cents >= 0),
  deductions_cents    BIGINT NOT NULL CHECK (deductions_cents >= 0),
  settlement          JSONB NOT NULL,
  notes               TEXT,
  voided_at           TIMESTAMPTZ,
  created_by          UUID NOT NULL REFERENCES users (id),
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX races_offering_idx ON races (offering_id, race_date);

CREATE TABLE distributions (
  id            UUID PRIMARY KEY,
  offering_id   UUID NOT NULL REFERENCES offerings (id),
  declared_on   DATE NOT NULL,
  kind          TEXT NOT NULL CHECK (kind IN ('earnings', 'final')),
  total_cents   BIGINT NOT NULL CHECK (total_cents > 0),
  memo          TEXT NOT NULL,
  status        TEXT NOT NULL CHECK (status IN ('declared', 'paid', 'cancelled')),
  created_by    UUID NOT NULL REFERENCES users (id),
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX distributions_offering_idx ON distributions (offering_id);

CREATE TABLE distribution_lines (
  id                 UUID PRIMARY KEY,
  distribution_id    UUID NOT NULL REFERENCES distributions (id) ON DELETE CASCADE,
  user_id            UUID NOT NULL REFERENCES users (id),
  units              INTEGER NOT NULL CHECK (units > 0),
  amount_cents       BIGINT NOT NULL CHECK (amount_cents >= 0),
  status             TEXT NOT NULL CHECK (status IN ('pending', 'paid', 'cancelled')),
  paid_at            TIMESTAMPTZ,
  payment_reference  TEXT
);
CREATE INDEX distribution_lines_distribution_idx ON distribution_lines (distribution_id);
CREATE INDEX distribution_lines_user_idx ON distribution_lines (user_id);

CREATE TABLE capital_calls (
  id            UUID PRIMARY KEY,
  offering_id   UUID NOT NULL REFERENCES offerings (id),
  called_on     DATE NOT NULL,
  due_on        DATE NOT NULL,
  total_cents   BIGINT NOT NULL CHECK (total_cents > 0),
  purpose       TEXT NOT NULL,
  status        TEXT NOT NULL CHECK (status IN ('open', 'settled', 'cancelled')),
  created_by    UUID NOT NULL REFERENCES users (id),
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX capital_calls_offering_idx ON capital_calls (offering_id);

CREATE TABLE capital_call_lines (
  id                 UUID PRIMARY KEY,
  capital_call_id    UUID NOT NULL REFERENCES capital_calls (id) ON DELETE CASCADE,
  user_id            UUID NOT NULL REFERENCES users (id),
  units              INTEGER NOT NULL CHECK (units > 0),
  amount_cents       BIGINT NOT NULL CHECK (amount_cents >= 0),
  status             TEXT NOT NULL CHECK (status IN ('due', 'paid', 'waived', 'cancelled')),
  paid_at            TIMESTAMPTZ,
  payment_reference  TEXT
);
CREATE INDEX capital_call_lines_call_idx ON capital_call_lines (capital_call_id);
CREATE INDEX capital_call_lines_user_idx ON capital_call_lines (user_id);

-- The horse's operating account. Append-only: mistakes are corrected with a
-- reversing entry, never by editing history.
CREATE TABLE ledger_entries (
  id                  UUID PRIMARY KEY,
  -- Posting order. Entries written in one transaction share a created_at.
  seq                 BIGINT GENERATED ALWAYS AS IDENTITY,
  offering_id         UUID NOT NULL REFERENCES offerings (id),
  entry_date          DATE NOT NULL,
  category            TEXT NOT NULL,
  amount_cents        BIGINT NOT NULL CHECK (amount_cents <> 0),
  memo                TEXT NOT NULL,
  payee               TEXT,
  race_id             UUID REFERENCES races (id),
  distribution_id     UUID REFERENCES distributions (id),
  capital_call_id     UUID REFERENCES capital_calls (id),
  reverses_entry_id   UUID UNIQUE REFERENCES ledger_entries (id),
  document_url        TEXT,
  created_by          UUID NOT NULL REFERENCES users (id),
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX ledger_entries_offering_idx ON ledger_entries (offering_id, entry_date);

CREATE FUNCTION ledger_entries_are_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'ledger entries cannot be changed or deleted; post a reversing entry instead';
END
$$;

CREATE TRIGGER ledger_entries_immutable
  BEFORE UPDATE OR DELETE ON ledger_entries
  FOR EACH ROW EXECUTE FUNCTION ledger_entries_are_immutable();

-- ---------------------------------------------------------------------------
-- Communication and audit
-- ---------------------------------------------------------------------------
CREATE TABLE updates (
  id               UUID PRIMARY KEY,
  offering_id      UUID NOT NULL REFERENCES offerings (id) ON DELETE CASCADE,
  author_user_id   UUID NOT NULL REFERENCES users (id),
  kind             TEXT NOT NULL,
  title            TEXT NOT NULL,
  body             TEXT NOT NULL,
  visibility       TEXT NOT NULL CHECK (visibility IN ('public', 'owners')),
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX updates_offering_idx ON updates (offering_id, created_at);

CREATE TABLE audit_log (
  id              UUID PRIMARY KEY,
  seq             BIGINT GENERATED ALWAYS AS IDENTITY,
  actor_user_id   UUID REFERENCES users (id),
  action          TEXT NOT NULL,
  entity          TEXT NOT NULL,
  entity_id       TEXT,
  detail          JSONB,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX audit_log_created_idx ON audit_log (created_at);

CREATE TABLE platform_state (
  key     TEXT PRIMARY KEY,
  value   JSONB NOT NULL
);
`;
