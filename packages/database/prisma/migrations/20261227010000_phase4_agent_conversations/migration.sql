-- Phase 4 additive migration: isolated multi-turn agent conversations.

CREATE TABLE IF NOT EXISTS "agent_conversations" (
    "id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "title" TEXT,
    "pending_confirmation_id" TEXT,
    "pending_total_inr" INTEGER,
    "pending_requires_high_value" BOOLEAN NOT NULL DEFAULT false,
    "pending_high_value_warned" BOOLEAN NOT NULL DEFAULT false,
    "pending_confirmation_expires_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "agent_conversations_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "agent_messages" (
    "id" TEXT NOT NULL,
    "conversation_id" TEXT NOT NULL,
    "role" TEXT NOT NULL,
    "content" TEXT NOT NULL,
    "tool_traces" JSONB,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "agent_messages_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "agent_conversations_user_id_updated_at_idx" ON "agent_conversations"("user_id", "updated_at");
CREATE INDEX IF NOT EXISTS "agent_messages_conversation_id_created_at_idx" ON "agent_messages"("conversation_id", "created_at");

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'agent_conversations_user_id_fkey') THEN
    ALTER TABLE "agent_conversations"
      ADD CONSTRAINT "agent_conversations_user_id_fkey"
      FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'agent_messages_conversation_id_fkey') THEN
    ALTER TABLE "agent_messages"
      ADD CONSTRAINT "agent_messages_conversation_id_fkey"
      FOREIGN KEY ("conversation_id") REFERENCES "agent_conversations"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'agent_messages_role_check') THEN
    ALTER TABLE "agent_messages"
      ADD CONSTRAINT "agent_messages_role_check"
      CHECK ("role" IN ('user', 'assistant'));
  END IF;
END $$;
