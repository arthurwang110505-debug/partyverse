import { describe, expect, it } from "vitest";
import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";

/**
 * `<Button>` renders `type="button"` unless told otherwise, so a form whose only
 * "send" button forgets `type="submit"` can only be sent with the keyboard's
 * Enter key — tapping the button does nothing. (This broke AI 瞎扯王's
 * 「送出假答案陷阱」.) Every `<form>` must contain an explicit submit button.
 */
function tsxFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) return tsxFiles(full);
    return full.endsWith(".tsx") && !full.endsWith(".test.tsx") ? [full] : [];
  });
}

describe("forms", () => {
  it("every <form> has a type=\"submit\" button", () => {
    const root = path.resolve(__dirname, "../..");
    const offenders: string[] = [];
    for (const file of tsxFiles(root)) {
      const source = readFileSync(file, "utf8");
      for (const match of source.matchAll(/<form\b/g)) {
        const end = source.indexOf("</form>", match.index);
        const block = source.slice(match.index, end < 0 ? undefined : end);
        if (!/type="submit"/.test(block)) {
          const line = source.slice(0, match.index).split("\n").length;
          offenders.push(`${path.relative(root, file)}:${line}`);
        }
      }
    }
    expect(offenders).toEqual([]);
  });
});
