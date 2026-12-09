export const version = 4;
export const name = "board";

export const sql = /* sql */ `
-- ---------------------------------------------------------------------------
-- The board and its insiders
--
-- Everything a stable posts about a horse, other than a note for owners,
-- goes to everyone at the same moment. The board lists it across every horse
-- on the public list, newest first.
--
-- A member who works with a horse (its trainer, the stable's staff, its vet,
-- a rider) says so when they reserve shares in it. Their holding is then
-- shown on the horse's page as an insider's, by what they do and never by
-- name, beside the managing stable's and SodaPop staff's.
-- ---------------------------------------------------------------------------
CREATE TABLE insider_declarations (
  offering_id   UUID NOT NULL REFERENCES offerings (id) ON DELETE CASCADE,
  user_id       UUID NOT NULL REFERENCES users (id),
  role          TEXT NOT NULL CHECK (role IN ('trainer', 'stable_staff', 'vet', 'rider', 'other')),
  declared_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (offering_id, user_id)
);

CREATE INDEX updates_board_idx ON updates (created_at DESC, id DESC);
`;
