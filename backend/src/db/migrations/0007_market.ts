export const version = 7;
export const name = "market";
export const sql = /* sql */ `
-- ---------------------------------------------------------------------------
-- The price a claiming race puts on a horse
--
-- In a claiming race anyone with a licence may buy the horse for the stated
-- price. The value on the books counts the horse at the last such price.
-- ---------------------------------------------------------------------------
ALTER TABLE races ADD COLUMN claiming_price_cents BIGINT CHECK (claiming_price_cents > 0);

-- ---------------------------------------------------------------------------
-- The practice market
--
-- Members buy and sell shares in a racing horse with each other, matched by
-- price and then by time. A limit order waits in the book for its price; a
-- market order trades at once within a band of the best price, and what does
-- not trade is cancelled (its limit_price_cents holds that band). It runs only on a site holding
-- sample data: shares are securities, and a real market in them belongs to a
-- registered broker-dealer's trading system (docs/company-plan.md, section 12).
-- A trade moves shares between members in the cap table; no money moves.
-- ---------------------------------------------------------------------------
CREATE TABLE market_orders (
  id                 UUID PRIMARY KEY,
  seq                BIGINT GENERATED ALWAYS AS IDENTITY,
  offering_id        UUID NOT NULL REFERENCES offerings (id),
  user_id            UUID NOT NULL REFERENCES users (id),
  side               TEXT NOT NULL CHECK (side IN ('buy', 'sell')),
  type               TEXT NOT NULL DEFAULT 'limit' CHECK (type IN ('limit', 'market')),
  limit_price_cents  BIGINT NOT NULL CHECK (limit_price_cents > 0),
  units              INTEGER NOT NULL CHECK (units > 0),
  units_filled       INTEGER NOT NULL DEFAULT 0,
  status             TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'filled', 'cancelled')),
  source             TEXT NOT NULL CHECK (source IN ('web', 'mcp', 'api')),
  created_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  closed_at          TIMESTAMPTZ,
  cancel_reason      TEXT,
  CHECK (units_filled BETWEEN 0 AND units),
  CHECK ((status = 'filled') = (units_filled = units)),
  CHECK ((status = 'open') = (closed_at IS NULL))
);
CREATE INDEX market_orders_book_idx ON market_orders (offering_id, side, limit_price_cents, seq) WHERE status = 'open';
CREATE INDEX market_orders_user_idx ON market_orders (user_id, created_at DESC);

CREATE TABLE market_trades (
  id                 UUID PRIMARY KEY,
  seq                BIGINT GENERATED ALWAYS AS IDENTITY,
  offering_id        UUID NOT NULL REFERENCES offerings (id),
  buy_order_id       UUID NOT NULL REFERENCES market_orders (id),
  sell_order_id      UUID NOT NULL REFERENCES market_orders (id),
  buyer_user_id      UUID NOT NULL REFERENCES users (id),
  seller_user_id     UUID NOT NULL REFERENCES users (id),
  units              INTEGER NOT NULL CHECK (units > 0),
  price_cents        BIGINT NOT NULL CHECK (price_cents > 0),
  -- Which insider group each side belonged to when it traded. Published; names never are.
  buyer_insider      TEXT,
  seller_insider     TEXT,
  -- True for trades made at the single price that reopened a paused market.
  auction            BOOLEAN NOT NULL DEFAULT FALSE,
  -- The side whose arriving order took a waiting one. None in an auction.
  taker_side         TEXT CHECK (taker_side IN ('buy', 'sell')),
  traded_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (buyer_user_id <> seller_user_id),
  CHECK ((taker_side IS NULL) = auction)
);
CREATE INDEX market_trades_offering_idx ON market_trades (offering_id, traded_at DESC, seq DESC);
CREATE INDEX market_trades_buyer_idx ON market_trades (buyer_user_id);
CREATE INDEX market_trades_seller_idx ON market_trades (seller_user_id);
CREATE INDEX market_trades_buy_order_idx ON market_trades (buy_order_id);
CREATE INDEX market_trades_sell_order_idx ON market_trades (sell_order_id);

-- Pauses a person starts: the stable when news is coming, or SodaPop. Race-day
-- pauses follow from the race owners chose and its result, so they are not stored.
CREATE TABLE market_pauses (
  id                  UUID PRIMARY KEY,
  offering_id         UUID NOT NULL REFERENCES offerings (id),
  kind                TEXT NOT NULL CHECK (kind IN ('news', 'sodapop')),
  note                TEXT NOT NULL,
  started_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  started_by_user_id  UUID NOT NULL REFERENCES users (id),
  ended_at            TIMESTAMPTZ,
  ended_by_user_id    UUID REFERENCES users (id),
  ended_reason        TEXT CHECK (ended_reason IN ('news_posted', 'lifted')),
  CHECK ((ended_at IS NULL) = (ended_reason IS NULL))
);
CREATE UNIQUE INDEX market_pauses_one_open_idx ON market_pauses (offering_id, kind) WHERE ended_at IS NULL;
`;
