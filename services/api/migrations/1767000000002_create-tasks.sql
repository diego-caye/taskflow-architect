-- Up Migration
CREATE TABLE tasks (
  id           uuid        PRIMARY KEY,
  user_id      uuid        NOT NULL REFERENCES users (id),
  title        text        NOT NULL,
  description  text,
  status       text        NOT NULL CHECK (status IN ('pending', 'in_progress', 'completed')),
  version      integer     NOT NULL CHECK (version > 0),
  created_at   timestamptz NOT NULL,
  updated_at   timestamptz NOT NULL,
  completed_at timestamptz,
  CHECK ((status = 'completed') = (completed_at IS NOT NULL))
);

-- Matches the ORDER BY of the task list, so a page never sorts all the tasks of a user.
CREATE INDEX tasks_user_id_created_at_idx ON tasks (user_id, created_at DESC, id);

-- Down Migration
DROP TABLE tasks;
