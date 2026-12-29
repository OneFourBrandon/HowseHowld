import "@supabase/functions-js/edge-runtime.d.ts"
import { createClient } from "@supabase/supabase-js"
import { readReceipt, ScanError, type ReceiptPhoto } from "./providers.ts"
import { RECEIPT_PROVIDERS, type ReceiptProvider } from "./receipt.ts"

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
}
// Both providers take images up to 5 MB or more; the app sends far less.
const maxBase64 = Math.ceil(5 * 1024 * 1024 / 3) * 4
// Supabase ends a request that has not answered after 150 seconds.
const deadlineMs = 135_000

type Credentials = {
  allowed: boolean
  provider: ReceiptProvider | null
  model: string | null
  apiKey: string | null
}

export default {
  async fetch(req: Request) {
    if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders })
    if (req.method !== "POST") return json({ error: "Method not allowed" }, 405)

    try {
      const auth = req.headers.get("Authorization")
      if (!auth) return json({ error: "Authentication required" }, 401)
      const url = Deno.env.get("SUPABASE_URL")!
      const userClient = createClient(url, Deno.env.get("SUPABASE_ANON_KEY")!, {
        global: { headers: { Authorization: auth } },
      })
      const { data: userData } = await userClient.auth.getUser()
      if (!userData.user) return json({ error: "Invalid session" }, 401)

      const body = await req.json().catch(() => null)
      const photo = toPhoto(body)
      if (typeof body?.householdId !== "string" || !photo) return json({ error: "Choose a photo under 5 MB." }, 400)

      const admin = createClient(url, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
        auth: { persistSession: false, autoRefreshToken: false },
      })
      const { data, error } = await admin.rpc("receipt_ai_credentials", {
        p_household_id: body.householdId,
        p_profile_id: userData.user.id,
      })
      if (error) throw error
      const { allowed, provider, model, apiKey } = data as Credentials
      if (!allowed) return json({ error: "You are not in this house." }, 403)
      if (!provider || !apiKey) return json({ error: "The admin needs to add an API key under Settings, Receipt scanning." }, 409)
      if (!model || !RECEIPT_PROVIDERS[provider].models.some(option => option.id === model)) {
        return json({ error: "That model is no longer offered. The admin can choose another under Settings, Receipt scanning." }, 409)
      }

      return json(await readReceipt({ provider, model, apiKey, photo, signal: AbortSignal.timeout(deadlineMs) }))
    } catch (error) {
      if (error instanceof ScanError) return json({ error: error.message }, error.status)
      console.error("scan-receipt failed", error)
      return json({ error: "Could not read the receipt. Try again." }, 500)
    }
  },
}

function toPhoto(body: unknown): ReceiptPhoto | null {
  const input = body as Partial<ReceiptPhoto> | null
  const size = (value: unknown) => Number.isInteger(value) && (value as number) > 0 && (value as number) <= 10_000
  if (
    !input || typeof input.base64 !== "string" || !input.base64 || input.base64.length > maxBase64
    || !["image/jpeg", "image/png", "image/webp"].includes(input.mediaType ?? "")
    || !size(input.width) || !size(input.height)
  ) return null
  return input as ReceiptPhoto
}

function json(value: unknown, status = 200) {
  return Response.json(value, { status, headers: corsHeaders })
}
