import { NextRequest, NextResponse } from "next/server";
import OpenAI from "openai";
import { checkRateLimit, clientIpFromHeaders } from "@/lib/rateLimit";
import {
  extractionSchema,
  normalizeRawExtraction,
  normalizeTransactionExtraction,
  processExtraction,
  transactionSchema,
} from "@/lib/extract";

// ILMU Vision took ~65s during testing on an unresized receipt.
export const maxDuration = 120;
export const runtime = "nodejs";

const MAX_IMAGE_BYTES = 5 * 1024 * 1024; // 5 MB after client-side compression
const ALLOWED_TYPES = new Set(["image/jpeg", "image/png"]);

function ilmuClient(): OpenAI {
  const apiKey = process.env.ILMU_API_KEY;
  if (!apiKey) {
    throw new Error("ILMU_API_KEY is not set");
  }
  return new OpenAI({
    baseURL: "https://api.ilmu.ai/v1",
    apiKey,
  });
}

export async function POST(request: NextRequest) {
  const ip = clientIpFromHeaders(request.headers);
  const rate = checkRateLimit(ip);
  if (!rate.allowed) {
    return NextResponse.json(
      { error: "Too many receipt uploads. Please try again later." },
      { status: 429, headers: { "Retry-After": String(rate.retryAfterSeconds) } },
    );
  }

  let file: File;
  try {
    const formData = await request.formData();
    const candidate = formData.get("image");
    if (!(candidate instanceof File)) {
      return NextResponse.json({ error: "Missing image file." }, { status: 400 });
    }
    file = candidate;
  } catch {
    return NextResponse.json({ error: "Invalid multipart body." }, { status: 400 });
  }

  if (!ALLOWED_TYPES.has(file.type)) {
    return NextResponse.json(
      { error: "Only JPEG or PNG images are accepted." },
      { status: 415 },
    );
  }
  if (file.size > MAX_IMAGE_BYTES) {
    return NextResponse.json(
      { error: "Image too large (max 5 MB)." },
      { status: 413 },
    );
  }

  const base64 = Buffer.from(await file.arrayBuffer()).toString("base64");
  const dataUrl = `data:${file.type};base64,${base64}`;

  let content: string;
  try {
    const client = ilmuClient();
    const completion = await client.chat.completions.create({
      model: "ilmu-vision-v1.3",
      response_format: { type: "json_object" },
      messages: [
        {
          role: "user",
          content: [
            { type: "text", text: "Extract this receipt." },
            { type: "image_url", image_url: { url: dataUrl } },
          ],
        },
      ],
    });
    content = completion.choices[0]?.message?.content ?? "";
  } catch (err) {
    console.error("ILMU extraction failed:", err);
    return NextResponse.json(
      { error: "Extraction failed. You can enter the bill manually." },
      { status: 502 },
    );
  }

  let parsedJson: unknown;
  try {
    parsedJson = JSON.parse(content);
  } catch {
    return NextResponse.json(
      { error: "Could not parse the image. You can enter the bill manually." },
      { status: 502 },
    );
  }

  console.log("Raw ILMU extraction:", JSON.stringify(parsedJson));

  // The unified prompt classifies first: receipt | transaction | unknown.
  const rawType =
    typeof parsedJson === "object" &&
    parsedJson !== null &&
    typeof (parsedJson as Record<string, unknown>).type === "string"
      ? ((parsedJson as Record<string, unknown>).type as string)
      : undefined;

  if (rawType === "transaction") {
    const normalized = normalizeTransactionExtraction(parsedJson);
    const validated = transactionSchema.safeParse(normalized);
    if (!validated.success || validated.data.amount_cents === 0) {
      console.error("Transaction extraction validation failed:", JSON.stringify(parsedJson));
      return NextResponse.json({ kind: "unknown" });
    }
    return NextResponse.json({ kind: "transaction", ...validated.data });
  }

  if (rawType === "unknown") {
    return NextResponse.json({ kind: "unknown" });
  }

  // Receipts: ILMU may omit the type field on older-style responses, so any
  // non-transaction payload goes down the receipt path.
  const normalized = normalizeRawExtraction(parsedJson);
  const validated = extractionSchema.safeParse(normalized);
  if (!validated.success) {
    console.error("Extraction validation failed:", JSON.stringify(parsedJson));
    return NextResponse.json({ kind: "unknown" });
  }

  return NextResponse.json({ kind: "receipt", ...processExtraction(validated.data) });
}
