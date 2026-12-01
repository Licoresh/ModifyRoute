# ModifyRoute

**One Gateway. Multiple AI Providers. Smarter Routing.**

ModifyRoute is a fast, simplified, independently maintainable personal AI API gateway inspired by [OmniRoute](https://github.com/cheaper-inference/OmniRoute). It preserves OmniRoute's recognizable warm editorial design language (Editions copper & Classic lime palettes) while cutting memory usage by **17×** and API latency by **34–63×** for a personal 2-user workload.

## Features
- **Unified OpenAI-Compatible API**: `POST /v1/chat/completions` (streaming SSE & JSON) and `GET /v1/models`
- **Multi-Provider Adapters**: OpenAI, Anthropic, Google Gemini, Groq, OpenRouter, Together, Mistral, DeepSeek, local Ollama, and Custom OpenAI-compatible endpoints
- **Smart Routing**: Priority, Fastest-Known (EWMA latency), Availability, Quota-Aware (distinguishing verified vs estimated quotas), and Manual routing
- **Automatic Fallback**: Error-classified retries (`401/403`, `429`, `5xx`, timeouts) with circuit-breaker cooldowns and zero blind retries on `400` client errors
- **Two-User Access & Individual API Keys**: Administrator + 1 Team Member with scrypt password hashing, AES-256-GCM encrypted upstream keys, SHA-256 hashed gateway keys, and per-key RPM rate limits
- **Desktop Application**: Native Electron wrapper launching ModifyRoute locally with zero cloud limits

## Quick Start (Web / Local)
```bash
npm install
npm run build
npm start
```
Open `http://127.0.0.1:3080` and sign in with default local credentials (`admin` / `admin1234` or `member` / `member1234` — change in `.env` or Settings).

## Desktop Application
```bash
npm run desktop          # Launch ModifyRoute desktop app
npm run desktop:build    # Build Windows portable/installer package in desktop/dist-electron/
```

## Zero-Cost Deployment (₱0 — Vercel Hobby + Supabase Free)
1. Create a free [Supabase](https://supabase.com) project and run [`supabase/migrations/001_initial_schema.sql`](supabase/migrations/001_initial_schema.sql) in the SQL Editor.
2. Push this repository to GitHub and import into [Vercel Hobby](https://vercel.com).
3. Configure environment variables in Vercel (see `.env.example`): `DATABASE_URL`, `SESSION_SECRET`, `ENCRYPTION_KEY`, `ADMIN_PASSWORD`, `MEMBER_PASSWORD`.
4. Deploy — static frontend serves from Vercel CDN and `/api/*` + `/v1/*` run on Vercel Serverless Functions.

## Testing & Benchmarking
```bash
npm test    # Run Vitest security, API compatibility, streaming, and fallback tests
npm run bench  # Measure boot time, RSS memory, and gateway overhead
```

## License & Attribution
MIT License. See [LICENSE](LICENSE) and [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
