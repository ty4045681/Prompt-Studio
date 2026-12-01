import crypto from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  computeStage2InputHash,
  detectStage1VariableUsage,
  detectStage2VariableUsage,
  renderStage1Prompt,
  renderStage2Prompt,
  sha256Hex,
} from "@/lib/prompt-engine";
import type { Stage1Inputs, Stage2Inputs } from "@/types/studio";

describe("prompt-engine", () => {
  const baseStage1: Stage1Inputs = {
    systemPrompt: "Sys {{candidate_domains}}",
    userPrompt: "User {{fence_data}} and {{data_snapshot}}",
    fenceData: '{"fence":"A"}',
    dataSnapshot: '{"soc":14}',
    knowledgeBase: "Rule 1",
    candidateDomains: "充电规划域\n座舱舒适域",
    outputSchema: '{"recommended_domain":"string"}',
  };

  it("substitutes placeholders in system and user prompts and appends unreferenced non-empty inputs", () => {
    const rendered = renderStage1Prompt(baseStage1);
    expect(rendered.system).toBe("Sys 充电规划域\n座舱舒适域");
    expect(rendered.user).toContain('User {"fence":"A"} and {"soc":14}');
    expect(rendered.user).toContain("## 官方标准知识库\nRule 1");
    expect(rendered.user).toContain('## 输出格式规范\n{"recommended_domain":"string"}');
    expect(rendered.usedVariables).toEqual(["fence_data", "data_snapshot", "candidate_domains"]);
    expect(rendered.appendedVariables).toEqual(["knowledge_base", "output_schema"]);
  });

  it("skips empty unreferenced fields when appending", () => {
    const rendered = renderStage1Prompt({
      ...baseStage1,
      knowledgeBase: "   ",
      outputSchema: "",
    });
    expect(rendered.user).not.toContain("## 官方标准知识库");
    expect(rendered.user).not.toContain("## 输出格式规范");
    expect(rendered.appendedVariables).toEqual([]);
  });

  it("reports dual-state variable usage cleanly for Stage 1 and Stage 2", () => {
    const s1Usage = detectStage1VariableUsage(baseStage1);
    expect(s1Usage.usedVariables).toEqual(["fence_data", "data_snapshot", "candidate_domains"]);
    expect(s1Usage.appendedVariables).toEqual(["knowledge_base", "output_schema"]);

    const s2Inputs: Stage2Inputs = {
      stage1Result: {
        thinking_process: "t1",
        recommended_scene: "低电量补能",
        recommended_domain: "充电规划域",
      },
      systemPrompt: "S2 {{skill_doc}}",
      userPrompt: "Result: {{stage1_result}}",
      skillName: "充电规划域.md",
      skillContent: "# Skill",
      fenceData: '{"f":1}',
      dataSnapshot: "",
      outputSchema: '{"card_title":"string"}',
    };
    const s2Rendered = renderStage2Prompt(s2Inputs);
    const s2Usage = detectStage2VariableUsage(s2Inputs);
    expect(s2Rendered.system).toBe("S2 [Skill 文档: 充电规划域.md]\n# Skill");
    expect(sha256Hex("hello-车载推荐-123")).toBe(
      crypto.createHash("sha256").update("hello-车载推荐-123").digest("hex"),
    );
    expect(s2Rendered.user).toContain('"recommended_domain": "充电规划域"');
    expect(s2Rendered.user).toContain('## 围栏数据\n{"f":1}');
    expect(s2Rendered.user).not.toContain("## 真实数据快照");
    expect(s2Usage.usedVariables).toEqual(["stage1_result", "skill_doc"]);
    expect(s2Usage.appendedVariables).toEqual(["fence_data", "output_schema"]);
  });

  it("computes deterministic input_hash across CRLF/LF and key ordering in stage1Result", () => {
    const a: Stage2Inputs = {
      stage1Result: {
        thinking_process: "line1\r\nline2",
        recommended_scene: "晚高峰低电量补能",
        recommended_domain: "充电规划域",
      },
      systemPrompt: "sys\r\nprompt",
      userPrompt: "usr",
      skillName: "充电规划域.md",
      skillContent: "# Skill\r\nRule",
      fenceData: '{"a":1}',
      dataSnapshot: '{"b":2}',
      outputSchema: '{"c":3}',
    };

    const b: Stage2Inputs = {
      ...a,
      stage1Result: {
        recommended_domain: "充电规划域",
        recommended_scene: "晚高峰低电量补能",
        thinking_process: "line1\nline2",
      },
      systemPrompt: "sys\nprompt",
      skillContent: "# Skill\nRule",
    };

    const hashA = computeStage2InputHash(a);
    const hashB = computeStage2InputHash(b);
    expect(hashA).toBe(hashB);
    expect(hashA).toHaveLength(64);

    // Changing any of the 7 inputs changes the hash
    expect(computeStage2InputHash({ ...a, skillName: "路线护航域.md" })).not.toBe(hashA);
    expect(computeStage2InputHash({ ...a, fenceData: '{"a":2}' })).not.toBe(hashA);
    expect(computeStage2InputHash({ ...a, userPrompt: "usr2" })).not.toBe(hashA);
  });
});
