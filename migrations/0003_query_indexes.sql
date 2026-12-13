-- Add indexes used by the updated queue and counter query paths.
CREATE INDEX IF NOT EXISTS idx_counters_service_status
  ON counters(service_id, status);

CREATE INDEX IF NOT EXISTS idx_tokens_date_status
  ON tokens(queue_date, status, service_id);

CREATE INDEX IF NOT EXISTS idx_tokens_counter_active
  ON tokens(counter_id, queue_date, status);
