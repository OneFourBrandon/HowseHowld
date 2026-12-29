import Anthropic from "@anthropic-ai/sdk"
import {
  parseReceipt,
  RECEIPT_PROVIDERS,
  RECEIPT_SCHEMA,
  RECEIPT_SYSTEM,
  receiptInstructions,
  type ReceiptProvider,
  type ReceiptScan,
} from "./receipt.ts"

/** A failure the admin can act on. Its message is shown to them. */
export class ScanError extends Error {
  constructor(message: string, readonly status = 502) {
    super(message)
  }
}

export interface ReceiptPhoto {
  base64: string
  mediaType: "image/jpeg" | "image/png" | "image/webp"
  width: number
  height: number
}

interface ReadOptions {
  provider: ReceiptProvider
  model: string
  apiKey: string
  photo: ReceiptPhoto
  signal: AbortSignal
}

const MAX_TOKENS = 16_000

export async function readReceipt(options: ReadOptions): Promise<ReceiptScan> {
  const answer = options.provider === "anthropic" ? await askAnthropic(options) : await askOpenRouter(options)
  try {
    return parseReceipt(JSON.parse(answer), { model: options.model, ...options.photo })
  } catch {
    throw new ScanError("The model's answer could not be used. Try again, or try a clearer photo.")
  }
}

async function askAnthropic({ model, apiKey, photo, signal }: ReadOptions) {
  // One retry: the function has to answer before Supabase ends it.
  const client = new Anthropic({ apiKey, maxRetries: 1 })
  try {
    const response = await client.beta.messages.create({
      model,
      max_tokens: MAX_TOKENS,
      system: RECEIPT_SYSTEM,
      output_config: { effort: "medium", format: { type: "json_schema", schema: RECEIPT_SCHEMA } },
      // If a safety check wrongly declines a receipt, Sonnet hands it to another model. Haiku has no such option.
      ...(model.startsWith("claude-haiku")
        ? {}
        : { betas: ["server-side-fallback-2026-07-01"], fallbacks: "default" as const }),
      messages: [{
        role: "user",
        content: [
          { type: "image", source: { type: "base64", media_type: photo.mediaType, data: photo.base64 } },
          { type: "text", text: receiptInstructions(model, photo.width, photo.height) },
        ],
      }],
    }, { signal })
    if (response.stop_reason === "max_tokens") throw tooLong()
    if (response.stop_reason === "refusal") throw new ScanError("The model declined to read this photo.")
    const answer = response.content.findLast(block => block.type === "text")
    if (response.stop_reason !== "end_turn" || !answer) {
      throw new ScanError("The model did not finish reading. Try again.")
    }
    return answer.text
  } catch (error) {
    if (error instanceof ScanError) throw error
    if (signal.aborted || error instanceof Anthropic.APIUserAbortError || error instanceof Anthropic.APIConnectionTimeoutError) throw tooSlow()
    if (error instanceof Anthropic.APIError && error.status) throw providerError("anthropic", error.status, error.message)
    throw new ScanError("Could not reach Anthropic. Try again in a minute.")
  }
}

async function askOpenRouter({ model, apiKey, photo, signal }: ReadOptions) {
  let response: Response
  let body: {
    error?: { message?: string; code?: number }
    choices?: { finish_reason?: string; error?: { message?: string }; message?: { content?: string | null } }[]
  } | null
  try {
    response = await fetch("https://openrouter.ai/api/v1/chat/completions", {
      method: "POST",
      headers: { "Authorization": `Bearer ${apiKey}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        model,
        max_tokens: MAX_TOKENS,
        reasoning: { effort: "medium" },
        provider: { require_parameters: true },
        response_format: { type: "json_schema", json_schema: { name: "receipt", strict: true, schema: RECEIPT_SCHEMA } },
        messages: [
          { role: "system", content: RECEIPT_SYSTEM },
          {
            role: "user",
            content: [
              { type: "text", text: receiptInstructions(model, photo.width, photo.height) },
              { type: "image_url", image_url: { url: `data:${photo.mediaType};base64,${photo.base64}` } },
            ],
          },
        ],
      }),
      signal,
    })
    body = await response.json().catch(() => null)
  } catch {
    if (signal.aborted) throw tooSlow()
    throw new ScanError("Could not reach OpenRouter. Try again in a minute.")
  }
  // OpenRouter can report an upstream failure inside a 200.
  if (!response.ok || body?.error) {
    throw providerError("openrouter", response.ok ? body?.error?.code ?? 502 : response.status, body?.error?.message)
  }
  const choice = body?.choices?.[0]
  if (choice?.finish_reason === "length") throw tooLong()
  if (choice?.finish_reason === "content_filter") throw new ScanError("The model declined to read this photo.")
  if (choice?.error || !choice?.message?.content) throw new ScanError("The model did not finish reading. Try again.")
  return choice.message.content
}

const tooLong = () => new ScanError("This receipt is too long to read in one photo. Scan it in two parts.")
const tooSlow = () => new ScanError("Reading the photo took too long. Try again, or scan a long receipt in two parts.", 504)

function providerError(provider: ReceiptProvider, status: number, message = "") {
  const { label } = RECEIPT_PROVIDERS[provider]
  if (status === 401) return new ScanError(`${label} did not accept the API key. Check it under Settings, Receipt scanning.`)
  if (status === 402) return new ScanError(`Your ${label} account is out of credit.`)
  if (status === 404) return new ScanError(`Your ${label} account cannot use this model. Choose another under Settings, Receipt scanning.`)
  if (status === 429) return new ScanError(`${label} is limiting requests on this key. Wait a minute and try again.`)
  if (status >= 500) return new ScanError(`${label} is having trouble right now. Try again in a minute.`)
  return new ScanError(`${label} could not read the photo${message ? `: ${message.slice(0, 300)}` : "."}`)
}
