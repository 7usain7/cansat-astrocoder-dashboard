/// <reference types="vite/client" />
import { readRecordingText, readSessionInfo } from './hexstarRecording';

// The local dev server already serves these files. Production uses the folder picker.
const csvPaths = import.meta.env.DEV
  ? Object.keys(import.meta.glob('/HS-*/**/telemetry.csv', { query: '?url' }))
  : [];
export const workspaceRecordings = csvPaths.map(path => ({
  path, name: path.split('/').at(-2)!,
}));

export async function loadWorkspaceRecording(key: string, signal: AbortSignal) {
  const matches = workspaceRecordings.filter(item => item.path === key || item.name === key);
  if (matches.length > 1) throw new Error('Choose one of the matching folders in Connect / Import.');
  const entry = matches[0];
  if (!entry) throw new Error('This recording is unavailable locally. Choose its folder in Connect / Import.');
  const path = entry.path;
  const base = path.slice(0, path.lastIndexOf('/') + 1);
  const [csv, manifest] = await Promise.all([
    fetch(path, { signal }), fetch(base + 'session.json', { signal }),
  ]);
  if (!csv.ok) throw new Error('Could not read the local telemetry.csv.');
  const info = manifest.ok && manifest.headers.get('content-type')?.includes('json')
    ? readSessionInfo(await manifest.text()) : { code: entry.name };
  return readRecordingText(await csv.text(), info);
}
