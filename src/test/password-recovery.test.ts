import { describe, expect, it, vi } from "vitest";

import { openResetPageOnRecovery } from "@/lib/supabase/client";

/** Runs the recovery handler for a page address and reports where it sends the browser. */
function arriveAt(href: string, event: string) {
  let emit = (_event: string) => {};
  const replace = vi.fn();
  openResetPageOnRecovery(
    {
      onAuthStateChange: (cb) => {
        emit = cb;
      },
    },
    { href, replace },
  );
  emit(event);
  return replace;
}

describe("Password reset links", () => {
  it("opens the reset form when the link lands on another page", () => {
    const replace = arriveAt("https://hear.test/?code=abc", "PASSWORD_RECOVERY");
    expect(replace).toHaveBeenCalledWith("/reset-password?token=email");
  });

  it("stays put when the link already opened the reset form", () => {
    const replace = arriveAt(
      "https://hear.test/reset-password?token=email&code=abc",
      "PASSWORD_RECOVERY",
    );
    expect(replace).not.toHaveBeenCalled();
  });

  it("leaves other tabs alone: Supabase repeats the event in every open tab", () => {
    expect(arriveAt("https://hear.test/dashboard", "PASSWORD_RECOVERY")).not.toHaveBeenCalled();
  });

  it("ignores ordinary sign-ins, such as a confirmed sign-up", () => {
    expect(arriveAt("https://hear.test/?code=abc", "SIGNED_IN")).not.toHaveBeenCalled();
  });
});
