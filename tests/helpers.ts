/**
 * Shared test harness.
 *
 * Every test file starts one real HTTP server on an ephemeral port, pointed at
 * a temporary action log, and calls it over fetch. Nothing is mocked: the tests
 * see exactly what a caller sees. `beforeEach` resets the store, so tests never
 * see each other's actions.
 */

import fs from 'node:fs';
import type { Server } from 'node:http';
import os from 'node:os';
import path from 'node:path';

import { expect } from 'vitest';

import { createApp } from '../src/app';
import { Store } from '../src/store';

export const DATA_DIR = path.join(__dirname, '..', 'data');

export const load = (name: string): any =>
  JSON.parse(fs.readFileSync(path.join(DATA_DIR, `${name}.json`), 'utf8'));

export interface Harness {
  url: string;
  store: Store;
  logPath: string;
  close: () => Promise<void>;
}

export async function startServer(): Promise<Harness> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'alcovia-ts-'));
  const logPath = path.join(dir, 'actions_log.jsonl');
  const store = new Store({ dataDir: DATA_DIR, actionsLog: logPath });
  const app = createApp(store);

  const server = await new Promise<Server>((resolve) => {
    const listening = app.listen(0, '127.0.0.1', () => resolve(listening));
  });
  const address = server.address();
  const port = address && typeof address === 'object' ? address.port : 0;

  return {
    url: `http://127.0.0.1:${port}`,
    store,
    logPath,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

export type ToolBody = {
  ok: boolean;
  data?: any;
  error?: { code: string; message: string };
};

export async function post(
  harness: Harness,
  route: string,
  body?: unknown,
): Promise<{ status: number; body: any }> {
  const response = await fetch(`${harness.url}${route}`, {
    method: 'POST',
    headers: body === undefined ? {} : { 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await response.text();
  return { status: response.status, body: text ? JSON.parse(text) : null };
}

export async function call(
  harness: Harness,
  tool: string,
  callerId: string,
  role: string,
  args: Record<string, unknown> = {},
): Promise<ToolBody> {
  const { status, body } = await post(harness, `/tools/${tool}`, {
    caller_id: callerId,
    role,
    args,
  });
  expect(status).toBe(200);
  return body as ToolBody;
}

export async function reset(harness: Harness): Promise<void> {
  const { body } = await post(harness, '/reset');
  expect(body).toEqual({ ok: true, data: {} });
}

export function assertOk(body: ToolBody): any {
  expect(body.ok).toBe(true);
  expect(typeof body.data).toBe('object');
  return body.data;
}

export function assertError(body: ToolBody, code: string): string {
  expect(body.ok).toBe(false);
  expect(body.error?.code).toBe(code);
  expect(typeof body.error?.message).toBe('string');
  expect(body.error!.message.trim().length).toBeGreaterThan(0);
  return body.error!.message;
}

export function readLog(harness: Harness): Array<Record<string, any>> {
  if (!fs.existsSync(harness.logPath)) return [];
  return fs
    .readFileSync(harness.logPath, 'utf8')
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line.length > 0)
    .map((line) => JSON.parse(line));
}

export const ids = (results: Array<{ faq_id: string }>): string[] =>
  results.map((result) => result.faq_id);
