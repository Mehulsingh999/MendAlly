# MendAlly

A voice agent that books appointments for a healthcare practice. Callers speak (or type), MendAlly answers aloud, calls tools to verify patients and book slots, and every call is logged for review. A simulation suite tests behavior before changes ship.

## What it does
- **Speech in / out:** browser speech recognition (ASR) and speech synthesis (TTS), with barge-in (speaking over the agent cancels its audio) and per-turn latency display.
- **LLM agent:** Anthropic API with tool use. A voice-specific system prompt keeps replies under 35 words, one question per turn, no markdown, and confirms before acting.
- **Tool calls:** `find_patient`, `check_availability`, `book_appointment`, `transfer_to_human` (mock clinic backend in `src/tools.ts`, swap for a real EHR/scheduling API).
- **Guardrails:** booking is refused unless the caller has verified identity and said yes (`patient_confirmed`); emergencies get a 911 instruction plus an urgent transfer; no medical advice.
- **ASR error recovery:** a misheard name triggers a spelling request, not a guess.
- **Call logs:** every turn and tool call is written to `logs/<session>.jsonl` for transcript review.
- **Simulation evals:** `evals/scenarios.json` holds scripted callers and checks (tool calls, forbidden phrases, reply length, markdown).

## Run it
```bash
npm install
export ANTHROPIC_API_KEY=sk-ant-...
npm run dev          # open http://localhost:3000 in Chrome or Edge
npm run evals        # run all simulation scenarios
npm run evals asr_misheard_name   # run one scenario
```
Optional: `ANTHROPIC_MODEL` to change the model.

## Review loop (how I improve it)
1. Run `npm run evals`, read `evals/report.json` for failed scenarios.
2. Open `logs/*.jsonl` from real test calls and look for failure patterns (misheard names, long replies, premature booking).
3. Fix at the right layer: prompt wording, tool schema or guardrail, then re-run the suite to check for regressions.

## Layout
- `src/agent.ts`: prompt, tool loop, logging
- `src/tools.ts`: tool definitions and mock backend
- `src/server.ts`: Express API
- `public/index.html`: voice UI
- `src/evals.ts`, `evals/scenarios.json`: simulation suite
