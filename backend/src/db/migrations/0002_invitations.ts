export const version = 2;
export const name = "invitations";

export const sql = /* sql */ `
-- ---------------------------------------------------------------------------
-- Listings by invitation
--
-- A listing is either on the public pages or reached only through a link the
-- stable hands out. The link carries invite_code. A signed-in member who opens
-- it is remembered here, so they can come back, and reserve, without it.
-- ---------------------------------------------------------------------------
ALTER TABLE offerings
  ADD COLUMN audience    TEXT NOT NULL DEFAULT 'public' CHECK (audience IN ('public', 'invited')),
  ADD COLUMN invite_code TEXT UNIQUE;

CREATE TABLE offering_invites (
  offering_id  UUID NOT NULL REFERENCES offerings (id),
  user_id      UUID NOT NULL REFERENCES users (id),
  accepted_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (offering_id, user_id)
);
CREATE INDEX offering_invites_user_idx ON offering_invites (user_id);
`;
