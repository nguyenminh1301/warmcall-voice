import type { ToolItem } from '@shared/api-types';
import type { Coordinator } from './WhoCard';

const PHOTOS: Record<string, string> = { 'dana ruiz': '/brand/photos/dana.jpg' };

function nameFrom(value: unknown): string | null {
  if (typeof value !== 'object' || value === null) return null;
  const record = value as Record<string, unknown>;
  for (const key of ['coordinatorName', 'coordinator']) {
    const candidate = record[key];
    if (typeof candidate === 'string' && candidate.trim() !== '') return candidate.trim();
  }
  return null;
}

/**
 * Who answered the transfer. The call events carry no name, so this reads one from the transfer tool result when
 * it holds one, and otherwise reports none so the screen says "Care coordinator".
 */
export function coordinatorFrom(tools: ToolItem[]): Coordinator {
  for (let i = tools.length - 1; i >= 0; i -= 1) {
    const tool = tools[i];
    if (tool?.name !== 'transfer_to_human') continue;
    const name = nameFrom(tool.output) ?? nameFrom(tool.input);
    if (name !== null) return { name, photo: PHOTOS[name.toLowerCase()] ?? null };
  }
  return { name: null, photo: null };
}
