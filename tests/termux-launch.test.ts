import { describe, it, expect } from "vitest";
import { termuxIntentUrl, TERMUX_FDROID_URL } from "@/lib/termux-launch";

describe("termux-launch", () => {
  it("base intent URL targets TermuxActivity", () => {
    const url = termuxIntentUrl();
    expect(url).toContain("package=com.termux");
    expect(url).toContain("com.termux/.app.TermuxActivity");
    expect(url.startsWith("intent://")).toBe(true);
  });

  it("with script targets RUN_COMMAND service", () => {
    const url = termuxIntentUrl({ script: "boot.sh", args: "--verbose" });
    expect(url).toContain("RUN_COMMAND");
    expect(url).toContain("RunCommandService");
    expect(url).toContain(encodeURIComponent("--verbose"));
  });

  it("F-Droid fallback URL is reachable in form", () => {
    expect(TERMUX_FDROID_URL).toMatch(/^https:\/\/f-droid\.org\//);
  });
});
