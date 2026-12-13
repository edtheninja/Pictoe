export type PrecacheFile = { url: string; hash: string };
export function listFiles(dir: string): PrecacheFile[];
export function buildPrecache(files: PrecacheFile[]): { urls: string[]; version: string };
export function injectIntoWorker(source: string, urls: string[], version: string): string;
