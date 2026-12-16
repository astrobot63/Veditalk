
"use strict";

// ======================================================
// VEDITALK GLM WORKER
// ======================================================


const MODELS = {
  glm: {
    name: "GLM 4.7 Flash",
    provider: "cloudflare",
    model: "@cf/zai-org/glm-4.7-flash"
  }
};


const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS, GET",
  "Access-Control-Allow-Headers": "Content-Type, Authorization",
  "Content-Type": "application/json"
};

// ======================================================
// RESPONSE HELPERS
// ======================================================

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: CORS_HEADERS
  });
}

function errorResponse(message, status = 500) {
  return json({
    success: false,
    error: message
  }, status);
}

// ======================================================
// MESSAGE HELPERS
// ======================================================

function getRole(message) {
  const role = message?.role || "user";

  if (role === "assistant" || role === "model") {
    return "assistant";
  }

  if (role === "system") {
    return "system";
  }

  return "user";
}

function getMessageText(message) {
  if (!message) return "";

  if (typeof message.content === "string") {
    return message.content;
  }

  if (Array.isArray(message.content)) {
    return message.content
      .map(part => {
        if (typeof part === "string") return part;
        return part?.text || "";
      })
      .join("\n");
  }

  if (Array.isArray(message.parts)) {
    return message.parts
      .map(part => part?.text || "")
      .join("\n");
  }

  if (typeof message.text === "string") {
    return message.text;
  }

  return "";
}

function normalizeMessages(messages) {
  return messages
    .filter(message => getRole(message) !== "system")
    .map(message => ({
      role: getRole(message),
      content: getMessageText(message)
    }))
    .filter(message => message.content.trim());
}

function getLastUserMessage(messages) {
  for (let i = messages.length - 1; i >= 0; i--) {
    if (getRole(messages[i]) === "user") {
      return getMessageText(messages[i]);
    }
  }

  return "";
}

function getSystemInstructions(body, messages) {
  let instructions = "";

  if (typeof body.systemInstruction === "string") {
    instructions = body.systemInstruction;
  } else if (body.systemInstruction?.parts) {
    instructions = body.systemInstruction.parts
      .map(part => part.text || "")
      .join("\n");
  } else if (typeof body.system === "string") {
    instructions = body.system;
  }

  const messageInstructions = messages
    .filter(message => getRole(message) === "system")
    .map(getMessageText)
    .filter(Boolean);

  return [
    instructions,
    ...messageInstructions
  ].filter(Boolean).join("\n\n");
}

// ======================================================
// MODEL RESPONSE HELPERS
// ======================================================

function parseJSON(text) {
  try {
    return JSON.parse(text);
  } catch {}

  const cleaned = text
    .replace(/```json/gi, "")
    .replace(/```/g, "")
    .trim();

  try {
    return JSON.parse(cleaned);
  } catch {}

  const start = cleaned.indexOf("{");
  const end = cleaned.lastIndexOf("}");

  if (start !== -1 && end > start) {
    try {
      return JSON.parse(cleaned.slice(start, end + 1));
    } catch {}
  }

  return null;
}

async function callCloudflareAI(env, model, messages, options = {}) {
  if (!env.AI) {
    throw new Error("Workers AI binding 'AI' is missing.");
  }

  const result = await env.AI.run(model, {
    messages: messages.map(message => ({
      role: message.role,
      content: message.content
    })),
    max_completion_tokens: options.maxTokens || 4096,
    temperature: options.temperature ?? 0.7
  });

  const response =
    result?.response ||
    result?.choices?.[0]?.message?.content ||
    "";

  if (typeof response !== "string" || !response.trim()) {
    throw new Error("Cloudflare AI returned an empty response.");
  }

  return response;
}



// ======================================================
// MODEL ROUTER
// ======================================================


async function callModel(env, modelKey, messages, options = {}) {
  const selectedModel = MODELS[modelKey];

  if (!selectedModel) {
    throw new Error(`Unknown model: ${modelKey}`);
  }

  return callCloudflareAI(env, selectedModel.model, messages, options);
}


// ======================================================
// MAIN WORKER
// ======================================================

export default {
  async fetch(request, env) {

    // CORS PREFLIGHT
    if (request.method === "OPTIONS") {
      return new Response(null, {
        status: 204,
        headers: CORS_HEADERS
      });
    }

    // HEALTH CHECK
    if (request.method === "GET") {
      return json({
        success: true,
        status: "Veditalk Worker is online.",
        version: "1.0",
        models: Object.keys(MODELS),
        imageGeneration: false
      });
    }

    if (request.method !== "POST") {
      return errorResponse(
        "Unsupported request method.",
        405
      );
    }

    try {

      const body = await request.json();

      const mode = body.mode || "chat";
      const modelKey = body.model || "glm";

      const rawMessages = Array.isArray(body.messages)
        ? body.messages
        : [];

      if (!MODELS[modelKey]) {
        return errorResponse(
          `Unknown model: ${modelKey}`,
          400
        );
      }

      const messages = normalizeMessages(rawMessages);

      const systemInstructions = getSystemInstructions(
        body,
        rawMessages
      );

      // IMAGE GENERATION
      // Disabled until Veditalk's image system is restored.

      if (mode === "generate") {
        return errorResponse(
          "Image generation is temporarily unavailable.",
          501
        );
      }

      // CLASSIFICATION

      if (mode === "classify") {

        const lastMessage = getLastUserMessage(rawMessages);

        if (!lastMessage) {
          return errorResponse(
            "No user message was provided.",
            400
          );
        }

        const prompt = `
You are Veditalk's request classifier.

Classify the user's request into exactly one category:

- chat: General questions and conversation.
- coding: Programming, debugging, code explanations,
  and software development.
- image: Explicit requests to generate an image.

Return ONLY valid JSON using this structure:

{
  "type": "chat",
  "prompt": "the user's request",
  "useReferenceImage": false
}

The type must be chat, coding, or image.
useReferenceImage must be a boolean.

User request:
${lastMessage}
`;

        const result = await callModel(
          env,
          modelKey,
          [{ role: "user", content: prompt }],
          {
            temperature: 0.1,
            maxTokens: 512
          }
        );

        const classification = parseJSON(result);

        const safeClassification =
          classification &&
          ["chat", "coding", "image"].includes(classification.type)
            ? {
                type: classification.type,
                prompt: typeof classification.prompt === "string"
                  ? classification.prompt
                  : lastMessage,
                useReferenceImage:
                  classification.useReferenceImage === true
              }
            : {
                type: "chat",
                prompt: lastMessage,
                useReferenceImage: false
              };

        return json({
          success: true,
          response: JSON.stringify(safeClassification)
        });
      }

      // TITLE GENERATION

      if (mode === "title") {

        const lastMessage = getLastUserMessage(rawMessages);

        if (!lastMessage) {
          return errorResponse(
            "No message available for title generation.",
            400
          );
        }

        const conversation = messages
          .slice(-8)
          .map(message => `${message.role === "assistant" ? "Veditalk" : "User"}: ${message.content}`)
          .join("\n");
        const titlePrompt = `
Name this conversation based on the actual topic or exchange below.

Requirements:
- Give it a specific, natural title of 2 to 6 words.
- For a greeting or casual chat, use a warm descriptive title such as Friendly Hello.
- Never use generic titles like New conversation, New convo, Chat, Conversation, or Untitled.
- No quotation marks, labels, or explanation. Return only the title.

Conversation:
${conversation || lastMessage}
`;

        const result = await callModel(
          env,
          modelKey,
          [{ role: "user", content: titlePrompt }],
          {
            temperature: 0.3,
            maxTokens: 60
          }
        );

        const title = result
          .trim()
          .replace(/^["']|["']$/g, "");

        if (/^(new\s+(conversation|convo)|chat|conversation|untitled)$/i.test(title)) {
          throw new Error("The AI returned a generic title. Please try again.");
        }

        return json({
          success: true,
          response: title,
          title
        });
      }

      // CHAT AND CODING

      if (mode !== "chat" && mode !== "coding") {
        return errorResponse(
          `Unsupported mode: ${mode}`,
          400
        );
      }

      if (!messages.length) {
        return errorResponse(
          "No messages were provided.",
          400
        );
      }

      let modeInstructions = "";

      if (mode === "coding") {
        modeInstructions = `
You are Veditalk, an expert programming assistant.

Help users understand, write, debug, and improve code.

Rules:
- Be accurate and practical.
- Explain important changes.
- Provide complete code when requested.
- Preserve existing functionality when editing projects.
- Never pretend code was tested if it was not.
- Do not invent libraries, APIs, or functions.
`;
      } else {
        modeInstructions = `
You are Veditalk, a helpful general AI assistant.

Be accurate, clear, friendly, and useful.
Follow the user's requested format.
Admit uncertainty when necessary.
`;
      }

      const finalSystemInstructions = [
        modeInstructions,
        systemInstructions
      ].filter(Boolean).join("\n\n");

      const finalMessages = [
        {
          role: "system",
          content: finalSystemInstructions
        },
        ...messages
      ];

      const result = await callModel(
        env,
        modelKey,
        finalMessages,
        {
          temperature: mode === "coding" ? 0.4 : 0.7,
          maxTokens: 4096,
          systemInstruction: finalSystemInstructions
        }
      );

      return json({
        success: true,
        response: result
      });

    } catch (error) {

      return errorResponse(
        error?.message || "An unexpected Worker error occurred.",
        500
      );

    }
  }
};
