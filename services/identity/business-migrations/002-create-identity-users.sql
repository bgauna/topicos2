CREATE TABLE app.users (
  id uuid PRIMARY KEY,
  email varchar(254) NOT NULL UNIQUE,
  password_hash varchar(60) NOT NULL,
  role varchar(16) NOT NULL CHECK (role IN ('CLIENT', 'EVENT_OWNER', 'ADMIN')),
  enabled boolean NOT NULL DEFAULT true,
  auth_version bigint NOT NULL DEFAULT 1 CHECK (auth_version >= 1),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT users_normalized_email CHECK (email <> '' AND email = lower(btrim(email))),
  CONSTRAINT users_bcrypt_hash CHECK (password_hash ~ '^\$2[ab]\$12\$[./A-Za-z0-9]{53}$')
);
CREATE INDEX users_created_at_id_idx ON app.users (created_at, id);
CREATE UNIQUE INDEX users_single_admin_idx ON app.users (role) WHERE role = 'ADMIN';
