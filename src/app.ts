/**
 * HTTP surface.
 *
 * Three endpoints, exactly as the brief specifies:
 *
 *   POST /tools/<tool_name>   {caller_id, role, args} -> {ok, data} | {ok, error}
 *   GET  /tools               the catalogue a model reads
 *   POST /reset               restore the data and clear the action log
 *
 * Tool-level failures are answered with HTTP 200 and the error envelope,
 * because the envelope is the protocol the caller reads; only a body that is
 * not JSON at all (400) or a tool name that does not exist (404) is an HTTP
 * error.
 */

import express, { NextFunction, Request, Response } from 'express';

import { Args } from './args';
import { ToolError, invalidRequest } from './errors';
import { resolveCaller } from './permissions';
import { TOOLS, catalogue } from './registry';
import { Store } from './store';

export function createApp(store: Store): express.Express {
  const app = express();
  app.use(
    express.json({
      limit: '1mb',
      verify: (_req, _res, buf) => {
        if (buf.length === 0) {
          const err = new SyntaxError('The request body must be JSON.') as SyntaxError & {
            type?: string;
            status?: number;
          };
          err.type = 'entity.parse.failed';
          err.status = 400;
          throw err;
        }
      },
    }),
  );

  app.get('/tools', (_req: Request, res: Response) => {
    res.json(catalogue());
  });

  app.post('/reset', (_req: Request, res: Response) => {
    store.reset();
    // The brief's success envelope, literally: {"ok": true, "data": {}}.
    res.json({ ok: true, data: {} });
  });

  app.post('/tools/:name', (req: Request, res: Response) => {
    const name = String(req.params.name ?? '');
    const tool = Object.hasOwn(TOOLS, name) ? TOOLS[name] : undefined;
    if (!tool) {
      res.status(404).json({
        ok: false,
        error: {
          code: 'not_found',
          message:
            `There is no tool called ${JSON.stringify(name)}. GET /tools lists ` +
            'the tools that exist.',
        },
      });
      return;
    }

    // Nothing parsed means either no body at all or a body that was not JSON:
    // both are a bad request, not a tool refusal.
    if (req.body === undefined) {
      res.status(400).json({
        ok: false,
        error: { code: 'invalid_request', message: 'The request body must be JSON.' },
      });
      return;
    }

    try {
      const body = req.body as Record<string, unknown>;
      if (typeof body !== 'object' || Array.isArray(body)) {
        throw invalidRequest('The request body must be a JSON object.');
      }

      const rawArgs = body.args ?? {};
      if (rawArgs === null) {
        // An explicit null is treated as no arguments.
      } else if (typeof rawArgs !== 'object' || Array.isArray(rawArgs)) {
        throw invalidRequest('args must be a JSON object.');
      }

      const caller = resolveCaller(store, body.caller_id, body.role);
      const args = (rawArgs === null ? {} : rawArgs) as Args;
      const data = tool.handler(store, caller, args);
      res.json({ ok: true, data });
    } catch (error) {
      if (error instanceof ToolError) {
        res.status(200).json(error.toBody());
        return;
      }
      // Never a stack trace to the caller. An input the tool layer did not
      // anticipate is still answered in the protocol the caller reads, so a
      // model gets a refusal it can act on rather than a dead connection.
      console.error(`unhandled error in tool ${name}`, error);
      res.status(200).json({
        ok: false,
        error: {
          code: 'invalid_request',
          message:
            'This call could not be processed. Check the arguments and try ' +
            'again; if it keeps failing, tell the person and escalate to the coach.',
        },
      });
    }
  });

  app.options(
    ['/tools', '/reset', '/tools/:name'],
    (req: Request, res: Response, next: NextFunction) => {
      if (req.params.name !== undefined && !Object.hasOwn(TOOLS, String(req.params.name))) {
        next();
        return;
      }
      res.set('Allow', 'GET, POST, HEAD, OPTIONS').status(204).end();
    },
  );

  app.use((req: Request, res: Response) => {
    res.status(404).json({
      ok: false,
      error: {
        code: 'not_found',
        message: `No route for ${req.method} ${req.path}.`,
      },
    });
  });

  // A body that is not JSON fails in express.json() before the route, so the
  // parse error is turned into the same envelope here.
  app.use((error: unknown, _req: Request, res: Response, _next: NextFunction) => {
    const err = error as { type?: string; status?: number; statusCode?: number };
    const type = err?.type;
    const status = err?.status ?? err?.statusCode;
    if (type === 'entity.too.large' || status === 413) {
      res.status(413).json({
        ok: false,
        error: { code: 'invalid_request', message: 'The request body is too large.' },
      });
      return;
    }
    if (type === 'entity.parse.failed' || error instanceof SyntaxError) {
      res.status(400).json({
        ok: false,
        error: { code: 'invalid_request', message: 'The request body must be JSON.' },
      });
      return;
    }
    console.error('unhandled request error', error);
    res.status(500).json({
      ok: false,
      error: { code: 'invalid_request', message: 'This call could not be processed.' },
    });
  });

  return app;
}
