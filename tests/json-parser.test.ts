import { describe, expect, it } from "vitest";
import { ParseModelOutputError, parseStage1Output, parseStage2Output } from "@/lib/server/json-parser";

describe("json-parser", () => {
  it("parses clean Stage 1 JSON", () => {
    const out = parseStage1Output(
      JSON.stringify({
        thinking_process: "SOC 14% 低于安全阈值",
        recommended_scene: "晚高峰低电量沿途补能",
        recommended_domain: "充电规划域",
      }),
    );
    expect(out.recommended_domain).toBe("充电规划域");
  });

  it("extracts JSON from markdown code fences and surrounding prose", () => {
    const raw = `思考如下：\n\`\`\`json\n{\n  "thinking_process": "综合判断需要补能",\n  "recommended_scene": "低电量补能",\n  "recommended_domain": "充电规划域"\n}\n\`\`\`\n以上为最终结果。`;
    const out = parseStage1Output(raw);
    expect(out.recommended_scene).toBe("低电量补能");
  });

  it("falls back to reasoning_content when thinking_process is empty", () => {
    const out = parseStage2Output(
      JSON.stringify({
        thinking_process: "",
        selected_tool: "add_charging_waypoint",
        card_title: "前方3.2km有空闲超充",
        card_body: "当前电量14%，推荐加为途经点",
        card_buttons: "加为途经点，暂不充电",
        broadcast_text: "电量较低，前方三点二公里有空闲快充桩，需要加为途经点吗",
        urgency_level: "高",
        reminder_level: "强弹窗",
      }),
      "从 reasoning_content 回填的深度推理过程",
    );
    expect(out.thinking_process).toBe("从 reasoning_content 回填的深度推理过程");
    expect(out.card_buttons).toEqual(["加为途经点", "暂不充电"]);
  });

  it("normalizes array card_buttons and rejects missing required business keys", () => {
    const valid = parseStage2Output(
      `结果如下 {"thinking_process":"ok","selected_tool":"tool1","card_title":"title","card_body":"body","card_buttons":["A","B"],"broadcast_text":"say","urgency_level":"中","reminder_level":"轻提示"}`,
    );
    expect(valid.card_buttons).toEqual(["A", "B"]);

    expect(() =>
      parseStage1Output(
        JSON.stringify({
          thinking_process: "only thinking",
          recommended_scene: "scene",
        }),
      ),
    ).toThrow(ParseModelOutputError);
  });

  it("throws ParseModelOutputError preserving rawContent for non-JSON output", () => {
    const badText = "我认为应该推荐充电，但忘记输出 JSON 格式了。";
    try {
      parseStage1Output(badText);
      expect.unreachable("should have thrown");
    } catch (err) {
      expect(err).toBeInstanceOf(ParseModelOutputError);
      expect((err as ParseModelOutputError).rawContent).toBe(badText);
    }
  });
});
