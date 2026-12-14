-- Late requests: the customer is told (by SMS) when the cook accepts or declines. These two message kinds are logged in
-- message_log like the reminders, so the unique index (cycle, customer, channel, kind) means the same answer is never
-- sent twice to the same person for the same cycle.
alter table message_log drop constraint message_log_kind_check;
alter table message_log add constraint message_log_kind_check
  check (kind in ('wed', 'thu', 'fri', 'test', 'late_ok', 'late_no'));
