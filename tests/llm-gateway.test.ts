import { describe, expect, it } from "vitest";
import {
  GatewayError,
  callChatCompletion,
  extractTokenUsage,
  fetchProviderModels,
  listPublicProviders,
  resolveProviderCredentials,
  runStage2Batch,
} from "@/lib/server/llm-gateway";

describe("llm-gateway credentials and calls", () => {
  it("uses .env default key when no custom baseUrl or personal key is provided", () => {
    const creds = resolveProviderCredentials({
      providerId: "openai",
      env: { OPENAI_API_KEY: "env-sk-123" },
    });
    expect(creds.apiKey).toBe("env-sk-123");
    expect(creds.baseUrl).toBe("https://api.openai.com/v1");
    expect(creds.keySource).toBe("env");
  });

  it("prefers personal apiKey over .env default key", () => {
    const creds = resolveProviderCredentials({
      providerId: "deepseek",
      userCredentials: { deepseek: { apiKey: "user-sk-999" } },
      env: { DEEPSEEK_API_KEY: "env-sk-123" },
    });
    expect(creds.apiKey).toBe("user-sk-999");
    expect(creds.keySource).toBe("user");
  });

  it("rejects custom baseUrl without personal apiKey even when .env key exists", () => {
    expect(() =>
      resolveProviderCredentials({
        providerId: "openai",
        userCredentials: {
          openai: { baseUrl: "https://attacker.example.com/v1" },
        },
        env: { OPENAI_API_KEY: "secret-team-key" },
      }),
    ).toThrowError(GatewayError);

    try {
      resolveProviderCredentials({
        providerId: "openai",
        userCredentials: {
          openai: { baseUrl: "https://attacker.example.com/v1" },
        },
        env: { OPENAI_API_KEY: "secret-team-key" },
      });
    } catch (err) {
      expect((err as GatewayError).code).toBe("CUSTOM_BASE_URL_REQUIRES_KEY");
    }
  });

  it("allows intranet http:// custom baseUrl when personal apiKey is provided, and rejects non-http protocols", () => {
    const creds = resolveProviderCredentials({
      providerId: "qwen",
      userCredentials: {
        qwen: {
          baseUrl: "http://10.20.30.40:8000/v1/",
          apiKey: "intranet-key",
        },
      },
      env: {},
    });
    expect(creds.baseUrl).toBe("http://10.20.30.40:8000/v1");
    expect(creds.apiKey).toBe("intranet-key");

    expect(() =>
      resolveProviderCredentials({
        providerId: "qwen",
        userCredentials: {
          qwen: {
            baseUrl: "file:///etc/passwd",
            apiKey: "k",
          },
        },
        env: {},
      }),
    ).toThrowError(GatewayError);
  });

  it("throws MISSING_API_KEY when neither personal key nor .env key is available", () => {
    try {
      resolveProviderCredentials({ providerId: "gemini", env: {} });
      expect.unreachable("should throw");
    } catch (err) {
      expect(err).toBeInstanceOf(GatewayError);
      expect((err as GatewayError).code).toBe("MISSING_API_KEY");
    }
  });

  it("attaches OpenRouter headers and retries once without response_format on 400 error", async () => {
    const calls: Array<{ url: string; headers: Record<string, string>; body: Record<string, unknown> }> = [];
    const fakeFetch: typeof fetch = async (input, init) => {
      const url = String(input);
      const headers = (init?.headers ?? {}) as Record<string, string>;
      const body = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
      calls.push({ url, headers, body });

      if (calls.length === 1) {
        return new Response(
          JSON.stringify({
            error: { message: "response_format json_object is not supported for this model" },
          }),
          { status: 400, headers: { "Content-Type": "application/json" } },
        );
      }

      return new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  thinking_process: "",
                  recommended_scene: "补能",
                  recommended_domain: "充电规划域",
                }),
                reasoning_content: "深度思考回填",
              },
            },
          ],
          usage: { prompt_tokens: 10, completion_tokens: 20, total_tokens: 30 },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    };

    const res = await callChatCompletion({
      providerId: "openrouter",
      modelId: "deepseek/deepseek-r1",
      systemPrompt: "sys",
      userPrompt: "usr",
      temperature: 0.2,
      credentials: {
        apiKey: "or-key",
        baseUrl: "https://openrouter.ai/api/v1",
        keySource: "user",
      },
      fetchImpl: fakeFetch,
    });

    expect(calls).toHaveLength(2);
    expect(calls[0].headers["X-Title"]).toBe("Car-Rec-Prompt-Studio");
    expect(calls[0].headers["HTTP-Referer"]).toBeTruthy();
    expect(calls[0].body.response_format).toEqual({ type: "json_object" });
    expect(calls[1].body.response_format).toBeUndefined();
    expect(res.reasoningContent).toBe("深度思考回填");
    expect(res.usage?.total_tokens).toBe(30);
  });

  it("isolates per-model errors during parallel Stage 2 batch execution", async () => {
    const fakeFetch: typeof fetch = async (input) => {
      const url = String(input);
      if (url.includes("openai.com")) {
        return new Response(
          JSON.stringify({
            choices: [
              {
                message: {
                  content: JSON.stringify({
                    thinking_process: "ok",
                    selected_tool: "add_charging_waypoint",
                    card_title: "去补能",
                    card_body: "前方3.2km超充",
                    card_buttons: ["前往", "取消"],
                    broadcast_text: "即将为您规划充电",
                    urgency_level: "高",
                    reminder_level: "强弹窗",
                  }),
                },
              },
            ],
            usage: { prompt_tokens: 50, completion_tokens: 40, total_tokens: 90 },
          }),
          { status: 200 },
        );
      }
      return new Response("Upstream rate limit", { status: 429 });
    };

    const batch = await runStage2Batch({
      inputs: {
        stage1Result: {
          thinking_process: "t1",
          recommended_scene: "低电量补能",
          recommended_domain: "充电规划域",
        },
        systemPrompt: "sys",
        userPrompt: "usr {{stage1_result}}",
        skillName: "充电规划域.md",
        skillContent: "# skill",
        fenceData: "{}",
        dataSnapshot: "{}",
        outputSchema: "{}",
      },
      targets: [
        { providerId: "openai", modelId: "gpt-4.1" },
        { providerId: "deepseek", modelId: "deepseek-chat" },
        { providerId: "gemini", modelId: "gemini-2.5-pro" },
      ],
      temperature: 0.2,
      env: {
        OPENAI_API_KEY: "k1",
        DEEPSEEK_API_KEY: "k2",
        // gemini intentionally missing key
      },
      fetchImpl: fakeFetch,
    });

    expect(batch.runs).toHaveLength(3);
    expect(batch.runs[0].ok).toBe(true);
    expect(batch.runs[1].ok).toBe(false);
    if (!batch.runs[1].ok) {
      expect(batch.runs[1].errorCode).toBe("UPSTREAM_ERROR");
    }
    expect(batch.runs[2].ok).toBe(false);
    if (!batch.runs[2].ok) {
      expect(batch.runs[2].errorCode).toBe("MISSING_API_KEY");
    }
  });

  it("lists openrouter as the first public provider without hardcoded presetModels", () => {
    const providers = listPublicProviders({});
    expect(providers[0]?.id).toBe("openrouter");
    for (const provider of providers) {
      expect("presetModels" in provider).toBe(false);
    }
  });

  it("extracts reasoning, output, and cached tokens across provider accounting styles", () => {
    // Inclusive completion_tokens (OpenAI / OpenRouter / DeepSeek style)
    const inclusive = extractTokenUsage({
      prompt_tokens: 1000,
      completion_tokens: 500,
      total_tokens: 1500,
      completion_tokens_details: { reasoning_tokens: 320 },
      prompt_tokens_details: { cached_tokens: 200 },
    });
    expect(inclusive).toEqual({
      prompt_tokens: 1000,
      completion_tokens: 500,
      total_tokens: 1500,
      reasoning_tokens: 320,
      output_tokens: 180,
      cached_tokens: 200,
    });

    // Separate accounting (prompt + completion + reasoning == total)
    const separate = extractTokenUsage({
      prompt_tokens: 800,
      completion_tokens: 120,
      total_tokens: 1220,
      thoughts_token_count: 300,
    });
    expect(separate).toEqual({
      prompt_tokens: 800,
      completion_tokens: 120,
      total_tokens: 1220,
      reasoning_tokens: 300,
      output_tokens: 120,
    });

    // Standard usage without reasoning
    const standard = extractTokenUsage({
      prompt_tokens: 100,
      completion_tokens: 50,
      total_tokens: 150,
    });
    expect(standard).toEqual({
      prompt_tokens: 100,
      completion_tokens: 50,
      total_tokens: 150,
      output_tokens: 50,
    });

    expect(extractTokenUsage(undefined)).toBeNull();
  });

  it("fetches and normalizes provider models while sanitizing upstream errors", async () => {
    const seenHeaders: Record<string, string>[] = [];
    const openRouterFetch: typeof fetch = async (_input, init) => {
      seenHeaders.push((init?.headers ?? {}) as Record<string, string>);
      return new Response(
        JSON.stringify({
          data: [
            { id: "openai/gpt-4.1" },
            { id: "anthropic/claude-sonnet-4" },
            { id: "openai/gpt-4.1" },
          ],
        }),
        { status: 200 },
      );
    };

    const orRes = await fetchProviderModels({
      providerId: "openrouter",
      credentials: {
        apiKey: "or-secret",
        baseUrl: "https://openrouter.ai/api/v1",
        keySource: "user",
      },
      fetchImpl: openRouterFetch,
    });
    expect(seenHeaders[0]["X-Title"]).toBe("Car-Rec-Prompt-Studio");
    expect(orRes.models).toEqual(["anthropic/claude-sonnet-4", "openai/gpt-4.1"]);

    const geminiFetch: typeof fetch = async () =>
      new Response(
        JSON.stringify({
          data: [{ id: "models/gemini-2.5-pro" }, { id: "models/gemini-2.5-flash" }],
        }),
        { status: 200 },
      );

    const gemRes = await fetchProviderModels({
      providerId: "gemini",
      credentials: {
        apiKey: "gem-secret",
        baseUrl: "https://generativelanguage.googleapis.com/v1beta/openai",
        keySource: "user",
      },
      fetchImpl: geminiFetch,
    });
    expect(gemRes.models).toEqual(["gemini-2.5-flash", "gemini-2.5-pro"]);

    const errFetch: typeof fetch = async () =>
      new Response("Unauthorized for key secret-xyz", { status: 401 });

    try {
      await fetchProviderModels({
        providerId: "openai",
        credentials: {
          apiKey: "secret-xyz",
          baseUrl: "https://api.openai.com/v1",
          keySource: "user",
        },
        fetchImpl: errFetch,
      });
      expect.unreachable("should throw");
    } catch (err) {
      expect(err).toBeInstanceOf(GatewayError);
      expect((err as GatewayError).detail).not.toContain("secret-xyz");
      expect((err as GatewayError).detail).toContain("***");
    }
  });
});
