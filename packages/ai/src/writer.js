import { firstNameOf } from "@coldfire/core";
import { SYSTEM_PROMPT, buildUserPrompt } from "./prompts.js";

// Mail writers. Two adapters:
// - offline: local plain template. Used while AI_API_KEY is empty. No network call.
// - openai: chat completion with JSON output. Called only when AI_API_KEY is set.
// The worker runs core mail checks on every result.

export class AiProviderError extends Error {
  constructor(message, { status = 0, retryable = false } = {}) {
    super(message);
    this.name = "AiProviderError";
    this.status = status;
    this.retryable = retryable;
  }
}

export function isRetryableAiError(error) {
  if (!error) return false;
  if (error instanceof AiProviderError) return error.retryable === true;
  if (error.status === 429 || error.status >= 500) return true;
  if (error.name === "TypeError" || error.name === "TimeoutError" || error.name === "AbortError") {
    return true;
  }
  return false;
}

export function createOfflineWriter() {
  return {
    name: "offline",
    async write({ profile, contact }) {
      const first = firstNameOf(contact?.name) || "there";
      const lines = ["Hi " + first + ",", "", String(profile?.introText ?? "").trim(), ""];
      if (contact?.company) {
        const company = String(contact.company).trim();
        lines.push("I am reaching out about opportunities at " + company + ".", "");
      }
      lines.push(
        String(profile?.fullName ?? "").trim(),
        String(profile?.postalAddress ?? "").trim(),
        String(profile?.optOutLine || "Reply STOP to opt out.").trim(),
      );
      return {
        subject: "Quick intro",
        body: lines.join("\n"),
        usedFacts: contact?.company ? [String(contact.company).trim()] : [],
      };
    },
  };
}

export function parseAiMailContent(content) {
  let data;
  try {
    data = JSON.parse(String(content ?? ""));
  } catch {
    throw new AiProviderError("AI output is not valid JSON.", { retryable: false });
  }
  if (!data || typeof data !== "object" || Array.isArray(data)) {
    throw new AiProviderError("AI output is not a JSON object.", { retryable: false });
  }
  const subject = typeof data.subject === "string" ? data.subject.trim() : "";
  const body = typeof data.body === "string" ? data.body.trim() : "";
  const rawFacts = data.usedFacts === undefined ? [] : data.usedFacts;
  if (!subject || !body || !Array.isArray(rawFacts) || rawFacts.length > 10) {
    throw new AiProviderError("AI output is missing subject, body or usedFacts.", {
      retryable: false,
    });
  }
  const usedFacts = rawFacts.filter((fact) => typeof fact === "string" && fact.trim()).slice(0, 10);
  if (usedFacts.length !== rawFacts.length) {
    throw new AiProviderError("AI output usedFacts must be text.", { retryable: false });
  }
  return { subject: subject.slice(0, 200), body: body.slice(0, 5000), usedFacts };
}

export function createOpenAiWriter({
  apiKey,
  model,
  fetchImpl = fetch,
  endpoint = "https://api.openai.com/v1/chat/completions",
  timeoutMs = 20000,
} = {}) {
  if (!apiKey) throw new Error("OpenAI writer needs an API key.");
  if (!model) throw new Error("OpenAI writer needs a model.");

  return {
    name: "openai",
    async write({ profile, contact, issues }) {
      const body = {
        model,
        temperature: 0.4,
        max_tokens: 700,
        response_format: { type: "json_object" },
        messages: [
          { role: "system", content: SYSTEM_PROMPT },
          { role: "user", content: buildUserPrompt({ profile, contact, issues }) },
        ],
      };

      let response;
      try {
        response = await fetchImpl(endpoint, {
          method: "POST",
          headers: {
            Authorization: "Bearer " + apiKey,
            "Content-Type": "application/json",
          },
          body: JSON.stringify(body),
          redirect: "error",
          signal: AbortSignal.timeout(timeoutMs),
        });
      } catch {
        throw new AiProviderError("AI provider request failed.", { status: 0, retryable: true });
      }

      let json = null;
      try {
        json = await response.json();
      } catch {
        json = null;
      }

      if (!response.ok) {
        const status = Number(response.status) || 0;
        throw new AiProviderError("AI provider rejected the request (" + status + ").", {
          status,
          retryable: status === 429 || status >= 500,
        });
      }

      const content = json?.choices?.[0]?.message?.content;
      if (typeof content !== "string" || !content.trim()) {
        throw new AiProviderError("AI provider returned no text.", { retryable: true });
      }
      return parseAiMailContent(content);
    },
  };
}

export function createWriterFromConfig({
  aiProvider = "openai",
  aiApiKey = "",
  aiModel = "",
  fetchImpl = fetch,
} = {}) {
  const provider = String(aiProvider || "openai").trim().toLowerCase();
  if (provider === "offline" || !aiApiKey) {
    return createOfflineWriter();
  }
  if (provider !== "openai") {
    throw new Error("Unsupported AI_PROVIDER. Use openai or offline.");
  }
  return createOpenAiWriter({ apiKey: aiApiKey, model: aiModel, fetchImpl });
}
