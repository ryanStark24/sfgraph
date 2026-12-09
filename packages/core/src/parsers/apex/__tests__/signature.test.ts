import { describe, expect, it } from "vitest";
import { normalizeParamType, signatureKey } from "../signature.js";

describe("normalizeParamType", () => {
  it("is case-insensitive, drops names, final and generic whitespace; keeps Id != String", () => {
    expect(normalizeParamType("final Map<String, List<Id>> m")).toBe("map<string,list<id>>");
    expect(normalizeParamType("System.String s")).toBe("string");
    expect(normalizeParamType("List<Schema.Account> a")).toBe("list<account>");
    expect(normalizeParamType("ns.Foo f", "NS")).toBe("foo");
    expect(signatureKey(["Id a"])).not.toBe(signatureKey(["String a"]));
    expect(signatureKey(["STRING a", "Integer b"])).toBe("string,integer");
  });
});
