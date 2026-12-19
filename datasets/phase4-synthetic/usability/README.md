# Usability session records

Place one consented independent session JSON file per participant in `sessions/`.

Use `docs/usability/session-record.template.json`. Do not add fictional interviews or developer self-test results.

Compile results from `backend/`:

```bash
npm run eval:usability
```

If this folder has no valid sessions, the findings report will state that the usability test was not conducted.
