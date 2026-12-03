import { describe, expect, it } from "vitest";
import {
  GatewayError,
  buildChatCompletionPayload,
  callChatCompletion,
  extractTokenUsage,
  fetchProviderModels,
  listPublicProviders,
  resolveProviderCredentials,
  runStage2Batch,
} from "@/lib/server/llm-gateway";
import {
  PROVIDER_IDS,
  Stage1RunRequestSchema,
  Stage2RunRequestSchema,
} from "@/types/studio";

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

  it("omits all unset optional keys including temperature when params is empty or partial (Review Focus #1)", () => {
    for (const providerId of PROVIDER_IDS) {
      const emptyPayload = buildChatCompletionPayload({
        providerId,
        modelId: "test-model",
        systemPrompt: "sys",
        userPrompt: "usr",
        params: {},
        includeResponseFormat: true,
      });

      expect(emptyPayload).toEqual({
        model: "test-model",
        messages: [
          { role: "system", content: "sys" },
          { role: "user", content: "usr" },
        ],
        response_format: { type: "json_object" },
      });
      expect("temperature" in emptyPayload).toBe(false);
      expect("top_p" in emptyPayload).toBe(false);
      expect("max_tokens" in emptyPayload).toBe(false);
      expect("max_completion_tokens" in emptyPayload).toBe(false);
      expect("presence_penalty" in emptyPayload).toBe(false);
      expect("frequency_penalty" in emptyPayload).toBe(false);
      expect("seed" in emptyPayload).toBe(false);
      expect("reasoning" in emptyPayload).toBe(false);
      expect("reasoning_effort" in emptyPayload).toBe(false);
      expect("thinking" in emptyPayload).toBe(false);
      expect("enable_thinking" in emptyPayload).toBe(false);
    }

    const partialPayload = buildChatCompletionPayload({
      providerId: "openrouter",
      modelId: "anthropic/claude-sonnet-4",
      systemPrompt: "   ",
      userPrompt: "usr",
      params: {
        topP: 0.9,
        temperature: undefined,
        maxTokens: Number.NaN,
      },
      includeResponseFormat: false,
    });

    expect(partialPayload).toEqual({
      model: "anthropic/claude-sonnet-4",
      messages: [{ role: "user", content: "usr" }],
      top_p: 0.9,
    });
    expect("temperature" in partialPayload).toBe(false);
    expect("response_format" in partialPayload).toBe(false);
    expect("max_tokens" in partialPayload).toBe(false);

    const zeroPayload = buildChatCompletionPayload({
      providerId: "openai",
      modelId: "gpt-4.1",
      systemPrompt: "sys",
      userPrompt: "usr",
      params: { temperature: 0, topP: 0, presencePenalty: 0, frequencyPenalty: 0, seed: 0 },
      includeResponseFormat: true,
    });
    expect(zeroPayload.temperature).toBe(0);
    expect(zeroPayload.top_p).toBe(0);
    expect(zeroPayload.presence_penalty).toBe(0);
    expect(zeroPayload.frequency_penalty).toBe(0);
    expect(zeroPayload.seed).toBe(0);
  });

  it("maps 7 params and reasoningEffort across all 6 providers per Spec Table 3", () => {
    const sharedParams = {
      temperature: 0.4,
      topP: 0.85,
      maxTokens: 2048,
      presencePenalty: 0.3,
      frequencyPenalty: -0.2,
      seed: 42,
    };

    // 1. openrouter
    const orOff = buildChatCompletionPayload({
      providerId: "openrouter",
      modelId: "m",
      systemPrompt: "s",
      userPrompt: "u",
      params: { ...sharedParams, reasoningEffort: "off" },
      includeResponseFormat: true,
    });
    expect(orOff.max_tokens).toBe(2048);
    expect("max_completion_tokens" in orOff).toBe(false);
    expect(orOff.reasoning).toEqual({ effort: "none" });
    expect("reasoning_effort" in orOff).toBe(false);
    expect(orOff.temperature).toBe(0.4);
    expect(orOff.top_p).toBe(0.85);
    expect(orOff.presence_penalty).toBe(0.3);
    expect(orOff.frequency_penalty).toBe(-0.2);
    expect(orOff.seed).toBe(42);

    const orHigh = buildChatCompletionPayload({
      providerId: "openrouter",
      modelId: "m",
      systemPrompt: "s",
      userPrompt: "u",
      params: { maxTokens: 1024, reasoningEffort: "high" },
      includeResponseFormat: false,
    });
    expect(orHigh.reasoning).toEqual({ effort: "high" });
    expect(orHigh.max_tokens).toBe(1024);

    // 2. openai
    const oaiOff = buildChatCompletionPayload({
      providerId: "openai",
      modelId: "gpt-5",
      systemPrompt: "s",
      userPrompt: "u",
      params: { ...sharedParams, reasoningEffort: "off" },
      includeResponseFormat: true,
    });
    expect(oaiOff.max_completion_tokens).toBe(2048);
    expect("max_tokens" in oaiOff).toBe(false);
    expect(oaiOff.reasoning_effort).toBe("none");

    const oaiHigh = buildChatCompletionPayload({
      providerId: "openai",
      modelId: "gpt-5",
      systemPrompt: "s",
      userPrompt: "u",
      params: { maxTokens: 1024, reasoningEffort: "high" },
      includeResponseFormat: true,
    });
    expect(oaiHigh.max_completion_tokens).toBe(1024);
    expect(oaiHigh.reasoning_effort).toBe("high");

    // 3. deepseek
    const dsOff = buildChatCompletionPayload({
      providerId: "deepseek",
      modelId: "deepseek-reasoner",
      systemPrompt: "s",
      userPrompt: "u",
      params: { maxTokens: 4096, reasoningEffort: "off" },
      includeResponseFormat: true,
    });
    expect(dsOff.max_tokens).toBe(4096);
    expect(dsOff.thinking).toEqual({ type: "disabled" });
    expect("reasoning_effort" in dsOff).toBe(false);

    const dsHigh = buildChatCompletionPayload({
      providerId: "deepseek",
      modelId: "deepseek-reasoner",
      systemPrompt: "s",
      userPrompt: "u",
      params: { maxTokens: 4096, reasoningEffort: "high" },
      includeResponseFormat: true,
    });
    expect(dsHigh.max_tokens).toBe(4096);
    expect(dsHigh.thinking).toEqual({ type: "enabled" });
    expect(dsHigh.reasoning_effort).toBe("high");

    // 4. qwen
    const qwenOff = buildChatCompletionPayload({
      providerId: "qwen",
      modelId: "qwen3-max",
      systemPrompt: "s",
      userPrompt: "u",
      params: { maxTokens: 2000, reasoningEffort: "off" },
      includeResponseFormat: true,
    });
    expect(qwenOff.max_tokens).toBe(2000);
    expect(qwenOff.enable_thinking).toBe(false);
    expect("reasoning_effort" in qwenOff).toBe(false);
    expect("thinking_budget" in qwenOff).toBe(false);

    const qwenHigh = buildChatCompletionPayload({
      providerId: "qwen",
      modelId: "qwen3-max",
      systemPrompt: "s",
      userPrompt: "u",
      params: { maxTokens: 2000, reasoningEffort: "high" },
      includeResponseFormat: true,
    });
    expect(qwenHigh.max_tokens).toBe(2000);
    expect(qwenHigh.enable_thinking).toBe(true);
    expect(qwenHigh.reasoning_effort).toBe("high");
    expect("thinking_budget" in qwenHigh).toBe(false);

    // 5. doubao
    const doubaoOff = buildChatCompletionPayload({
      providerId: "doubao",
      modelId: "doubao-1-5-thinking-pro",
      systemPrompt: "s",
      userPrompt: "u",
      params: { maxTokens: 3000, reasoningEffort: "off" },
      includeResponseFormat: true,
    });
    expect(doubaoOff.max_tokens).toBe(3000);
    expect(doubaoOff.thinking).toEqual({ type: "disabled" });
    expect("reasoning_effort" in doubaoOff).toBe(false);

    const doubaoHigh = buildChatCompletionPayload({
      providerId: "doubao",
      modelId: "doubao-1-5-thinking-pro",
      systemPrompt: "s",
      userPrompt: "u",
      params: { maxTokens: 3000, reasoningEffort: "high" },
      includeResponseFormat: true,
    });
    expect(doubaoHigh.max_tokens).toBe(3000);
    expect(doubaoHigh.thinking).toEqual({ type: "enabled" });
    expect(doubaoHigh.reasoning_effort).toBe("high");

    // 6. gemini
    const gemOff = buildChatCompletionPayload({
      providerId: "gemini",
      modelId: "gemini-2.5-flash",
      systemPrompt: "s",
      userPrompt: "u",
      params: { maxTokens: 1500, reasoningEffort: "off" },
      includeResponseFormat: true,
    });
    expect(gemOff.max_tokens).toBe(1500);
    expect(gemOff.reasoning_effort).toBe("none");

    const gemHigh = buildChatCompletionPayload({
      providerId: "gemini",
      modelId: "gemini-2.5-pro",
      systemPrompt: "s",
      userPrompt: "u",
      params: { maxTokens: 1500, reasoningEffort: "high" },
      includeResponseFormat: true,
    });
    expect(gemHigh.max_tokens).toBe(1500);
    expect(gemHigh.reasoning_effort).toBe("high");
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
      params: { temperature: 0.2 },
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
    expect(calls[0].body.temperature).toBe(0.2);
    expect(calls[0].body.response_format).toEqual({ type: "json_object" });
    expect(calls[1].body.response_format).toBeUndefined();
    expect(res.reasoningContent).toBe("深度思考回填");
    expect(res.usage?.total_tokens).toBe(30);
  });

  it("handles openai dual fallback (response_format -> max_completion_tokens -> max_tokens) and caps retries at 2 (Review Focus #1)", async () => {
    const calls: Record<string, unknown>[] = [];
    const dualSuccessFetch: typeof fetch = async (_input, init) => {
      const body = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
      calls.push(body);

      if (calls.length === 1) {
        return new Response(
          JSON.stringify({ error: { message: "response_format json_object unsupported" } }),
          { status: 400 },
        );
      }
      if (calls.length === 2) {
        return new Response(
          JSON.stringify({
            error: { message: "Unknown parameter: 'max_completion_tokens'. Use 'max_tokens'." },
          }),
          { status: 400 },
        );
      }
      return new Response(
        JSON.stringify({
          choices: [{ message: { content: "{\"ok\":true}" } }],
          usage: { prompt_tokens: 5, completion_tokens: 5, total_tokens: 10 },
        }),
        { status: 200 },
      );
    };

    const okRes = await callChatCompletion({
      providerId: "openai",
      modelId: "legacy-proxy-model",
      systemPrompt: "sys",
      userPrompt: "usr",
      params: { maxTokens: 512, seed: 7 },
      credentials: {
        apiKey: "oai-key",
        baseUrl: "https://proxy.example.com/v1",
        keySource: "user",
      },
      fetchImpl: dualSuccessFetch,
    });

    expect(okRes.content).toBe("{\"ok\":true}");
    expect(calls).toHaveLength(3);
    expect(calls[0].response_format).toEqual({ type: "json_object" });
    expect(calls[0].max_completion_tokens).toBe(512);
    expect("max_tokens" in calls[0]).toBe(false);
    expect("temperature" in calls[0]).toBe(false);

    expect("response_format" in calls[1]).toBe(false);
    expect(calls[1].max_completion_tokens).toBe(512);

    expect("response_format" in calls[2]).toBe(false);
    expect(calls[2].max_tokens).toBe(512);
    expect("max_completion_tokens" in calls[2]).toBe(false);
    expect(calls[2].seed).toBe(7);

    // Persistent 400s MUST NOT loop infinitely (max 2 retries / 3 attempts)
    const persistentCalls: Record<string, unknown>[] = [];
    const persistent400Fetch: typeof fetch = async (_input, init) => {
      persistentCalls.push(JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>);
      return new Response(
        JSON.stringify({
          error: {
            message:
              "Both response_format json_object and max_completion_tokens are rejected forever",
          },
        }),
        { status: 400 },
      );
    };

    await expect(
      callChatCompletion({
        providerId: "openai",
        modelId: "broken-proxy",
        systemPrompt: "sys",
        userPrompt: "usr",
        params: { maxTokens: 512 },
        credentials: {
          apiKey: "oai-secret",
          baseUrl: "https://api.openai.com/v1",
          keySource: "user",
        },
        fetchImpl: persistent400Fetch,
      }),
    ).rejects.toMatchObject({ code: "UPSTREAM_ERROR" });
    expect(persistentCalls.length).toBeLessThanOrEqual(3);
    expect(persistentCalls).toHaveLength(3);

    // Swaps max_tokens -> max_completion_tokens for non-openai proxy when requested, and does not ping-pong back
    const swapCalls: Record<string, unknown>[] = [];
    const swapFetch: typeof fetch = async (_input, init) => {
      swapCalls.push(JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>);
      if (swapCalls.length === 1) {
        return new Response(
          JSON.stringify({
            error: { message: "Unsupported 'max_tokens'. Please use 'max_completion_tokens'." },
          }),
          { status: 400 },
        );
      }
      return new Response(
        JSON.stringify({
          choices: [{ message: { content: "{\"swapped\":true}" } }],
        }),
        { status: 200 },
      );
    };

    const swappedRes = await callChatCompletion({
      providerId: "openrouter",
      modelId: "openai/o3",
      systemPrompt: "sys",
      userPrompt: "usr",
      params: { maxTokens: 256 },
      credentials: {
        apiKey: "or-key",
        baseUrl: "https://openrouter.ai/api/v1",
        keySource: "user",
      },
      fetchImpl: swapFetch,
    });
    expect(swappedRes.content).toBe("{\"swapped\":true}");
    expect(swapCalls).toHaveLength(2);
    expect(swapCalls[0].max_tokens).toBe(256);
    expect(swapCalls[1].max_completion_tokens).toBe(256);
    expect("max_tokens" in swapCalls[1]).toBe(false);

    // Also swaps max_tokens -> max_completion_tokens when 400 error only mentions 'max_tokens'
    const swapOnlyMaxTokensCalls: Record<string, unknown>[] = [];
    const swapOnlyMaxTokensFetch: typeof fetch = async (_input, init) => {
      swapOnlyMaxTokensCalls.push(
        JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>,
      );
      if (swapOnlyMaxTokensCalls.length === 1) {
        return new Response(
          JSON.stringify({
            error: { message: "Unsupported parameter: 'max_tokens'" },
          }),
          { status: 400 },
        );
      }
      return new Response(
        JSON.stringify({
          choices: [{ message: { content: "{\"swappedOnlyMaxTokens\":true}" } }],
        }),
        { status: 200 },
      );
    };

    const swappedOnlyRes = await callChatCompletion({
      providerId: "openrouter",
      modelId: "openai/o3-mini",
      systemPrompt: "sys",
      userPrompt: "usr",
      params: { maxTokens: 512 },
      credentials: {
        apiKey: "or-key",
        baseUrl: "https://openrouter.ai/api/v1",
        keySource: "user",
      },
      fetchImpl: swapOnlyMaxTokensFetch,
    });
    expect(swappedOnlyRes.content).toBe("{\"swappedOnlyMaxTokens\":true}");
    expect(swapOnlyMaxTokensCalls).toHaveLength(2);
    expect(swapOnlyMaxTokensCalls[0].max_tokens).toBe(512);
    expect("max_tokens" in swapOnlyMaxTokensCalls[1]).toBe(false);
    expect(swapOnlyMaxTokensCalls[1].max_completion_tokens).toBe(512);

    // Does NOT retry on max_completion_tokens text if params.maxTokens was not sent
    const noMaxTokensCalls: Record<string, unknown>[] = [];
    const noMaxTokensFetch: typeof fetch = async (_input, init) => {
      noMaxTokensCalls.push(JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>);
      return new Response(
        JSON.stringify({ error: { message: "max_completion_tokens invalid" } }),
        { status: 400 },
      );
    };
    await expect(
      callChatCompletion({
        providerId: "openai",
        modelId: "gpt-5",
        systemPrompt: "sys",
        userPrompt: "usr",
        params: {},
        credentials: {
          apiKey: "oai-key",
          baseUrl: "https://api.openai.com/v1",
          keySource: "user",
        },
        fetchImpl: noMaxTokensFetch,
      }),
    ).rejects.toMatchObject({ code: "UPSTREAM_ERROR" });
    expect(noMaxTokensCalls).toHaveLength(1);

    // Does NOT ping-pong maxTokensKey back if upstream keeps complaining about max_completion_tokens
    const pingPongCalls: Record<string, unknown>[] = [];
    const pingPongFetch: typeof fetch = async (_input, init) => {
      pingPongCalls.push(JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>);
      return new Response(
        JSON.stringify({ error: { message: "Neither max_tokens nor max_completion_tokens is valid" } }),
        { status: 400 },
      );
    };
    await expect(
      callChatCompletion({
        providerId: "openai",
        modelId: "gpt-5",
        systemPrompt: "sys",
        userPrompt: "usr",
        params: { maxTokens: 128 },
        credentials: {
          apiKey: "oai-key",
          baseUrl: "https://api.openai.com/v1",
          keySource: "user",
        },
        fetchImpl: pingPongFetch,
      }),
    ).rejects.toMatchObject({ code: "UPSTREAM_ERROR" });
    expect(pingPongCalls).toHaveLength(2);
    expect("max_completion_tokens" in pingPongCalls[0]).toBe(true);
    expect("max_tokens" in pingPongCalls[1]).toBe(true);
  });

  it("does not swallow upstream 400 errors caused by explicit user parameters (e.g. Gemini reasoning_effort/frequency_penalty)", async () => {
    const calls: Record<string, unknown>[] = [];
    const geminiErrorFetch: typeof fetch = async (_input, init) => {
      calls.push(JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>);
      return new Response(
        JSON.stringify({
          error: {
            message:
              "Invalid reasoning_effort 'none' and frequency_penalty is not supported for gemini-2.5-pro with key gem-secret-123",
          },
        }),
        { status: 400 },
      );
    };

    try {
      await callChatCompletion({
        providerId: "gemini",
        modelId: "gemini-2.5-pro",
        systemPrompt: "sys",
        userPrompt: "usr",
        params: { reasoningEffort: "off", frequencyPenalty: 0.5 },
        credentials: {
          apiKey: "gem-secret-123",
          baseUrl: "https://generativelanguage.googleapis.com/v1beta/openai",
          keySource: "user",
        },
        fetchImpl: geminiErrorFetch,
      });
      expect.unreachable("should throw");
    } catch (err) {
      expect(err).toBeInstanceOf(GatewayError);
      const gwErr = err as GatewayError;
      expect(gwErr.code).toBe("UPSTREAM_ERROR");
      expect(gwErr.detail).toContain("reasoning_effort");
      expect(gwErr.detail).not.toContain("gem-secret-123");
      expect(gwErr.detail).toContain("***");
    }

    expect(calls).toHaveLength(1);
    expect(calls[0].reasoning_effort).toBe("none");
    expect(calls[0].frequency_penalty).toBe(0.5);
  });

  it("runs multiple slots on the same providerId:modelId in parallel with independent params and preserves slotId (Review Focus #3)", async () => {
    const seenPayloads: Record<string, unknown>[] = [];
    const fakeFetch: typeof fetch = async (_input, init) => {
      const body = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
      seenPayloads.push(body);
      const temp = body.temperature;
      return new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  thinking_process: `temp=${String(temp)}`,
                  selected_tool: "add_charging_waypoint",
                  card_title: `T=${String(temp)}`,
                  card_body: "前方3.2km超充",
                  card_buttons: ["前往"],
                  broadcast_text: "规划充电",
                  urgency_level: "高",
                  reminder_level: "强弹窗",
                }),
              },
            },
          ],
          usage: { prompt_tokens: 10, completion_tokens: 20, total_tokens: 30 },
        }),
        { status: 200 },
      );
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
      slots: [
        {
          slotId: "slot_low_temp",
          providerId: "qwen",
          modelId: "qwen-max",
          params: { temperature: 0.2 },
        },
        {
          slotId: "slot_high_reasoning",
          providerId: "qwen",
          modelId: "qwen-max",
          params: { temperature: 0.8, reasoningEffort: "high" },
        },
      ],
      env: { QWEN_API_KEY: "qwen-key" },
      fetchImpl: fakeFetch,
    });

    expect(seenPayloads).toHaveLength(2);
    expect(seenPayloads[0]).toMatchObject({ model: "qwen-max", temperature: 0.2 });
    expect("enable_thinking" in seenPayloads[0]).toBe(false);
    expect(seenPayloads[1]).toMatchObject({
      model: "qwen-max",
      temperature: 0.8,
      enable_thinking: true,
      reasoning_effort: "high",
    });

    expect(batch.runs).toHaveLength(2);
    expect(batch.runs[0].ok).toBe(true);
    expect(batch.runs[0].slotId).toBe("slot_low_temp");
    expect(batch.runs[0].params).toEqual({ temperature: 0.2 });
    if (batch.runs[0].ok) {
      expect(batch.runs[0].result.card_title).toBe("T=0.2");
    }

    expect(batch.runs[1].ok).toBe(true);
    expect(batch.runs[1].slotId).toBe("slot_high_reasoning");
    expect(batch.runs[1].params).toEqual({ temperature: 0.8, reasoningEffort: "high" });
    if (batch.runs[1].ok) {
      expect(batch.runs[1].result.card_title).toBe("T=0.8");
    }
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
      slots: [
        {
          slotId: "slot_openai",
          providerId: "openai",
          modelId: "gpt-4.1",
          params: { temperature: 0.2 },
        },
        {
          slotId: "slot_deepseek",
          providerId: "deepseek",
          modelId: "deepseek-chat",
          params: { temperature: 0.2, reasoningEffort: "medium" },
        },
        {
          slotId: "slot_gemini",
          providerId: "gemini",
          modelId: "gemini-2.5-pro",
          params: {},
        },
      ],
      env: {
        OPENAI_API_KEY: "k1",
        DEEPSEEK_API_KEY: "k2",
        // gemini intentionally missing key
      },
      fetchImpl: fakeFetch,
    });

    expect(batch.runs).toHaveLength(3);
    expect(batch.runs[0].ok).toBe(true);
    expect(batch.runs[0].slotId).toBe("slot_openai");
    expect(batch.runs[0].params).toEqual({ temperature: 0.2 });
    expect(batch.runs[1].ok).toBe(false);
    expect(batch.runs[1].slotId).toBe("slot_deepseek");
    expect(batch.runs[1].params).toEqual({ temperature: 0.2, reasoningEffort: "medium" });
    if (!batch.runs[1].ok) {
      expect(batch.runs[1].errorCode).toBe("UPSTREAM_ERROR");
    }
    expect(batch.runs[2].ok).toBe(false);
    expect(batch.runs[2].slotId).toBe("slot_gemini");
    expect(batch.runs[2].params).toEqual({});
    if (!batch.runs[2].ok) {
      expect(batch.runs[2].errorCode).toBe("MISSING_API_KEY");
    }
  });

  it("validates Stage1RunRequestSchema and Stage2RunRequestSchema contracts", () => {
    const s1 = Stage1RunRequestSchema.safeParse({
      inputs: {
        systemPrompt: "s",
        userPrompt: "u",
        fenceData: "{}",
        dataSnapshot: "{}",
        knowledgeBase: "",
        candidateDomains: "",
        outputSchema: "{}",
      },
      target: { providerId: "openai", modelId: "gpt-4.1" },
      params: { temperature: 0.3, reasoningEffort: "low" },
    });
    expect(s1.success).toBe(true);

    const s2 = Stage2RunRequestSchema.safeParse({
      inputs: {
        stage1Result: {
          thinking_process: "t",
          recommended_scene: "scene",
          recommended_domain: "domain",
        },
        systemPrompt: "s",
        userPrompt: "u",
        skillName: null,
        skillContent: "",
        fenceData: "{}",
        dataSnapshot: "{}",
        outputSchema: "{}",
      },
      slots: [
        { slotId: "slot_1", providerId: "openrouter", modelId: "m1", params: {} },
        { slotId: "slot_2", providerId: "openrouter", modelId: "m1", params: { topP: 0.9 } },
      ],
    });
    expect(s2.success).toBe(true);

    const s2Empty = Stage2RunRequestSchema.safeParse({
      inputs: {
        stage1Result: {
          thinking_process: "t",
          recommended_scene: "scene",
          recommended_domain: "domain",
        },
        systemPrompt: "s",
        userPrompt: "u",
        skillName: null,
        skillContent: "",
        fenceData: "{}",
        dataSnapshot: "{}",
        outputSchema: "{}",
      },
      slots: [],
    });
    expect(s2Empty.success).toBe(false);

    const s2TooMany = Stage2RunRequestSchema.safeParse({
      inputs: {
        stage1Result: {
          thinking_process: "t",
          recommended_scene: "scene",
          recommended_domain: "domain",
        },
        systemPrompt: "s",
        userPrompt: "u",
        skillName: null,
        skillContent: "",
        fenceData: "{}",
        dataSnapshot: "{}",
        outputSchema: "{}",
      },
      slots: [1, 2, 3, 4, 5].map((n) => ({
        slotId: `slot_${n}`,
        providerId: "openrouter",
        modelId: "m1",
        params: {},
      })),
    });
    expect(s2TooMany.success).toBe(false);

    const s2DuplicateSlotId = Stage2RunRequestSchema.safeParse({
      inputs: {
        stage1Result: {
          thinking_process: "t",
          recommended_scene: "scene",
          recommended_domain: "domain",
        },
        systemPrompt: "s",
        userPrompt: "u",
        skillName: null,
        skillContent: "",
        fenceData: "{}",
        dataSnapshot: "{}",
        outputSchema: "{}",
      },
      slots: [
        { slotId: "slot_dup", providerId: "openrouter", modelId: "m1", params: {} },
        { slotId: "slot_dup", providerId: "openrouter", modelId: "m2", params: { temperature: 0.5 } },
      ],
    });
    expect(s2DuplicateSlotId.success).toBe(false);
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
