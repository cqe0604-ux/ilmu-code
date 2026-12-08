import { describe, expect, it } from "vitest";
import { mapTempToServerIds } from "./billMutations";

describe("mapTempToServerIds", () => {
  it("maps payload ids to row ids positionally", () => {
    const map = mapTempToServerIds(
      [{ id: "t1" }, { id: "t2" }, { id: "t3" }],
      [{ id: "s1" }, { id: "s2" }, { id: "s3" }],
    );
    expect(map.get("t1")).toBe("s1");
    expect(map.get("t2")).toBe("s2");
    expect(map.get("t3")).toBe("s3");
    expect(map.size).toBe(3);
  });

  it("stops at the shorter of the two lists", () => {
    const map = mapTempToServerIds(
      [{ id: "t1" }, { id: "t2" }, { id: "t3" }],
      [{ id: "s1" }],
    );
    expect(map.get("t1")).toBe("s1");
    expect(map.has("t2")).toBe(false);
    expect(map.has("t3")).toBe(false);
  });

  it("handles empty inputs", () => {
    expect(mapTempToServerIds([], []).size).toBe(0);
    expect(mapTempToServerIds([{ id: "t1" }], []).size).toBe(0);
  });
});
