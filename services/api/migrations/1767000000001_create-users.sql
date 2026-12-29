-- Up Migration
CREATE TABLE users (
  id            uuid        PRIMARY KEY,
  email         text        NOT NULL,
  password_hash text        NOT NULL,
  created_at    timestamptz NOT NULL,
  CONSTRAINT users_email_key UNIQUE (email)
);

-- Down Migration
DROP TABLE users;
