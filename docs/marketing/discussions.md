# GitHub Discussions · Show and tell 草稿

**分类**

`Show and tell`

**标题**

> Show and tell: a local-first planner where the LLM cannot change the numbers

**正文**

~~~~markdown
I built a local-first personal planning assistant. The rule I care about most: **the LLM can write badly, but it cannot change the numbers.**

## What it does

- Learns stable facts from chat (sleep schedule, injuries, allergies, budget, weekly availability). Every fact keeps the sentence it came from and can be edited or deleted.
- Produces a weekly running plan with days, duration, and intensity.
- You can accept, swap, or reject it. A week later it asks how it went; missed sessions reduce next week's volume, and only two completed weeks in a row increase it.
- Hard constraints (mileage cap, injury downgrade, pregnancy precautions) are computed by a pure-function rule layer. The model only writes the rationale and alternatives.

## Why the LLM doesn't compute numbers

A probabilistic model cannot guarantee "no hill runs with a knee injury". One violation is enough to lose trust.

So the rule layer owns every verifiable number, has unit tests, and the validator rejects any model output that doesn't match the rule-layer values. On failure the whole response falls back to the skeleton.

## Stack

- Node's built-in `http` (no framework)
- SQLite wasm, one file for all data
- llama.cpp / Ollama for local models; Qwen 1.5B for chat, 3B for extraction
- Vanilla ES modules on the frontend, no build step

## Current status

Working: chat with SSE streaming, profile extraction with evidence, weekly running plans, accept/swap/check-in, scheduled generation, email reminders, token/password auth and per-user isolation.

Not yet: travel advice, retrieval layer, encryption, cloud sync, account registration. Meal rules exist but the UI entry is disabled. Not a medical product: no diagnosis, no medication advice.

## Try it without a model

```powershell
npm install
npm run demo
```

It prints a URL and a token, then runs the whole loop with a mock provider.

Repo: https://github.com/SlowFirst/assistant
Release: https://github.com/SlowFirst/assistant/releases/tag/v0.1.1

## Screenshots

![chat and profile](https://raw.githubusercontent.com/SlowFirst/assistant/main/docs/assets/screenshot-chat.png)

![weekly plan](https://raw.githubusercontent.com/SlowFirst/assistant/main/docs/assets/screenshot-advice.png)

## Feedback

I'd like two kinds of feedback:

1. It doesn't run: paste OS, Node version, the full command and error.
2. The plan is wrong: expected vs actual, especially injury/allergy constraints.

I'm the author. Happy to answer architecture questions.

---

**中文简介**

本地优先的个人计划助手：聊天后抽取可溯源的档案，规则层计算跑量、强度和伤病降级，模型只写理由。数据存在一个 SQLite 文件里，模型跑本机。目前只完成跑步周计划闭环，不做诊断、不承诺疗效。
~~~~

**发布步骤**

1. 打开 https://github.com/SlowFirst/assistant/discussions
2. New discussion → 分类选 **Show and tell**
3. 标题和正文从上面复制
4. 发布后把链接填回 `docs/marketing/README.md`

**注意**

- 不需要实名认证；
- 图片用的是仓库 raw 链接，发布前点开确认能加载；
- 明说是作者，不做疗效承诺。
