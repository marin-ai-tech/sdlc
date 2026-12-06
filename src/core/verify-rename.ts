import type { VerifyCommand } from './config.js';

function nameCount(commands: VerifyCommand[], name: string): number {
  return commands.filter((command) => command.name === name).length;
}

/**
 * B340: a verify command that keeps its run under a new name is a rename, not a removal.
 * Results recorded under the old name no longer count, so the warning stays a weakening.
 * B368: a single command that keeps its name but changes its run is a run change; a name used more than once
 * (refused by verify) keeps the removal warning. Every line here is a weakening.
 */
export function verifyCommandWarnings(before: VerifyCommand[], after: VerifyCommand[]): string[] {
  const missing = before.filter((command) => {
    return !after.some((item) => item.name === command.name && item.run === command.run);
  });
  const oldNames = new Set(before.map((command) => command.name));
  const unused = after.filter((command) => !oldNames.has(command.name));
  const warnings: string[] = [];
  for (const command of missing) {
    if (nameCount(before, command.name) === 1 && nameCount(after, command.name) === 1) {
      warnings.push(`verify command run changed: ${command.name}`);
      continue;
    }
    const index = unused.findIndex((item) => item.run === command.run);
    if (index < 0) {
      warnings.push(`verify command removed: ${command.name}`);
      continue;
    }
    const [renamed] = unused.splice(index, 1);
    const from = command.name;
    const to = renamed.name;
    warnings.push(
      `verify command renamed: ${from} to ${to}; results recorded under ${from} no longer count`,
    );
  }
  return warnings;
}
