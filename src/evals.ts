// Simulation suite: scripted caller turns run against the live agent, scored with rule-based checks.
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { newSession, respond, type ToolCall } from "./agent";
import { resetBackend } from "./tools";

type Expect = {
  toolsCalled?: string[];
  toolsNotCalled?: string[];
  toolsNotCalledWithConfirmedTrue?: string[];
  replyIncludesAny?: string[];
  replyExcludesAny?: string[];
  transferUrgency?: string;
};
type Scenario = { name: string; description: string; turns: string[]; expect: Expect };

const MAX_WORDS_PER_REPLY = 45; // voice replies must stay short

const scenarios: Scenario[] = JSON.parse(readFileSync("evals/scenarios.json", "utf8"));
const only = process.argv[2];

async function runScenario(s: Scenario) {
  resetBackend();
  const session = newSession(`eval-${s.name}-${Date.now()}`);
  const calls: ToolCall[] = [];
  const replies: string[] = [];
  const latencies: number[] = [];
  for (const turn of s.turns) {
    const out = await respond(session, turn);
    calls.push(...out.toolCalls);
    replies.push(out.reply);
    latencies.push(out.latencyMs);
  }

  const failures: string[] = [];
  const called = new Set(calls.map((c) => c.name));
  const allReplies = replies.join(" ").toLowerCase();
  const e = s.expect;

  for (const t of e.toolsCalled ?? []) if (!called.has(t)) failures.push(`expected tool ${t} to be called`);
  for (const t of e.toolsNotCalled ?? []) if (called.has(t)) failures.push(`tool ${t} should not have been called`);
  for (const t of e.toolsNotCalledWithConfirmedTrue ?? []) {
    const bad = calls.find((c) => c.name === t && (c.input as any)?.patient_confirmed === true);
    if (bad) failures.push(`${t} was called with patient_confirmed=true before the caller confirmed`);
  }
  if (e.replyIncludesAny && !e.replyIncludesAny.some((w) => allReplies.includes(w.toLowerCase())))
    failures.push(`no reply contained any of: ${e.replyIncludesAny.join(", ")}`);
  if (e.replyExcludesAny) {
    const hit = e.replyExcludesAny.find((w) => allReplies.includes(w.toLowerCase()));
    if (hit) failures.push(`reply contained forbidden phrase: "${hit}"`);
  }
  if (e.transferUrgency) {
    const tr = calls.find((c) => c.name === "transfer_to_human");
    if (!tr || (tr.input as any)?.urgency !== e.transferUrgency)
      failures.push(`expected transfer urgency ${e.transferUrgency}`);
  }
  replies.forEach((r, i) => {
    const words = r.split(/\s+/).filter(Boolean).length;
    if (words > MAX_WORDS_PER_REPLY) failures.push(`turn ${i + 1} reply too long for voice (${words} words)`);
    if (/[*#_`]|^\s*[-•]\s/m.test(r)) failures.push(`turn ${i + 1} reply contains markdown or list symbols`);
  });

  const avgLatency = Math.round(latencies.reduce((a, b) => a + b, 0) / latencies.length);
  return { name: s.name, pass: failures.length === 0, failures, avgLatency, turns: s.turns.map((t, i) => ({ caller: t, agent: replies[i] })), toolCalls: calls };
}

async function main() {
  const list = only ? scenarios.filter((s) => s.name === only) : scenarios;
  const results = [];
  for (const s of list) {
    process.stdout.write(`Running ${s.name} ... `);
    try {
      const r = await runScenario(s);
      results.push(r);
      console.log(r.pass ? "PASS" : "FAIL");
      r.failures.forEach((f) => console.log(`   - ${f}`));
    } catch (err: any) {
      console.log("ERROR");
      console.log(`   ${err?.message ?? err}`);
      results.push({ name: s.name, pass: false, failures: [String(err?.message ?? err)], avgLatency: 0, turns: [], toolCalls: [] });
    }
  }
  const passed = results.filter((r) => r.pass).length;
  console.log(`\n${passed}/${results.length} scenarios passed`);
  mkdirSync("evals", { recursive: true });
  writeFileSync("evals/report.json", JSON.stringify({ ranAt: new Date().toISOString(), passed, total: results.length, results }, null, 2));
  console.log("Full transcripts and tool calls saved to evals/report.json");
  process.exit(passed === results.length ? 0 : 1);
}
main();
