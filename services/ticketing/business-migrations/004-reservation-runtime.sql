CREATE INDEX ticketing_reservation_customer_idx ON app.reservation (customer_id, id);
CREATE INDEX ticketing_reservation_line_parent_idx ON app.reservation_line (reservation_id, id);

GRANT SELECT, INSERT ON app.reservation TO ticketing_runtime;
GRANT UPDATE (state, transitioned_at) ON app.reservation TO ticketing_runtime;
GRANT INSERT ON app.reservation_line TO ticketing_runtime;
GRANT UPDATE (reserved_count) ON app.zone TO ticketing_runtime;
GRANT INSERT, DELETE ON app.seat_occupancy TO ticketing_runtime;
GRANT UPDATE (state) ON app.seat_occupancy TO ticketing_runtime;
