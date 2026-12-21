-- Migration 002: Allow atomic 'EXECUTING' claim state on chat_proposals
ALTER TABLE chat_proposals DROP CONSTRAINT IF EXISTS chat_proposals_status_check;
ALTER TABLE chat_proposals
  ADD CONSTRAINT chat_proposals_status_check
  CHECK (status IN ('PENDING', 'EXECUTING', 'CONFIRMED', 'CANCELLED', 'EXPIRED', 'CONFLICT'));
