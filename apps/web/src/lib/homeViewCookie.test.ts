import { describe, it, expect } from "vitest";
import { homeViewCookie } from "./homeViewCookie";

describe("homeViewCookie", () => {
  it("stores the view for the whole site", () => {
    const cookie = homeViewCookie("overview");

    expect(cookie.startsWith("home_view=overview;")).toBe(true);
    expect(cookie).toContain("path=/");
  });
});
