import { describe, it, expect } from "vitest";
import type { Cookies } from "@sveltejs/kit";
import { load } from "./+page.server";

function cookiesWith(values: Record<string, string>): Cookies {
  return { get: (name: string) => values[name] } as Cookies;
}

function runLoad(values: Record<string, string>) {
  return load({ cookies: cookiesWith(values) } as Parameters<typeof load>[0]);
}

describe("home page server load", () => {
  it("sends a signed-in visitor who last chose the overview to it", () => {
    expect(() => runLoad({ session_id: "session", home_view: "overview" })).toThrow(expect.objectContaining({ status: 307, location: "/overview" }));
  });

  it("shows the list to a visitor who last chose the list", () => {
    expect(runLoad({ session_id: "session", home_view: "list" })).toEqual({});
  });

  it("shows the list when no view has been chosen yet", () => {
    expect(runLoad({ session_id: "session" })).toEqual({});
  });

  it("shows the list to a signed-out visitor whatever was chosen", () => {
    expect(runLoad({ home_view: "overview" })).toEqual({});
  });
});
