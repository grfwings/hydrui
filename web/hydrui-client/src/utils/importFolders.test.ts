import { describe, expect, it } from "vitest";

import {
  formatImportCheckPeriod,
  formatImportFolderSchedule,
} from "./importFolders";

describe("import folder formatting", () => {
  it("formats regular check periods in suitable units", () => {
    expect(formatImportCheckPeriod(30)).toBe("Every 30s");
    expect(formatImportCheckPeriod(300)).toBe("Every 5m");
    expect(formatImportCheckPeriod(3600)).toBe("Every 1h");
    expect(formatImportCheckPeriod(5400)).toBe("Every 1.5h");
    expect(formatImportCheckPeriod(172800)).toBe("Every 2d");
  });

  it("handles irregular and unknown schedules", () => {
    expect(
      formatImportFolderSchedule({
        check_regularly: false,
        check_period: 3600,
      }),
    ).toBe("Not checked regularly");
    expect(
      formatImportFolderSchedule({
        check_regularly: true,
        check_period: 0,
      }),
    ).toBe("Checked regularly");
    expect(
      formatImportFolderSchedule({
        check_regularly: true,
        check_period: 900,
      }),
    ).toBe("Every 15m");
  });
});
