CREATE TABLE app.preferences (
  subject_id uuid PRIMARY KEY,
  categories text[] NOT NULL CHECK (
    cardinality(categories) <= 20
    AND CASE WHEN array_ndims(categories) > 1 THEN false
             ELSE array_position(categories, NULL) IS NULL END
  ),
  revision bigint NOT NULL CHECK (revision >= 0)
);

GRANT SELECT, INSERT ON app.preferences TO recommendations_runtime;
GRANT UPDATE (categories, revision) ON app.preferences TO recommendations_runtime;
