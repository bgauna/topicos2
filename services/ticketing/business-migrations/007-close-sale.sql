ALTER TABLE app.sale_command DROP CONSTRAINT sale_command_phase_check;
ALTER TABLE app.sale_command ADD CONSTRAINT sale_command_phase_check
  CHECK (phase IN ('PREPARE', 'OPEN', 'CLOSE'));
