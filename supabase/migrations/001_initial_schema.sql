-- ModifyRoute Initial Schema for Supabase PostgreSQL (Free Tier)
-- Designed for 2-user personal AI gateway workload (< 5 MB/year)

CREATE TABLE IF NOT EXISTS public.mr_users (
  id TEXT PRIMARY KEY,
  username TEXT UNIQUE NOT NULL,
  display_name TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('admin', 'member')),
  password_hash TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.mr_providers (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  type TEXT NOT NULL,
  base_url TEXT NOT NULL,
  encrypted_api_key TEXT NOT NULL DEFAULT '',
  enabled BOOLEAN NOT NULL DEFAULT TRUE,
  priority INTEGER NOT NULL DEFAULT 10,
  timeout_ms INTEGER NOT NULL DEFAULT 30000,
  daily_request_limit INTEGER,
  daily_token_limit BIGINT,
  quota_source TEXT NOT NULL DEFAULT 'estimated' CHECK (quota_source IN ('verified', 'estimated')),
  verified_remaining_requests INTEGER,
  verified_remaining_tokens BIGINT,
  verified_quota_updated_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.mr_models (
  id TEXT PRIMARY KEY,
  provider_id TEXT NOT NULL REFERENCES public.mr_providers(id) ON DELETE CASCADE,
  model_id TEXT NOT NULL,
  alias TEXT,
  display_name TEXT NOT NULL,
  enabled BOOLEAN NOT NULL DEFAULT TRUE,
  context_window INTEGER,
  supports_streaming BOOLEAN NOT NULL DEFAULT TRUE,
  supports_vision BOOLEAN NOT NULL DEFAULT FALSE,
  supports_tools BOOLEAN NOT NULL DEFAULT FALSE,
  input_cost_per_1m NUMERIC(10, 4) NOT NULL DEFAULT 0,
  output_cost_per_1m NUMERIC(10, 4) NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_mr_models_provider ON public.mr_models(provider_id);
CREATE INDEX IF NOT EXISTS idx_mr_models_alias ON public.mr_models(alias);

CREATE TABLE IF NOT EXISTS public.mr_api_keys (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES public.mr_users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  key_prefix TEXT NOT NULL,
  key_hash TEXT UNIQUE NOT NULL,
  rpm_limit INTEGER NOT NULL DEFAULT 60,
  revoked BOOLEAN NOT NULL DEFAULT FALSE,
  total_requests INTEGER NOT NULL DEFAULT 0,
  last_used_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_mr_api_keys_user ON public.mr_api_keys(user_id);

CREATE TABLE IF NOT EXISTS public.mr_request_logs (
  id TEXT PRIMARY KEY,
  api_key_id TEXT,
  user_id TEXT,
  requested_model TEXT NOT NULL,
  resolved_model TEXT NOT NULL,
  provider_id TEXT NOT NULL,
  provider_name TEXT NOT NULL,
  routing_strategy TEXT NOT NULL,
  status_code INTEGER NOT NULL,
  success BOOLEAN NOT NULL,
  streamed BOOLEAN NOT NULL DEFAULT FALSE,
  ttfb_ms INTEGER,
  duration_ms INTEGER NOT NULL,
  prompt_tokens INTEGER NOT NULL DEFAULT 0,
  completion_tokens INTEGER NOT NULL DEFAULT 0,
  total_tokens INTEGER NOT NULL DEFAULT 0,
  estimated_cost_usd NUMERIC(12, 6) NOT NULL DEFAULT 0,
  fallback_count INTEGER NOT NULL DEFAULT 0,
  fallback_chain JSONB NOT NULL DEFAULT '[]'::jsonb,
  error_type TEXT,
  error_message TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_mr_logs_created ON public.mr_request_logs(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_mr_logs_provider ON public.mr_request_logs(provider_id);

CREATE TABLE IF NOT EXISTS public.mr_settings (
  key TEXT PRIMARY KEY,
  value JSONB NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Enable Row Level Security (default-deny for PostgREST anon/authenticated roles;
-- ModifyRoute backend connects server-side with postgres/service_role credentials)
ALTER TABLE public.mr_users ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.mr_providers ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.mr_models ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.mr_api_keys ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.mr_request_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.mr_settings ENABLE ROW LEVEL SECURITY;
