import type { LogEntry } from './log.js';
import { recordObject, stringFields, stringList } from './record-values.js';

function validSummary(value: unknown): boolean {
  const raw = recordObject(value);
  if (!raw || !['done', 'active', 'awaitingHuman', 'blocked'].every((key) =>
    typeof raw[key] === 'number' && Number.isFinite(raw[key]))) return false;
  if (!stringList(raw.activeIds) || !Array.isArray(raw.waiting)) return false;
  return raw.waiting.every((entry) => {
    const item = recordObject(entry);
    return item && stringFields(item, ['id', 'gate']) && stringList(item.waitingFor);
  });
}

/** Parse before log filtering, rendering or digest/identity use. Unknown fields are not interpreted. */
export function parseLogEntry(value: unknown): LogEntry | undefined {
  const raw = recordObject(value);
  if (!raw) return undefined;
  const sdlc = raw.sdlc === undefined ? raw.scdl : raw.sdlc;
  const entry: Record<string, unknown> = { ...raw, sdlc };
  if (!stringFields(entry, ['ts', 'event', 'sdlc', 'license'],
    ['change', 'by', 'detail', 'digest', 'agent', 'task', 'executor', 'version', 'a2aTask', 'state'])) {
    return undefined;
  }
  if (raw.cost !== undefined && raw.cost !== null && !(typeof raw.cost === 'number' && Number.isFinite(raw.cost))) {
    return undefined;
  }
  if (raw.waitingFor !== undefined && !stringList(raw.waitingFor)) return undefined;
  if (raw.mandate !== undefined) {
    const mandate = recordObject(raw.mandate);
    if (!mandate || !stringFields(mandate, ['id', 'grantedBy'])) return undefined;
  }
  if (raw.summary !== undefined && !validSummary(raw.summary)) return undefined;
  if (raw.plugin !== undefined) {
    const plugin = recordObject(raw.plugin);
    if (!plugin || !stringFields(plugin, ['name', 'version', 'digest', 'eventId', 'request', 'transaction'])
      || !/^[a-z][a-z0-9-]{0,23}$/.test(plugin.name as string)
      || !(raw.event as string).startsWith(`${plugin.name}.`) || !/^sha256:[a-f0-9]{64}$/.test(plugin.digest as string)
      || plugin.payload === undefined) return undefined;
  }
  delete entry.scdl;
  return entry as unknown as LogEntry;
}
