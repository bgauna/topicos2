import { category } from '@ticketera/contracts/recommendations';

export function catalogSnapshotSource(query, _takenAt, after) {
  void _takenAt;
  return query(
    `SELECT id, revision::text AS revision, category,state,title,starts_at
    FROM app.event WHERE ($after::uuid IS NULL OR id>$after) ORDER BY id LIMIT 100`,
    { after },
  ).then((rows) =>
    rows.map((row) => ({
      key: row.id,
      record: {
        id: row.id,
        revision: row.revision,
        category: category.parse(row.category),
        state: row.state,
        ...(row.state === 'PUBLISHED'
          ? { title: row.title, starts_at: row.starts_at.toISOString() }
          : {}),
      },
    })),
  );
}
