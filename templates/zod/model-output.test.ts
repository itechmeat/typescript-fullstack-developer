import { describe, expect, test } from "bun:test";

import { Answer, answerJsonSchema, parseModelOutput } from "./model-output.ts";

describe("answerJsonSchema", () => {
  test("is closed and requires every field", () => {
    expect(answerJsonSchema).toMatchObject({
      type: "object",
      additionalProperties: false,
      required: ["verdict", "reasons", "followUp"],
    });
  });

  test("carries the descriptions", () => {
    expect(answerJsonSchema).toMatchObject({
      properties: { verdict: { description: "The decision" } },
    });
  });
});

describe("parseModelOutput", () => {
  test("a valid answer is typed", () => {
    const result = parseModelOutput(
      Answer,
      '{"verdict":"approve","reasons":["fits"],"followUp":null}',
    );
    expect(result).toEqual({
      ok: true,
      value: { verdict: "approve", reasons: ["fits"], followUp: null },
    });
  });

  test("text that is not JSON gives feedback", () => {
    const result = parseModelOutput(Answer, "Sure! Here is the JSON: {");
    expect(result.ok).toBe(false);
  });

  test("a wrong shape gives feedback naming the field", () => {
    const result = parseModelOutput(
      Answer,
      '{"verdict":"maybe","reasons":[],"followUp":null,"extra":1}',
    );
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.feedback).toContain("verdict");
    expect(result.feedback).toContain("reasons");
    expect(result.feedback).toContain("extra");
  });

  test("the feedback on a large wrong answer stays short", () => {
    const result = parseModelOutput(Answer, JSON.stringify({ ["x".repeat(50_000)]: 1 }));
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.feedback.length).toBeLessThan(2100);
  });
});
