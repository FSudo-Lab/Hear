import { beforeEach, describe, expect, it } from "vitest";
import { createLocalApi, type KV } from "../lib/mock/server";

const kv = (): KV => {
  const values = new Map<string, string>();
  return {
    get: (key) => values.get(key) ?? null,
    set: (key, value) => void values.set(key, value),
    remove: (key) => void values.delete(key),
  };
};

let store: KV;
const as = async (email: string) => {
  const api = createLocalApi({ store, sessionStore: kv() });
  await api.signIn(email, "hear1234");
  return api;
};

beforeEach(() => {
  store = kv();
});

describe("maintenance mode", () => {
  it("allows only the System Admin to operate while enabled and records both transitions", async () => {
    const admin = await as("admin@demo.com");
    const expectedEndAt = new Date(Date.now() + 60 * 60_000).toISOString();
    const started = await admin.setMaintenance({
      enabled: true,
      message: "Deploying an update",
      expectedEndAt,
    });

    expect(started).toMatchObject({
      enabled: true,
      message: "Deploying an update",
      expectedEndAt,
      changedByLabel: "Alex Admin",
    });
    expect(started.changedAt).toBeTruthy();

    const employee = await as("ethan@demo.com");
    const employeeSession = await employee.getSession();
    expect(employeeSession?.user.email).toBe("ethan@demo.com");
    await expect(employee.getDashboard()).rejects.toThrow(/under maintenance/i);
    expect((await employee.getMaintenance()).enabled).toBe(true);
    await expect(employee.getSession()).resolves.toEqual(employeeSession);

    const ended = await admin.setMaintenance({ enabled: false });
    expect(ended).toMatchObject({ enabled: false, message: null, expectedEndAt: null });
    expect(ended.changedByLabel).toBe("Alex Admin");
    expect((await employee.getDashboard()).needsAction).toBeDefined();
    await expect(employee.getSession()).resolves.toEqual(employeeSession);

    await admin.setMaintenance({ enabled: true });
    await expect(employee.getSession()).resolves.toEqual(employeeSession);
    await expect(employee.getDashboard()).rejects.toThrow(/under maintenance/i);
    await admin.setMaintenance({ enabled: false });
    await expect(employee.getSession()).resolves.toEqual(employeeSession);
    expect((await employee.getDashboard()).needsAction).toBeDefined();

    const entries = await admin.listAudit();
    expect(entries.filter((entry) => entry.action.includes("maintenance mode"))).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ action: "Turned on maintenance mode", actorLabel: "Alex Admin" }),
        expect.objectContaining({
          action: "Turned off maintenance mode",
          actorLabel: "Alex Admin",
        }),
      ]),
    );
  });

  it("refuses maintenance controls from other roles and blocks sign-up", async () => {
    const admin = await as("admin@demo.com");
    await admin.setMaintenance({ enabled: true });

    const hr = await as("hr@demo.com");
    await expect(hr.setMaintenance({ enabled: false })).rejects.toThrow(/System Admin/);
    await expect(
      hr.signUp({
        name: "New Employee",
        email: "new@demo.com",
        password: "hear1234",
        acceptTerms: true,
      }),
    ).rejects.toThrow(/sign-up is temporarily closed/i);
  });

  it("rejects an expected end time in the past", async () => {
    const fixedNow = Date.parse("2026-12-18T07:00:00.000Z");
    const api = createLocalApi({ store, sessionStore: kv(), now: () => fixedNow });
    await api.signIn("admin@demo.com", "hear1234");

    await expect(
      api.setMaintenance({
        enabled: true,
        expectedEndAt: new Date(fixedNow - 60_000).toISOString(),
      }),
    ).rejects.toThrow(/future date and time/i);
  });
});
