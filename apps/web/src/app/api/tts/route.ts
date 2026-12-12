import { NextResponse } from "next/server";
import { saveMedia } from "@/lib/media";

export const runtime = "nodejs";

export async function POST(req: Request) {
  const { text, language } = (await req.json()) as {
    text?: string;
    language?: string;
  };
  if (!text?.trim()) {
    return NextResponse.json({ error: "Missing text" }, { status: 400 });
  }

  const key = process.env.OPENAI_API_KEY;
  if (!key) {
    // No TTS provider: the card is saved without audio and study falls back
    // to the device's built-in voice.
    return NextResponse.json({
      audioKey: null,
      mock: true,
      message: "OPENAI_API_KEY not set — study will use the device voice.",
    });
  }

  const voice =
    language === "ko" ? "alloy" : language === "zh" ? "nova" : "alloy";

  const res = await fetch("https://api.openai.com/v1/audio/speech", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${key}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      model: "gpt-4o-mini-tts",
      voice,
      input: text,
    }),
  });

  if (!res.ok) {
    const err = await res.text();
    return NextResponse.json({ error: err || "TTS failed" }, { status: 500 });
  }

  const buf = Buffer.from(await res.arrayBuffer());
  const lang = language === "ko" || language === "zh" ? language : "ja";
  // Goes to Supabase Storage when configured (local disk otherwise) — a
  // server's own disk is wiped on hosts like Vercel, so never rely on it.
  const saved = await saveMedia(`tts_${lang}_${Date.now()}.mp3`, buf, "audio/mpeg");
  return NextResponse.json({ audioKey: saved.key, mock: false, backend: saved.backend });
}
