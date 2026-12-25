# Krikbuzz Live

Real-time cricket match centre: live score, ball-by-ball feed, over predictions, fan chat and "Ask the match".

## Run
Needs Node 20+ and Postgres.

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

## Architecture

    simulator -> DB transaction (row lock, seq = last + 1) -> bus (memory or Redis) -> WebSocket hub -> fans
                                                           \-> LLM batch queue -> commentary update

- **Reconnect:** the socket joins the room first, holds live balls, replays `seq > since` from Postgres, then releases the held ones. Duplicates are skipped by seq. A gap (lost Redis message) triggers the same replay.
- **No invented stats:** the LLM only classifies a question into a fixed intent; code computes the answer. Commentary with unknown numbers or contradicting events is rejected.
- **Predictions:** `FOR SHARE` on the match row versus `FOR UPDATE` when bowling; a primary key blocks doubles.
- **Two instances:** Redis pub/sub for events and rate limits; a Postgres advisory lock picks one simulator.

## Choices and limits
- Overs are 1-20 in the API. Any over that has not started can be predicted.
- "3 for the next one" is read as 3 points for an adjacent bucket.
- Balls older than 30 games are deleted to stay within free storage, so `since=0` returns the retained history.
- With no visitors for 10 minutes the simulator pauses, to save free database hours. It resumes on the next request.
- If the LLM is rate limited, commentary stays on the template line and moderation falls back to a word list.
- Run-outs always dismiss the striker.
- Push notifications are not built.
