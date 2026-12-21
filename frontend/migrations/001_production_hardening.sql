-- ============================================================================
-- Migration 001: Production Architecture, Security, Invariants & Chat Support
-- Backward-compatible with existing Java Spring Boot schema.
-- ============================================================================

CREATE EXTENSION IF NOT EXISTS pgcrypto;
CREATE EXTENSION IF NOT EXISTS btree_gist;

-- 1. Core Scheduling Invariants (DATA-02, DATA-03)
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'chk_interview_slots_interval'
  ) THEN
    ALTER TABLE interview_slots
      ADD CONSTRAINT chk_interview_slots_interval CHECK (end_time > start_time);
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'excl_interview_slots_no_overlap'
  ) THEN
    ALTER TABLE interview_slots
      ADD CONSTRAINT excl_interview_slots_no_overlap
      EXCLUDE USING gist (
        interviewer_id WITH =,
        tstzrange(start_time, end_time, '[)') WITH &&
      )
      WHERE (status <> 'CANCELLED');
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'chk_feedback_rating_range'
  ) THEN
    ALTER TABLE interview_feedback
      ADD CONSTRAINT chk_feedback_rating_range CHECK (overall_rating BETWEEN 1 AND 5);
  END IF;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS ux_interviews_active_slot_id
  ON interviews (active_slot_id)
  WHERE active_slot_id IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS ux_interview_feedback_interview_id
  ON interview_feedback (interview_id);

-- 2. Invitation-Controlled Membership (SEC-01)
CREATE TABLE IF NOT EXISTS invitations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email varchar(180) NOT NULL,
  role varchar(20) NOT NULL CHECK (role IN ('HR', 'INTERVIEWER')),
  department varchar(120),
  skills text[] NOT NULL DEFAULT '{}',
  years_experience integer NOT NULL DEFAULT 0 CHECK (years_experience BETWEEN 0 AND 50),
  token_hash varchar(64) NOT NULL UNIQUE,
  created_by_id uuid REFERENCES users(id) ON DELETE SET NULL,
  expires_at timestamptz NOT NULL,
  consumed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_invitations_email_active
  ON invitations (LOWER(email))
  WHERE consumed_at IS NULL;

-- 3. Persistent Scoped Idempotency Records (DATA-04)
CREATE TABLE IF NOT EXISTS idempotency_keys (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  actor_id uuid NOT NULL,
  operation varchar(64) NOT NULL,
  idempotency_key varchar(128) NOT NULL,
  request_hash varchar(64) NOT NULL,
  status_code integer,
  response_json jsonb,
  created_at timestamptz NOT NULL DEFAULT NOW(),
  CONSTRAINT ux_idempotency_actor_op_key UNIQUE (actor_id, operation, idempotency_key)
);

CREATE INDEX IF NOT EXISTS idx_idempotency_created_at
  ON idempotency_keys (created_at);

-- 4. Shared Serverless Rate-Limit Buckets (BE-03)
CREATE TABLE IF NOT EXISTS rate_limits (
  bucket_key varchar(180) PRIMARY KEY,
  window_start timestamptz NOT NULL,
  request_count integer NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_rate_limits_window_start
  ON rate_limits (window_start);

-- 5. Durable Transactional Outbox & Per-Consumer Deliveries (EVT-01, EVT-02, EVT-03)
ALTER TABLE outbox_events
  ADD COLUMN IF NOT EXISTS locked_at timestamptz,
  ADD COLUMN IF NOT EXISTS locked_by varchar(120),
  ADD COLUMN IF NOT EXISTS next_attempt_at timestamptz NOT NULL DEFAULT NOW();

CREATE TABLE IF NOT EXISTS event_deliveries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  event_id uuid NOT NULL REFERENCES outbox_events(id) ON DELETE CASCADE,
  consumer_name varchar(64) NOT NULL,
  status varchar(20) NOT NULL CHECK (status IN ('PENDING', 'DELIVERED', 'FAILED', 'DEAD_LETTER')),
  attempts integer NOT NULL DEFAULT 0,
  last_error varchar(500),
  delivered_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT NOW(),
  CONSTRAINT ux_event_deliveries_event_consumer UNIQUE (event_id, consumer_name)
);

CREATE INDEX IF NOT EXISTS idx_outbox_events_pending_next
  ON outbox_events (status, next_attempt_at)
  WHERE status IN ('PENDING', 'FAILED');

-- 6. Role-Aware Chatbot Conversations, Messages & Action Proposals (CHAT-01..CHAT-04)
CREATE TABLE IF NOT EXISTS chat_conversations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title varchar(160) NOT NULL DEFAULT 'New conversation',
  created_at timestamptz NOT NULL DEFAULT NOW(),
  updated_at timestamptz NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_chat_conversations_user_updated
  ON chat_conversations (user_id, updated_at DESC);

CREATE TABLE IF NOT EXISTS chat_messages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  conversation_id uuid NOT NULL REFERENCES chat_conversations(id) ON DELETE CASCADE,
  sender varchar(16) NOT NULL CHECK (sender IN ('user', 'assistant')),
  content text NOT NULL,
  metadata_json jsonb,
  created_at timestamptz NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_chat_messages_conv_created
  ON chat_messages (conversation_id, created_at ASC);

CREATE TABLE IF NOT EXISTS chat_proposals (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  conversation_id uuid NOT NULL REFERENCES chat_conversations(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  action_type varchar(40) NOT NULL CHECK (action_type IN ('BOOK_INTERVIEW', 'RESCHEDULE_INTERVIEW', 'CANCEL_INTERVIEW', 'PUBLISH_SLOT')),
  summary varchar(300) NOT NULL,
  params_json jsonb NOT NULL,
  status varchar(20) NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'CONFIRMED', 'CANCELLED', 'EXPIRED', 'CONFLICT')),
  result_json jsonb,
  expires_at timestamptz NOT NULL,
  consumed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_chat_proposals_user_status
  ON chat_proposals (user_id, status, expires_at);

-- 7. Query Performance Indexes (DB-02)
CREATE INDEX IF NOT EXISTS idx_interviews_candidate_status
  ON interviews (candidate_id, status);

CREATE INDEX IF NOT EXISTS idx_interviews_interviewer_status
  ON interviews (interviewer_id, status);

CREATE INDEX IF NOT EXISTS idx_interview_slots_lookup
  ON interview_slots (interviewer_id, status, start_time);

CREATE INDEX IF NOT EXISTS idx_waitlist_active_priority
  ON waitlist_entries (priority DESC, created_at ASC)
  WHERE active = TRUE;

CREATE INDEX IF NOT EXISTS idx_audit_logs_created_desc
  ON audit_logs (created_at DESC);

-- 8. Token Revocation / Logout List (SEC-02 / SEC-04)
CREATE TABLE IF NOT EXISTS revoked_tokens (
  jti varchar(64) PRIMARY KEY,
  user_id uuid REFERENCES users(id) ON DELETE CASCADE,
  expires_at timestamptz NOT NULL,
  revoked_at timestamptz NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_revoked_tokens_expires
  ON revoked_tokens (expires_at);
