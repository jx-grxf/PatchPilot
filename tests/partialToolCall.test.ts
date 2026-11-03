import { describe, expect, it } from "vitest";
import { readPartialArguments, readPartialToolCallText, textBeforeToolCall } from "../src/core/partialToolCall.js";

describe("readPartialArguments", () => {
  it("reads a path and a body cut off mid-string", () => {
    expect(readPartialArguments('{"path": "index.html", "content": "<h1>Hi</h1>\\n<p>wor')).toEqual({ path: "index.html", body: "<h1>Hi</h1>\n<p>wor" });
  });

  it("does not break on a dangling escape", () => {
    expect(readPartialArguments('{"path":"a","content":"x\\')).toEqual({ path: "a", body: "x" });
  });

  it("shows both halves of an edit, and the old text while only it has arrived", () => {
    expect(readPartialArguments('{"path":"a.ts","old_string":"a\\nb","new_string":"c')).toMatchObject({ body: "- a\n- b\n+ c" });
    expect(readPartialArguments('{"path":"a.ts","old_string":"const x')).toMatchObject({ body: "- const x" });
  });
});

describe("readPartialToolCallText", () => {
  it("reads the Qwen3-Coder XML form", () => {
    const text = "Creating it.\n<tool_call>\n<function=write>\n<parameter=path>\nnotes.md\n</parameter>\n<parameter=content>\n# Notes\n- one";
    expect(readPartialToolCallText(text)).toEqual({ name: "write", path: "notes.md", body: "# Notes\n- one" });
    expect(textBeforeToolCall(text)).toBe("Creating it.\n");
  });

  it("reads the Hermes JSON form", () => {
    expect(readPartialToolCallText('<tool_call>\n{"name": "write", "arguments": {"path": "a.txt", "content": "he')).toEqual({ name: "write", path: "a.txt", body: "he" });
  });

  it("shows an XML edit before new_string starts", () => {
    const text = "<tool_call>\n<function=edit>\n<parameter=path>\na.css\n</parameter>\n<parameter=old_string>\n.key {\n  width: 24";
    expect(readPartialToolCallText(text)).toMatchObject({ name: "edit", path: "a.css", body: "- .key {\n-   width: 24" });
  });

  it("ignores ordinary text", () => {
    expect(readPartialToolCallText("just an answer")).toBeNull();
  });
});

describe("printed calls without <tool_call>", () => {
  it("still finds the call and keeps it out of the answer text", () => {
    const text = "Writing.\n\n<function=write>\n<parameter=path>\na.js\n</parameter>\n<parameter=content>\nconsole.log(1)";
    expect(readPartialToolCallText(text)).toMatchObject({ name: "write", path: "a.js" });
    expect(textBeforeToolCall(text)).toBe("Writing.\n\n");
  });
});
