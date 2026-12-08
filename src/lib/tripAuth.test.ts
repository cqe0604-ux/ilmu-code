import { describe, expect, it } from "vitest";
import { canEditTrip, tripPermission } from "./tripAuth";

const trip = (overrides: Partial<{ ownerId: string; allowCollaboration: boolean }> = {}) => ({
  ownerId: "owner",
  allowCollaboration: false,
  ...overrides,
});

const members = (rows: Array<Partial<{ userId: string | null; role: string }>>) =>
  rows.map((r) => ({ userId: r.userId ?? null, role: r.role ?? "viewer" }));

describe("tripPermission", () => {
  it("owner is always owner, even with no member row", () => {
    expect(tripPermission(trip(), [], "owner")).toBe("owner");
    expect(tripPermission(trip({ allowCollaboration: true }), [], "owner")).toBe("owner");
  });

  it("signed-out user is a guest", () => {
    expect(tripPermission(trip({ allowCollaboration: true }), members([{ userId: "b", role: "collaborator" }]), null)).toBe("guest");
  });

  it("collaborator role + switch on => collaborator", () => {
    const ms = members([{ userId: "b", role: "collaborator" }]);
    expect(tripPermission(trip({ allowCollaboration: true }), ms, "b")).toBe("collaborator");
  });

  it("collaborator role but switch off => viewer", () => {
    const ms = members([{ userId: "b", role: "collaborator" }]);
    expect(tripPermission(trip({ allowCollaboration: false }), ms, "b")).toBe("viewer");
  });

  it("viewer role + switch on => viewer", () => {
    const ms = members([{ userId: "c", role: "viewer" }]);
    expect(tripPermission(trip({ allowCollaboration: true }), ms, "c")).toBe("viewer");
  });

  it("signed-in non-member is viewer (switch state irrelevant)", () => {
    expect(tripPermission(trip({ allowCollaboration: true }), [], "stranger")).toBe("viewer");
  });
});

describe("canEditTrip", () => {
  it("true for owner and collaborator only", () => {
    expect(canEditTrip("owner")).toBe(true);
    expect(canEditTrip("collaborator")).toBe(true);
    expect(canEditTrip("viewer")).toBe(false);
    expect(canEditTrip("guest")).toBe(false);
  });
});
