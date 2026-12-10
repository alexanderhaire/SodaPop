export const version = 8;
export const name = "program_access";
export const sql = /* sql */ `
-- ---------------------------------------------------------------------------
-- Programs acting for a member
--
-- An AI assistant connected to the MCP server, or a member's own script, can
-- see the member's shares and place practice orders. It signs in one of two
-- ways: with a key the member makes on their account page (Claude Code and
-- scripts), or through OAuth, where the member approves the program on a
-- SodaPop page (Claude's apps). Only hashes of keys and tokens are stored, and
-- the member can disconnect any of them at any time.
-- ---------------------------------------------------------------------------
CREATE TABLE api_keys (
  id            UUID PRIMARY KEY,
  user_id       UUID NOT NULL REFERENCES users (id),
  name          TEXT NOT NULL,
  -- The key's first characters, so the member can tell keys apart.
  prefix        TEXT NOT NULL,
  secret_hash   TEXT NOT NULL UNIQUE,
  -- Space-separated: read, trade.
  scopes        TEXT NOT NULL,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_used_at  TIMESTAMPTZ,
  revoked_at    TIMESTAMPTZ
);
CREATE INDEX api_keys_user_idx ON api_keys (user_id);

-- Programs that registered themselves (OAuth dynamic client registration).
CREATE TABLE oauth_clients (
  client_id     TEXT PRIMARY KEY,
  info          JSONB NOT NULL,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- A program asking a member for access, until the member answers.
CREATE TABLE oauth_requests (
  id              UUID PRIMARY KEY,
  client_id       TEXT NOT NULL REFERENCES oauth_clients (client_id) ON DELETE CASCADE,
  redirect_uri    TEXT NOT NULL,
  state           TEXT,
  code_challenge  TEXT NOT NULL,
  scopes          TEXT NOT NULL,
  resource        TEXT,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at      TIMESTAMPTZ NOT NULL
);

-- What a member allowed a program to do. Disconnecting it revokes its tokens.
CREATE TABLE oauth_grants (
  id            UUID PRIMARY KEY,
  client_id     TEXT NOT NULL REFERENCES oauth_clients (client_id) ON DELETE CASCADE,
  user_id       UUID NOT NULL REFERENCES users (id),
  scopes        TEXT NOT NULL,
  resource      TEXT,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_used_at  TIMESTAMPTZ,
  revoked_at    TIMESTAMPTZ
);
CREATE INDEX oauth_grants_user_idx ON oauth_grants (user_id);

CREATE TABLE oauth_codes (
  code_hash       TEXT PRIMARY KEY,
  grant_id        UUID NOT NULL REFERENCES oauth_grants (id) ON DELETE CASCADE,
  redirect_uri    TEXT NOT NULL,
  code_challenge  TEXT NOT NULL,
  expires_at      TIMESTAMPTZ NOT NULL,
  used_at         TIMESTAMPTZ
);

CREATE TABLE oauth_tokens (
  token_hash   TEXT PRIMARY KEY,
  grant_id     UUID NOT NULL REFERENCES oauth_grants (id) ON DELETE CASCADE,
  kind         TEXT NOT NULL CHECK (kind IN ('access', 'refresh')),
  expires_at   TIMESTAMPTZ NOT NULL,
  revoked_at   TIMESTAMPTZ
);
CREATE INDEX oauth_tokens_grant_idx ON oauth_tokens (grant_id);
`;
