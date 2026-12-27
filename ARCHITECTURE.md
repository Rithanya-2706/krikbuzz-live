# Architecture

## Diagram
```mermaid
flowchart LR
  Fan[Mobile web client / PWA] -- REST --> API[Express API]
  Fan <-- WebSocket --> Hub[WebSocket hub]
  Sim[Ball simulator] --> Engine[Engine]
  API -- admin simulate --> Engine
  Engine -- row-locked transaction --> DB[(Postgres)]
  API --> DB
  Engine --> Bus[Event bus: memory or Redis pub/sub]
  Bus --> Hub
  Hub -- replay seq > since --> DB
  Engine -. batched, non-blocking .-> LLM[Groq LLM]
  API -. intent and moderation .-> LLM
```

One Node process serves the API, the WebSocket hub and the simulator.

## Data model
```mermaid
erDiagram
  users ||--o{ predictions : makes
  users ||--o{ chat : writes
  matches ||--o{ balls : has
  matches ||--o{ predictions : for
  matches ||--o{ chat : has
  matches ||--o{ summaries : has
  users { int id PK
    text email UK
    text name
    text password_hash
    text role }
  matches { text id PK
    text title
    int last_seq
    jsonb state }
  balls { text match_id PK
    int seq PK
    int game
    jsonb data }
  predictions { int user_id PK
    text match_id PK
    int game PK
    int innings PK
    int over PK
    text bucket
    int points }
  chat { int id PK
    text match_id FK
    int user_id FK
    text text
    timestamptz created_at }
  summaries { text match_id PK
    int game PK
    int innings PK
    jsonb data }
```

## Key mechanisms
- **Reconnect:** the socket joins the room, holds live balls, replays `seq > since` from Postgres, then releases the held ones, skipping duplicates.
- **Ordering:** the match row is locked while bowling, so `seq` increases without gaps.
- **Predictions:** a shared lock on the match row blocks a ball while a prediction is saved; the primary key blocks doubles.
- **No invented stats:** the LLM only picks a question type; code computes the answer. Commentary is filtered for wrong numbers and events. The filter is not a proof.

## Trade-offs
| Choice | Gain | Cost |
|---|---|---|
| One service, no frontend framework | Simple to deploy and explain | Less structure as the UI grows |
| Match state as JSONB | One row lock keeps it consistent | Harder to query across matches |
| Commentary batched after the ball | Feed never waits, fewer LLM calls | AI line arrives later; busy periods keep the template |
| Rules before LLM in Ask | Exact numbers, works without LLM | Limited set of questions |
| Old games deleted after 30 | Fits free storage | `since=0` returns retained history only |

## At 100,000 fans
The single Node process is expected to fail first (socket memory and send loop), then Postgres under a mass reconnect. The fix is several WebSocket servers behind a load balancer with Redis, and recent balls cached. This is an estimate: only 50 clients were load tested.
