// Mock clinic backend. In production these would call the practice's EHR / scheduling API.
import type Anthropic from "@anthropic-ai/sdk";

type Slot = { slot_id: string; provider: string; specialty: string; start: string };

const PATIENTS = [
  { patient_id: "P-1001", full_name: "maria lopez", dob: "1985-03-03" },
  { patient_id: "P-1002", full_name: "james carter", dob: "1972-11-20" },
  { patient_id: "P-1003", full_name: "aisha khan", dob: "2016-06-09" },
];

const PROVIDERS = [
  { name: "Dr. Patel", specialty: "family medicine" },
  { name: "Dr. Nguyen", specialty: "pediatrics" },
];

const HOURS = [9, 10, 11, 14, 15];

function buildSlots(): Slot[] {
  const slots: Slot[] = [];
  const day = new Date();
  let added = 0;
  while (added < 5) {
    day.setDate(day.getDate() + 1);
    if (day.getDay() === 0 || day.getDay() === 6) continue;
    added++;
    for (const p of PROVIDERS) {
      for (const h of HOURS) {
        const d = new Date(day);
        d.setHours(h, 0, 0, 0);
        const iso = d.toISOString();
        slots.push({
          slot_id: `${p.name.replace(/\W/g, "")}-${iso}`,
          provider: p.name,
          specialty: p.specialty,
          start: iso,
        });
      }
    }
  }
  return slots;
}

const ALL_SLOTS = buildSlots();
const booked = new Map<string, { patient_id: string; reason: string }>();

export function resetBackend() {
  booked.clear();
}

function speakable(iso: string) {
  return new Date(iso).toLocaleString("en-US", {
    weekday: "long",
    month: "long",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

export const TOOL_DEFS: Anthropic.Tool[] = [
  {
    name: "find_patient",
    description:
      "Look up a patient by full name and date of birth. Always call this before booking. Returns patient_id or not_found.",
    input_schema: {
      type: "object",
      properties: {
        full_name: { type: "string", description: "Patient's full name as the caller said it" },
        date_of_birth: { type: "string", description: "ISO date YYYY-MM-DD" },
      },
      required: ["full_name", "date_of_birth"],
    },
  },
  {
    name: "check_availability",
    description:
      "List open appointment slots. Optionally filter by provider name, specialty, or a date (YYYY-MM-DD). Returns at most 3 slots.",
    input_schema: {
      type: "object",
      properties: {
        provider: { type: "string", description: "e.g. Dr. Patel" },
        specialty: { type: "string", description: "e.g. pediatrics" },
        date: { type: "string", description: "ISO date YYYY-MM-DD" },
        time_of_day: { type: "string", enum: ["morning", "afternoon"] },
      },
    },
  },
  {
    name: "book_appointment",
    description:
      "Book a slot for a verified patient. Only call after the caller has heard the exact day, time and provider and said yes. Set patient_confirmed true only in that case.",
    input_schema: {
      type: "object",
      properties: {
        patient_id: { type: "string" },
        slot_id: { type: "string" },
        reason: { type: "string", description: "Short reason for visit in the caller's words" },
        patient_confirmed: { type: "boolean" },
      },
      required: ["patient_id", "slot_id", "reason", "patient_confirmed"],
    },
  },
  {
    name: "transfer_to_human",
    description:
      "Hand the call to clinic staff. Use for emergencies, medical advice requests, billing disputes, or when the caller asks for a person or the agent cannot resolve the issue after two tries.",
    input_schema: {
      type: "object",
      properties: {
        reason: { type: "string" },
        urgency: { type: "string", enum: ["emergency", "urgent", "routine"] },
      },
      required: ["reason", "urgency"],
    },
  },
];

type Input = Record<string, any>;

export function runTool(name: string, input: Input): Record<string, unknown> {
  switch (name) {
    case "find_patient": {
      const n = String(input.full_name ?? "").trim().toLowerCase();
      const dob = String(input.date_of_birth ?? "").trim();
      const hit = PATIENTS.find((p) => p.full_name === n && p.dob === dob);
      return hit ? { status: "found", patient_id: hit.patient_id } : { status: "not_found" };
    }
    case "check_availability": {
      let slots = ALL_SLOTS.filter((s) => !booked.has(s.slot_id));
      if (input.provider) slots = slots.filter((s) => s.provider.toLowerCase().includes(String(input.provider).toLowerCase().replace("dr. ", "").replace("dr ", "")));
      if (input.specialty) slots = slots.filter((s) => s.specialty === String(input.specialty).toLowerCase());
      if (input.date) slots = slots.filter((s) => s.start.startsWith(String(input.date)));
      if (input.time_of_day === "morning") slots = slots.filter((s) => new Date(s.start).getHours() < 12);
      if (input.time_of_day === "afternoon") slots = slots.filter((s) => new Date(s.start).getHours() >= 12);
      const out = slots.slice(0, 3).map((s) => ({
        slot_id: s.slot_id,
        provider: s.provider,
        when: speakable(s.start),
      }));
      return out.length ? { slots: out } : { slots: [], note: "No openings match. Offer other days or a different provider." };
    }
    case "book_appointment": {
      if (input.patient_confirmed !== true) {
        return { status: "refused", error: "Caller has not confirmed. Read back day, time and provider and ask for a yes." };
      }
      const slot = ALL_SLOTS.find((s) => s.slot_id === input.slot_id);
      if (!slot) return { status: "error", error: "Unknown slot_id" };
      if (booked.has(slot.slot_id)) return { status: "error", error: "Slot already taken" };
      if (!PATIENTS.some((p) => p.patient_id === input.patient_id)) return { status: "error", error: "Unknown patient_id" };
      booked.set(slot.slot_id, { patient_id: input.patient_id, reason: String(input.reason ?? "") });
      return { status: "booked", confirmation: `C-${Math.floor(1000 + Math.random() * 9000)}`, provider: slot.provider, when: speakable(slot.start) };
    }
    case "transfer_to_human": {
      return { status: "transferred", urgency: input.urgency, reason: input.reason };
    }
    default:
      return { status: "error", error: `Unknown tool ${name}` };
  }
}
