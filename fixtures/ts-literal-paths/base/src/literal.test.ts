import { describe, expect, it } from "vitest";
import { sizes } from "./a,b";
import { price } from "./routes/[id]/price";

describe("literal paths", () => {
  it("exports values", () => {
    expect(sizes).toBeDefined();
    expect(price(5)).toBeDefined();
  });
});
