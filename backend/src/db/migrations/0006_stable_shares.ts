export const version = 6;
export const name = "stable_shares";
export const sql = /* sql */ `
-- ---------------------------------------------------------------------------
-- Shares in a stable
--
-- A stable keeps part of each horse it lists. Here it can sell shares in
-- itself, by invitation only, so members own part of all its horses through
-- the stable. Once the shares are issued the stable has an account of its own:
-- the money members paid in, its part of each horse's payouts and calls, the
-- fees it takes from its horses, its own fee, and payouts and calls to its
-- owners. The account is append-only, like a horse's.
-- ---------------------------------------------------------------------------
CREATE TABLE stable_funds (
  id                    UUID PRIMARY KEY,
  stable_id             UUID NOT NULL REFERENCES stables (id),
  status                TEXT NOT NULL DEFAULT 'draft'
                          CHECK (status IN ('draft', 'in_review', 'changes_requested', 'live', 'active', 'withdrawn')),
  units_total           INTEGER NOT NULL CHECK (units_total > 0),
  units_retained        INTEGER NOT NULL CHECK (units_retained >= 0),
  unit_price_cents      BIGINT NOT NULL CHECK (unit_price_cents > 0),
  fee_bps               INTEGER NOT NULL CHECK (fee_bps BETWEEN 0 AND 500),
  price_basis           TEXT NOT NULL,
  use_of_money          TEXT NOT NULL,
  min_units_to_close    INTEGER NOT NULL DEFAULT 0 CHECK (min_units_to_close >= 0),
  max_units_per_member  INTEGER CHECK (max_units_per_member IS NULL OR max_units_per_member > 0),
  closes_on             DATE,
  risk_notes            TEXT,
  securities_path       TEXT NOT NULL DEFAULT 'undetermined',
  investor_eligibility  TEXT NOT NULL DEFAULT 'all' CHECK (investor_eligibility IN ('all', 'accredited_only')),
  invite_code           TEXT UNIQUE,
  submitted_at          TIMESTAMPTZ,
  reviewed_at           TIMESTAMPTZ,
  reviewed_by           UUID REFERENCES users (id),
  review_notes          TEXT,
  went_live_at          TIMESTAMPTZ,
  closed_at             TIMESTAMPTZ,
  closing_statement     JSONB,
  withdrawn_at          TIMESTAMPTZ,
  withdrawn_reason      TEXT,
  created_by            UUID NOT NULL REFERENCES users (id),
  created_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (units_retained < units_total),
  CHECK (min_units_to_close <= units_total - units_retained),
  CHECK (status <> 'active' OR (closed_at IS NOT NULL AND closing_statement IS NOT NULL))
);
-- One offering of shares per stable, unless an earlier one was withdrawn.
CREATE UNIQUE INDEX stable_funds_one_per_stable_idx ON stable_funds (stable_id) WHERE status <> 'withdrawn';

CREATE TABLE stable_fund_invites (
  fund_id      UUID NOT NULL REFERENCES stable_funds (id),
  user_id      UUID NOT NULL REFERENCES users (id),
  accepted_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (fund_id, user_id)
);
CREATE INDEX stable_fund_invites_user_idx ON stable_fund_invites (user_id);

CREATE TABLE stable_fund_reservations (
  id                 UUID PRIMARY KEY,
  fund_id            UUID NOT NULL REFERENCES stable_funds (id),
  user_id            UUID NOT NULL REFERENCES users (id),
  units              INTEGER NOT NULL CHECK (units > 0),
  unit_price_cents   BIGINT NOT NULL CHECK (unit_price_cents > 0),
  total_cents        BIGINT NOT NULL CHECK (total_cents > 0),
  status             TEXT NOT NULL CHECK (status IN ('reserved', 'funded', 'cancelled', 'refunded')),
  acknowledgements   JSONB NOT NULL,
  payment_reference  TEXT,
  cancelled_reason   TEXT,
  created_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  funded_at          TIMESTAMPTZ,
  cancelled_at       TIMESTAMPTZ
);
CREATE INDEX stable_fund_reservations_fund_idx ON stable_fund_reservations (fund_id, status);
CREATE INDEX stable_fund_reservations_user_idx ON stable_fund_reservations (user_id);

CREATE TABLE stable_fund_holdings (
  fund_id       UUID NOT NULL REFERENCES stable_funds (id),
  user_id       UUID NOT NULL REFERENCES users (id),
  units         INTEGER NOT NULL CHECK (units > 0),
  is_principal  BOOLEAN NOT NULL DEFAULT FALSE,
  acquired_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (fund_id, user_id)
);
CREATE INDEX stable_fund_holdings_user_idx ON stable_fund_holdings (user_id);

CREATE TABLE stable_fund_payouts (
  id            UUID PRIMARY KEY,
  fund_id       UUID NOT NULL REFERENCES stable_funds (id),
  declared_on   DATE NOT NULL,
  total_cents   BIGINT NOT NULL CHECK (total_cents > 0),
  memo          TEXT NOT NULL,
  status        TEXT NOT NULL CHECK (status IN ('declared', 'paid', 'cancelled')),
  created_by    UUID NOT NULL REFERENCES users (id),
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX stable_fund_payouts_fund_idx ON stable_fund_payouts (fund_id);

CREATE TABLE stable_fund_payout_lines (
  id                 UUID PRIMARY KEY,
  payout_id          UUID NOT NULL REFERENCES stable_fund_payouts (id),
  user_id            UUID NOT NULL REFERENCES users (id),
  units              INTEGER NOT NULL CHECK (units > 0),
  amount_cents       BIGINT NOT NULL CHECK (amount_cents > 0),
  status             TEXT NOT NULL CHECK (status IN ('pending', 'paid', 'cancelled')),
  paid_at            TIMESTAMPTZ,
  payment_reference  TEXT
);
CREATE INDEX stable_fund_payout_lines_payout_idx ON stable_fund_payout_lines (payout_id);
CREATE INDEX stable_fund_payout_lines_user_idx ON stable_fund_payout_lines (user_id);

CREATE TABLE stable_fund_calls (
  id            UUID PRIMARY KEY,
  fund_id       UUID NOT NULL REFERENCES stable_funds (id),
  called_on     DATE NOT NULL,
  due_on        DATE NOT NULL,
  total_cents   BIGINT NOT NULL CHECK (total_cents > 0),
  purpose       TEXT NOT NULL,
  status        TEXT NOT NULL CHECK (status IN ('open', 'settled', 'cancelled')),
  created_by    UUID NOT NULL REFERENCES users (id),
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (due_on >= called_on)
);
CREATE INDEX stable_fund_calls_fund_idx ON stable_fund_calls (fund_id);
-- One open call at a time.
CREATE UNIQUE INDEX stable_fund_calls_one_open_idx ON stable_fund_calls (fund_id) WHERE status = 'open';

CREATE TABLE stable_fund_call_lines (
  id                 UUID PRIMARY KEY,
  call_id            UUID NOT NULL REFERENCES stable_fund_calls (id),
  user_id            UUID NOT NULL REFERENCES users (id),
  units              INTEGER NOT NULL CHECK (units > 0),
  amount_cents       BIGINT NOT NULL CHECK (amount_cents > 0),
  status             TEXT NOT NULL CHECK (status IN ('due', 'paid', 'waived', 'cancelled')),
  paid_at            TIMESTAMPTZ,
  payment_reference  TEXT
);
CREATE INDEX stable_fund_call_lines_call_idx ON stable_fund_call_lines (call_id);
CREATE INDEX stable_fund_call_lines_user_idx ON stable_fund_call_lines (user_id);

CREATE TABLE stable_fund_entries (
  id                    UUID PRIMARY KEY,
  seq                   BIGINT GENERATED ALWAYS AS IDENTITY,
  fund_id               UUID NOT NULL REFERENCES stable_funds (id),
  entry_date            DATE NOT NULL,
  category              TEXT NOT NULL CHECK (category IN ('paid_in', 'horse_payout', 'horse_fee', 'member_call',
                                                          'other_income', 'horse_call', 'stable_fee', 'stable_cost',
                                                          'payout')),
  amount_cents          BIGINT NOT NULL CHECK (amount_cents <> 0),
  memo                  TEXT NOT NULL,
  -- The horse the money came from or went to, and the record it mirrors there.
  offering_id           UUID REFERENCES offerings (id),
  horse_entry_id        UUID UNIQUE REFERENCES ledger_entries (id),
  distribution_line_id  UUID UNIQUE REFERENCES distribution_lines (id),
  call_line_id          UUID UNIQUE REFERENCES capital_call_lines (id),
  payout_id             UUID REFERENCES stable_fund_payouts (id),
  member_call_id        UUID REFERENCES stable_fund_calls (id),
  -- The month a fee entry charges, as YYYY-MM.
  fee_month             TEXT CHECK (fee_month IS NULL OR fee_month ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'),
  reverses_entry_id     UUID UNIQUE REFERENCES stable_fund_entries (id),
  created_by            UUID REFERENCES users (id),
  created_at            TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX stable_fund_entries_fund_idx ON stable_fund_entries (fund_id, entry_date);
CREATE TRIGGER stable_fund_entries_immutable
  BEFORE UPDATE OR DELETE ON stable_fund_entries
  FOR EACH ROW EXECUTE FUNCTION ledger_entries_are_immutable();
`;
