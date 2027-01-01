import type { ImportFolder } from "@/api/types";

function formatAmount(value: number): string {
  return String(Number(value.toFixed(2)));
}

/**
 * Hydrus stores an import folder's regular check period in seconds.
 */
export function formatImportCheckPeriod(periodSeconds: number): string {
  if (!Number.isFinite(periodSeconds) || periodSeconds <= 0) {
    return "Checked regularly";
  }
  if (periodSeconds < 60) {
    return `Every ${formatAmount(periodSeconds)}s`;
  }
  if (periodSeconds < 3600) {
    return `Every ${formatAmount(periodSeconds / 60)}m`;
  }
  if (periodSeconds < 86400) {
    return `Every ${formatAmount(periodSeconds / 3600)}h`;
  }
  return `Every ${formatAmount(periodSeconds / 86400)}d`;
}

export function formatImportFolderSchedule(
  folder: Pick<ImportFolder, "check_regularly" | "check_period">,
): string {
  if (!folder.check_regularly) {
    return "Not checked regularly";
  }
  return formatImportCheckPeriod(folder.check_period);
}
