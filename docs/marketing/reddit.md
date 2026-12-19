# Reddit r/LocalLLaMA

**Title**

> I built a local-first planner where the LLM is not allowed to change the numbers

**Body**

~~~~markdown
I got tired of two things: chat assistants forgetting my constraints, and uploading sleep/injury/diet data to someone else's server.

So I built a local-first personal planner:

- After each turn it extracts stable facts about me. Every fact keeps the sentence it came from, and can be edited or deleted.
- Hard constraints (weekly mileage cap, injury downgrade, budget) are computed by a pure-function rule layer.
- The LLM only writes the rationale. If validation fails, the whole response falls back to the rule-layer skeleton. The model cannot change the numbers.
- Data lives in one SQLite file. Models run locally. The server binds to 127.0.0.1 by default.

Stack: Node's built-in http (no framework), sqlite-wasm, llama.cpp / Ollama, vanilla ES modules on the frontend.

Only the running-plan loop is complete: generate -> accept/swap -> one-week check-in -> reduce volume if skipped. Meal rules exist but the UI entry is disabled; travel advice is not implemented. Not a medical product: no diagnosis, no medication advice.

Try the UI without downloading a model:

```powershell
npm install
npm run demo
```

It prints a URL and a token, then runs the whole loop with a mock provider.

Repo: https://github.com/SlowFirst/assistant

I'd like two kinds of feedback:
1. It doesn't run: paste OS, Node version, full command and error.
2. The advice is wrong: expected vs actual, especially injury/allergy constraints.

I'm the author. Happy to answer architecture questions.
~~~~

**First comment**

> Why the LLM can't compute the numbers: mileage caps and injury downgrades are hard constraints. A probabilistic model changing them once is enough to lose trust. The rule layer is pure functions with unit tests; a bad model output is rejected, never shipped.
