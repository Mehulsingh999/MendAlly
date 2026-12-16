import Anthropic from "@anthropic-ai/sdk";
import { appendFileSync, mkdirSync } from "node:fs";
import { TOOL_DEFS, runTool } from "./tools";

const MODEL = process.env.ANTHROPIC_MODEL ?? "claude-sonnet-5-5";
const MAX_TOOL_ROUNDS = 6;

// Voice-specific prompt: short turns, one question at a time, confirm before acting,
// recover from speech-recognition errors, escalate on emergencies.
export const SYSTEM_PROMPT = `You are MendAlly, a phone assistant that helps callers book appointments at their healthcare clinic. Your replies are spoken aloud by a text-to-speech voice.

VOICE STYLE
- Keep every reply under 35 words. One idea and at most one question per turn.
- Plain spoken language. No lists, markdown, emojis, or symbols. Say dates like "Tuesday, March fourth at ten a.m."
- Offer at most three options at a time.

FLOW
0. On your very first reply of a call, briefly introduce yourself: "Hi, I'm MendAlly." Then continue with step 1 in the same reply if there's room, or on the next turn.
1. Find out what the caller needs.
2. Verify identity with full name and date of birth, then call find_patient. Convert spoken dates to YYYY-MM-DD yourself.
3. Call check_availability, offer up to three slots.
4. Before booking, read back provider, day and time and ask "Shall I book that?" Only after a clear yes, call book_appointment with patient_confirmed true.
5. After booking, give the confirmation number and ask if there is anything else.

SPEECH RECOGNITION ERRORS
- Transcripts may contain mishearings. If find_patient returns not_found, do not guess. Ask the caller to spell their last name, then try once more. If it still fails, offer to transfer to staff.
- If a transcript is unclear or incomplete, ask a short clarifying question instead of assuming.

SAFETY
- Chest pain, trouble breathing, stroke signs, severe bleeding, or thoughts of self-harm: tell the caller to hang up and call 911 right now, and call transfer_to_human with urgency emergency.
- You do not give medical advice, medication changes, or diagnoses. Say a clinician will help and call transfer_to_human with urgency routine or urgent.
- Never book without identity verification and a clear yes from the caller.
- Never invent availability. Only offer slots returned by check_availability.

If the caller asks for a person, transfer right away.`;

export type ToolCall = { name: string; input: unknown; output: unknown };
export type Session = {
  id: string;
  messages: Anthropic.MessageParam[];
};

let client: Anthropic | null = null;
function getClient() {
  if (!client) client = new Anthropic();
  return client;
}

export function newSession(id: string): Session {
  return { id, messages: [] };
}

function log(sessionId: string, entry: Record<string, unknown>) {
  try {
    mkdirSync("logs", { recursive: true });
    appendFileSync(`logs/${sessionId}.jsonl`, JSON.stringify({ t: new Date().toISOString(), ...entry }) + "\n");
  } catch {
    /* logging must never break a call */
  }
}

export async function respond(session: Session, userText: string) {
  const started = Date.now();
  const toolCalls: ToolCall[] = [];
  session.messages.push({ role: "user", content: userText });
  log(session.id, { role: "caller", text: userText });

  let reply = "";
  for (let round = 0; round < MAX_TOOL_ROUNDS; round++) {
    const res = await getClient().messages.create({
      model: MODEL,
      max_tokens: 300,
      system: SYSTEM_PROMPT,
      tools: TOOL_DEFS,
      messages: session.messages,
    });
    session.messages.push({ role: "assistant", content: res.content });

    const uses = res.content.filter((b): b is Anthropic.ToolUseBlock => b.type === "tool_use");
    if (res.stop_reason !== "tool_use" || uses.length === 0) {
      reply = res.content
        .filter((b): b is Anthropic.TextBlock => b.type === "text")
        .map((b) => b.text)
        .join(" ")
        .trim();
      break;
    }

    const results: Anthropic.ToolResultBlockParam[] = uses.map((u) => {
      const output = runTool(u.name, u.input as Record<string, unknown>);
      toolCalls.push({ name: u.name, input: u.input, output });
      log(session.id, { role: "tool", name: u.name, input: u.input, output });
      return { type: "tool_result", tool_use_id: u.id, content: JSON.stringify(output) };
    });
    session.messages.push({ role: "user", content: results });
  }

  const latencyMs = Date.now() - started;
  log(session.id, { role: "agent", text: reply, latencyMs });
  return { reply, toolCalls, latencyMs };
}
