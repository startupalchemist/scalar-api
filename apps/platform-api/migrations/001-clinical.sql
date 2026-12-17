-- Run only in a new, dedicated Clinical Massage Works PostgreSQL database.
BEGIN;
DO $$ BEGIN
  IF current_database() !~ '^clinical_massage_works_[a-z0-9_]+$' THEN
    RAISE EXCEPTION 'Refusing migration outside dedicated clinical database';
  END IF;
END $$;
CREATE TABLE IF NOT EXISTS clinical_workspace_meta (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  tenant_key text NOT NULL CHECK (tenant_key = 'clinical-massage-works'),
  schema_version integer NOT NULL
);
INSERT INTO clinical_workspace_meta(singleton,tenant_key,schema_version)
  VALUES(true,'clinical-massage-works',1) ON CONFLICT DO NOTHING;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM clinical_workspace_meta WHERE singleton AND tenant_key='clinical-massage-works' AND schema_version=1) THEN
    RAISE EXCEPTION 'Unexpected clinical schema version';
  END IF;
END $$;
-- Existing Scalar auth repository table shapes, in this dedicated database only.
CREATE TABLE IF NOT EXISTS users (
  id serial PRIMARY KEY, name text NOT NULL, email text NOT NULL UNIQUE,
  password_hash text NOT NULL, role text NOT NULL DEFAULT 'editor',
  created_at timestamp NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS sessions (
  id serial PRIMARY KEY, user_id integer NOT NULL REFERENCES users(id),
  token text NOT NULL UNIQUE, expires_at timestamp NOT NULL,
  created_at timestamp NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS clinical_services (
  id serial PRIMARY KEY, slug text NOT NULL UNIQUE CHECK (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  name text NOT NULL, description text NOT NULL,
  duration_minutes integer NOT NULL CHECK (duration_minutes BETWEEN 15 AND 480),
  price_cents integer NOT NULL CHECK (price_cents BETWEEN 0 AND 1000000),
  seo_title text NOT NULL DEFAULT '', seo_description text NOT NULL DEFAULT '',
  published boolean NOT NULL DEFAULT false, updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS clinical_inquiries (
  id serial PRIMARY KEY, name text NOT NULL, email text NOT NULL, phone text NOT NULL DEFAULT '',
  status text NOT NULL DEFAULT 'new' CHECK (status IN ('new','contacted','closed')),
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS clinical_consent_versions (
  id serial PRIMARY KEY, body text NOT NULL, approved_by integer NOT NULL REFERENCES users(id),
  approved_at timestamptz NOT NULL DEFAULT now(), active boolean NOT NULL DEFAULT false
);
CREATE UNIQUE INDEX IF NOT EXISTS clinical_one_active_consent ON clinical_consent_versions(active) WHERE active;
CREATE TABLE IF NOT EXISTS clinical_booking_requests (
  id serial PRIMARY KEY, name text NOT NULL, email text NOT NULL, phone text NOT NULL DEFAULT '',
  service_id integer NOT NULL REFERENCES clinical_services(id), service_name text NOT NULL,
  duration_minutes integer NOT NULL, price_cents integer NOT NULL,
  consent_version integer REFERENCES clinical_consent_versions(id), acknowledged_at timestamptz,
  status text NOT NULL DEFAULT 'requested' CHECK (status IN ('requested','contacted','confirmed','cancelled','completed')),
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS clinical_inquiries_created ON clinical_inquiries(created_at DESC);
CREATE INDEX IF NOT EXISTS clinical_requests_created ON clinical_booking_requests(created_at DESC);
COMMIT;
