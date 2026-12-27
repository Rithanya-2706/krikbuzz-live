# Krikbuzz Live

Real-time cricket match centre: live score, ball-by-ball feed, over predictions, fan chat and "Ask the match".

**Live:** https://krikbuzz-live-production-a14a7c6d.up.railway.app (Railway, with Neon Postgres and Groq)

See [ARCHITECTURE.md](ARCHITECTURE.md) for the diagram, data model and trade-offs.

## Test logins
| Role | Email | Password |
|---|---|---|
| Fan | fan@krikbuzz.test | KrikFan-2026 |

You can also sign up with any email. The admin password is not published in this repo; it is set through `ADMIN_PASSWORD`.

## Feature status
| Item | Status |
|---|---|
| M1 auth and server-side roles | Done |
| M2 sequenced live feed and scorecard | Done |
| M3 WebSocket fan-out and replay | Done; 50 clients tested locally |
| M4 predictions and leaderboard | Done |
| M5 chat, rate limit, moderation | Done; word list plus LLM |
| M6 AI commentary and Ask | Done; commentary falls back to a template line when the LLM is rate limited or rejected by the guardrail |
| M7 mobile UI, states, accessibility basics | Done |
| G1 two instances with Redis | Tested locally; the live link runs one instance |
| G2 innings summary | Partial: 3 highlights computed from data, not written by AI |
| Bonus: offline scorecard (PWA), voice Ask | Built; voice needs browser speech support |
| Bonus: push notifications | Not built |

## AI usage log
| Area | How AI was used | How it was checked |
|---|---|---|
| Design, code, tests, docs | Written with Claude (AI assistant) from the brief | Unit and contract tests, 50-client load test |
| Bugs found while testing | AI fixed missing commentary with two instances, and a replay cut-off found by reading the code | Two-instance test; see commit history |
| Deployment | Done by me, following AI instructions | Opened the live link |
| Inside the app | Groq LLM writes commentary, classifies questions, moderates chat | Guardrails in `commentary.js` and `ask.js`; tested with a stand-in model before deployment |

The LLM never computes or writes a statistic in "Ask the match".

## Run
Needs Node 20+ and Postgres. Variables are listed in `.env.example`.

    npm install
    DATABASE_URL=postgres://user:pass@localhost:5432/db npm start   # http://localhost:3000

| Variable | Purpose |
|---|---|
| DATABASE_URL | Postgres, direct (not pooled) connection |
| JWT_SECRET | required in production |
| LLM_API_KEY, LLM_BASE_URL, LLM_MODELS | OpenAI-compatible provider, Groq by default |
| ADMIN_EMAIL, ADMIN_PASSWORD | admin account created at boot |
| REDIS_URL | only for two or more instances |
| BALL_MS, IDLE_PAUSE_MS | ball interval, idle pause (0 disables) |

## Test

    npm test                                   # unit tests
    BASE_URL=http://localhost:3000 npm run test:contract
    npm run load -- http://localhost:3000 50 30

## Choices and limits
- Overs are 1-20 in the API. Any over that has not started can be predicted.
- "3 for the next one" is read as 3 points for an adjacent bucket.
- Balls older than 30 games are deleted to stay within free storage, so `since=0` returns the retained history.
- With no visitors for 10 minutes the simulator pauses, to save free database hours. It resumes on the next request.
- If the LLM is rate limited, commentary stays on the template line and moderation falls back to a word list.
- Run-outs always dismiss the striker.
- Push notifications are not built.
