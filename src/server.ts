import express from "express";
import { randomUUID } from "node:crypto";
import { newSession, respond, type Session } from "./agent";
import { resetBackend } from "./tools";

const app = express();
app.use(express.json());
app.use(express.static("public"));

const sessions = new Map<string, Session>();

app.post("/api/chat", async (req, res) => {
  const { sessionId, text } = req.body ?? {};
  if (typeof text !== "string" || !text.trim()) {
    return res.status(400).json({ error: "text is required" });
  }
  const id = typeof sessionId === "string" && sessionId ? sessionId : randomUUID();
  let session = sessions.get(id);
  if (!session) {
    session = newSession(id);
    sessions.set(id, session);
  }
  try {
    const out = await respond(session, text.trim());
    res.json({ sessionId: id, ...out });
  } catch (e: any) {
    console.error(e);
    res.status(500).json({ error: e?.message ?? "agent error" });
  }
});

app.post("/api/reset", (_req, res) => {
  sessions.clear();
  resetBackend();
  res.json({ ok: true });
});

const port = Number(process.env.PORT ?? 3000);
app.listen(port, () => console.log(`Voice agent running at http://localhost:${port}`));
