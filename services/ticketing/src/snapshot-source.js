export function ticketingSnapshotSource(query, takenAt, after) {
  return query(
    `SELECT id AS purchase_id,customer_id,event_id,confirmed_at,
      confirmed_at::text AS cursor_time
    FROM app.purchase
    WHERE confirmed_at > $takenAt::timestamptz - interval '365 days'
      AND confirmed_at <= $takenAt::timestamptz
      AND ($cursorTime::timestamptz IS NULL OR (confirmed_at,id)>($cursorTime::timestamptz,$cursorId::uuid))
    ORDER BY confirmed_at,id LIMIT 100`,
    {
      takenAt,
      cursorTime: after?.time ?? null,
      cursorId: after?.id ?? null,
    },
  ).then((rows) =>
    rows.map(({ cursor_time, ...row }) => ({
      key: { time: cursor_time, id: row.purchase_id },
      record: { ...row, confirmed_at: row.confirmed_at.toISOString() },
    })),
  );
}
