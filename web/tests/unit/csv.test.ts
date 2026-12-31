// @vitest-environment node
import { describe, expect, it } from "vitest";
import { neutralizeCell, toCsv } from "@/lib/gdpr/export/csv";

describe("neutralizeCell", () => {
  it.each([
    ["=", "=SUM(A1)"],
    ["+", "+34600000000"],
    ["-", "-1+1"],
    ["@", "@user"],
    ["tab", "\tcmd"],
    ["carriage return", "\rcmd"],
  ])("prepends a single quote when text starts with %s", (_name, value) => {
    expect(neutralizeCell(value)).toBe(`'${value}`);
  });

  it("leaves text unchanged when it does not start with a formula prefix", () => {
    expect(neutralizeCell("Llego en 5 minutos")).toBe("Llego en 5 minutos");
    expect(neutralizeCell("a=b")).toBe("a=b");
    expect(neutralizeCell("")).toBe("");
  });
});

describe("toCsv", () => {
  it("writes header and rows separated by CRLF", () => {
    expect(toCsv(["a", "b"], [["1", "2"], ["3", "4"]])).toBe("a,b\r\n1,2\r\n3,4\r\n");
  });

  it("writes only the header when there are no rows", () => {
    expect(toCsv(["a", "b"], [])).toBe("a,b\r\n");
  });

  it("quotes cells containing commas, quotes or newlines", () => {
    expect(toCsv(["body"], [["uno, dos"]])).toBe('body\r\n"uno, dos"\r\n');
    expect(toCsv(["body"], [['dijo "hola"']])).toBe('body\r\n"dijo ""hola"""\r\n');
    expect(toCsv(["body"], [["línea 1\nlínea 2"]])).toBe('body\r\n"línea 1\nlínea 2"\r\n');
    expect(toCsv(["body"], [["línea 1\r\nlínea 2"]])).toBe('body\r\n"línea 1\r\nlínea 2"\r\n');
  });

  it("leaves the cell empty for a missing value", () => {
    expect(toCsv(["a", "b", "c"], [["x", null, undefined]])).toBe("a,b,c\r\nx,,\r\n");
  });

  it("writes numbers and booleans without quotes or neutralization", () => {
    expect(toCsv(["n", "neg", "ok"], [[10000, -5, true]])).toBe("n,neg,ok\r\n10000,-5,true\r\n");
  });

  it("neutralizes text cells starting with a formula prefix", () => {
    expect(toCsv(["body"], [["=1+1"], ["+1"], ["-1"], ["@x"]])).toBe("body\r\n'=1+1\r\n'+1\r\n'-1\r\n'@x\r\n");
  });

  it("neutralizes before quoting", () => {
    expect(toCsv(["body"], [['=HYPERLINK("http://x.test","a")']])).toBe(
      'body\r\n"\'=HYPERLINK(""http://x.test"",""a"")"\r\n',
    );
  });

  it("neutralizes tab and quotes carriage return", () => {
    expect(toCsv(["body"], [["\tcmd"]])).toBe("body\r\n'\tcmd\r\n");
    expect(toCsv(["body"], [["\rcmd"]])).toBe('body\r\n"\'\rcmd"\r\n');
  });
});
