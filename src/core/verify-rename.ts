import type { VerifyCommand } from './config.js';

/**
 * B340: a verify command that keeps its run under a new name is a rename, not a removal.
 * Results recorded under the old name no longer count, so the warning stays a weakening.
 */
export function verifyCommandWarnings(before: VerifyCommand[], after: VerifyCommand[]): string[] {
  const missing = before.filter((command) => {
    return !after.some((item) => item.name === command.name && item.run === command.run);
  });
  const oldNames = new Set(before.map((command) => command.name));
  const unused = after.filter((command) => !oldNames.has(command.name));
  const warnings: string[] = [];
  for (const command of missing) {
    const index = unused.findIndex((item) => item.run === command.run);
    if (index < 0) {
      warnings.push(`verify command removed: ${command.name}`);
      continue;
    }
    const renamed = unused[index];
    if (!renamed) {
      warnings.push(`verify command removed: ${command.name}`);
      continue;
    }
    unused.splice(index, 1);
    const from = command.name;
    const to = renamed.name;
    warnings.push(
      `verify command renamed: ${from} to ${to}; results recorded under ${from} no longer count`,
    );
  }
  return warnings;
}
