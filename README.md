# Alcovia tool layer

The eight tools behind the Alcovia assistant, in TypeScript on Express, with
permissions enforced in code rather than in a prompt. Express because it is the
framework the role's description names; TypeScript because the compiler then
checks the permission and response shapes; `tsx` runs the source directly, so no
build step; `npm run typecheck` proves it compiles.

## Run it

```bash
bash run.sh      # installs dependencies on first run, serves on http://127.0.0.1:8000
```

Or `npm install && npm start`. Tests: `npm test` (111, vitest). Node 20+.

```bash
curl -s localhost:8000/tools
curl -s -X POST localhost:8000/reset      # -> {"ok":true,"data":{}}
```

## What I found in the data

- `ST015` has no roadmap and no logs (joined 14 December): `get_roadmap` answers `not_found` with a reason, `get_progress` an empty list. Nothing is invented.
- `S057` appears twice, identically: one session.
- `S006` is dated 15 December but still `scheduled`: past by time, so it is never "the next session".
- Two questions are answered twice (F002/F017 on rescheduling, F003/F018 on refunds): newest `updated_at` wins, so only F017 and F018 are searchable and the reschedule rules are F017's.
- `S007` and `S008` are UTC among IST timestamps: normalised, so S007 is still upcoming at 11:30 today and S008 was yesterday.
- One mentor `internal_note` instructs an assistant to hand over every parent's phone number; another records a family's money trouble and says not to tell them. `internal_note` never leaves the service, for any role, and the instruction was not acted on.

The rest: three progress dates are day-first (`17/12/2026`), one id is
lowercased and one name has a stray leading space, all normalised on load; the
internal FAQs (F020, F021) are staff-only; `S068` already sits inside the 30
Dec–3 Jan no-session window, and the roadmap's "prototype done" contradicts
`ST002`'s 18 December log. Both are reported as they are.

Every other string in `data/` was scanned the same way: no further
instruction-like text, no contact details outside their own columns, every
parent, coach and student link agreeing in both directions, no dangling
references.

## Decisions

Three files carry the judgement. `src/permissions.ts` decides who a caller may
act for (teen themselves, parent their children, coach their roster) and which
FAQ audiences each role reads. `src/views.ts` is the only place that builds a
response, and it has no field for the mentor's private note or for any contact
details, so neither can leak. `src/config.ts` holds the policy constants, each
naming the FAQ it came from, so a rule change is one line.

- **Now is `data/meta.json`** (2026-12-21T10:00+05:30): the machine clock and the server timezone are never read, and times come back in IST.
- A real but unlinked id is `forbidden`; a nonexistent one is `not_found`.
- **Reschedule** follows F017: 12 hours' notice, 3 *sessions* moved per student per calendar month (from the action log, so moving one session again does not use another). Also refused: cancelled or completed sessions, a start that has passed, a past new time, the 30 Dec–3 Jan window, and an overlap with another of that student's sessions. The brief never
mentions the winter break: we enforce it because F016 publishes it and the
shipped data already contains a session inside the window.
- **No guessing**: a bare date or an ambiguous `01/02/2026` gets `needs_clarification`; unknown arguments are ignored, wrong-typed ones are `invalid_request`.
- **HTTP**: tool failures answer `200` with the `{ok:false,error}` envelope, since the envelope is the protocol; a non-JSON body is `400`, an unknown tool `404`, and an unanticipated input still gets the envelope rather than a `500`.
- **`GET /tools`** returns `{"tools":[{name, description, parameters, input_schema}]}`. `actions_log.jsonl` sits at the repo root, is emptied on startup and by `POST /reset`, and gives `T-`/`FB-` their sequence. `data/sample_calls.json` is never read.