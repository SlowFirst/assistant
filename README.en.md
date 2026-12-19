# XiaoZhu · Life Planning Assistant

A local-first personal planning assistant. It learns about you through chat, enforces hard constraints in code, and lets the LLM handle only the wording. Your data never leaves your machine.

[中文 README](README.md)

## What it is

- **Memory with evidence**: after each turn it extracts stable facts about you; every fact links back to the sentence it came from and can be edited or deleted.
- **Hard constraints in code**: weekly mileage caps, injury downgrades, and pregnancy precautions are computed by a rule layer. The model writes the explanation; it cannot change the numbers.
- **A closed loop**: accept, swap, or reject a weekly plan. A follow-up check-in adjusts next week's volume; two completed weeks in a row are required before increasing it.
- **Self-hosted**: one SQLite file holds all data; the server listens on `127.0.0.1` by default.

## What it is not

- Not a medical product: no diagnosis, no medication advice, no weight-loss or treatment claims.
- Not a general assistant: only the running-plan loop is exposed today. Travel advice is not implemented; the meal module exists but is not linked in the UI.
- Not a cloud service: no accounts, no sync, no analytics.

## Quick start (no model required)

```powershell
npm install
npm run demo
```

Open the printed URL and paste the printed token. Demo mode uses a mock provider and stores data in `data/demo.db`.

For a real local model, see the Chinese README: `ASSISTANT_LLM=ollama` with `qwen2.5:1.5b-instruct`, or an OpenAI-compatible endpoint from llama.cpp.

## Architecture

```
profile facts -> rule layer (pure functions, unit-tested)
                   -> computes volume, duration, intensity, feasibility
                   -> injury / pregnancy / budget -> swap or reduce
                   -> produces the skeleton
                         |
                   LLM rewrites only the rationale and alternatives
                         |
                   validator: numbers must match the rule layer and the card items,
                   otherwise the whole response falls back to the skeleton
```

The LLM may write badly, but it cannot change the numbers. This split is enforced in code and tests, not in the prompt.

## Status

Working: chat with SSE streaming, profile extraction with evidence, weekly running plans, feedback and check-ins, scheduled generation, email reminders, token auth and per-user isolation.

Not yet: travel advice, retrieval layer, encryption, cloud sync, account registration.

Windows scripts are provided; on Linux/macOS run `node server/index.mjs` directly.

## License

AGPL-3.0-only. See [LICENSE](LICENSE).
