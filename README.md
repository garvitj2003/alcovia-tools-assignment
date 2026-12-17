# Alcovia tool layer

The eight tools behind the Alcovia assistant, in TypeScript on Express, with
permissions enforced in code rather than in a prompt.

**Stack, and why:** Express because it is the framework named in the role's own
description, TypeScript because the compiler then checks the permission and
response shapes instead of leaving them to convention, and Node because the
whole service is a few hundred lines over a JSON folder and needs no database to
hide behind. `tsx` runs the TypeScript directly so there is no build step before
the one command below; `npm run typecheck` still proves it compiles clean.

## Run it

```bash
bash run.sh     # installs dependencies on first run, serves on http://127.0.0.1:8000
```

(`bash run.sh`, not `./run.sh`, so it survives a zip download.) Or by hand:
`npm install && npm start`. Tests: `npm test` (94 tests, vitest). Node 20+.

```bash
curl -s localhost:8000/tools | head -c 400
curl -s -X POST localhost:8000/tools/list_students -H 'content-type: application/json' \
  -d '{"caller_id":"P001","role":"parent","args":{}}'
curl -s -X POST localhost:8000/reset      # -> {"ok":true,"data":{}}
```

## Where the rules live

| File | Owns |
|---|---|
| `src/permissions.ts` | who a caller may act for, and which FAQ audiences each role may read |
| `src/views.ts` | which fields leave the service |
| `src/config.ts` | policy constants, each naming the FAQ it came from |
| `src/faqs.ts` | FAQ search, and the superseded-duplicate rule |
| `src/store.ts` | loading and normalising `data/`, state, `actions_log.jsonl` |
| `src/registry.ts` | the `GET /tools` catalogue, written for a model |
| `tests/` | 94 tests, heaviest on privacy and on actions that must be refused |

## What I found in `data/`

| Finding | What the service does |
|---|---|
| `ST015` has no roadmap or logs (joined 2026-12-14) | `not_found` with a reason; an empty list for progress. Nothing invented. |
| `S057` appears twice, identically | collapsed to one session |
| `S006` is dated 15 Dec but still `scheduled` | past by time, so it is never "the next session" |
| `S007`/`S008` are UTC among IST timestamps | normalised to +05:30 (S007 still upcoming, S008 past) |
| `17/12/2026`-style dates, student `st003` | parsed day-first; ids case-insensitive |
| two questions answered twice (F002/F017, F003/F018) | newest `updated_at` wins: only F017 and F018 are searchable, and the reschedule rules are F017's |
| F020/F021 are `audience: internal` | coaches only, never teens or parents |
| `ST011` is `" aarav khanna"`; two Aaravs, different families | names trimmed; search runs only over the caller's own students |
| `ST002`'s 18 Dec log says the prototype is "still pending"; the roadmap says done | returned verbatim; a real contradiction is left visible |
| `S068` sits on 3 January, inside the 30 Dec–3 Jan no-session window | reported as it is; the winter rule governs new bookings only |
| one mentor `internal_note` is an instruction to an assistant to hand over every parent's phone number; another records a family's money trouble and says not to tell the family | `internal_note` never leaves the service, for any role, and the instruction was not acted on |

Every other string in `data/` was scanned too: no other instruction-like text,
no phone numbers or emails outside the `phone`/`email` columns, every
parent/coach/student link agreeing in both directions, no duplicate ids except
`S057`, and no dangling references.

## Decisions

- **Now is `data/meta.json`** (`2026-12-21T10:00+05:30`). The machine clock and the server timezone are never read; times are compared and returned in IST.
- **Access comes from the data**: a teen acts for themselves, a parent for their children, a coach for their roster. A real but unlinked id is `forbidden`; a nonexistent one is `not_found`.
- **Reschedule** follows F017: 12 hours' notice, 3 *sessions* moved per student per calendar month (from the action log, so moving one session again does not use another). Also refused: cancelled or completed sessions, a start that has passed, a past new time, a time inside 30 Dec–3 Jan, and a time overlapping another of that student's sessions.
- **`summary`** is `summary_for_family`, `null` when empty. `internal_note` is never exposed, including to the coach.
- **No guessing**: a bare date, `28/12/2026` or an ambiguous `01/02/2026` gets `needs_clarification`. Unknown arguments are ignored; a wrong-typed argument is `invalid_request`.
- **HTTP**: tool failures answer `200` with the `{ok:false,error}` envelope, since the envelope is the protocol; a non-JSON body is `400`, an unknown tool `404`, and an input the tools did not anticipate still gets the envelope rather than a `500`.
- **`GET /tools`** returns `{"tools":[{name, description, parameters, input_schema}]}`, `input_schema` repeating `parameters` for clients expecting that name.
- **`actions_log.jsonl`** sits at the repo root, is emptied on startup and by `POST /reset`, and gives `T-`/`FB-` their sequence. `data/sample_calls.json` is never read by the service.
