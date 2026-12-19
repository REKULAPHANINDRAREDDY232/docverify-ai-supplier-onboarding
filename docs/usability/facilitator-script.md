# Facilitator script

Use this script with a real participant. If no participant is available, do not run a substitute session and label it as user testing.

## Before the participant arrives

1. Start the application.
2. Prepare the fixtures in [`scenarios.md`](./scenarios.md).
3. Confirm login works for the persona role.
4. Print or open the consent form, questionnaire, and session template.
5. Reset the packet if a previous session changed its status.

## Opening

1. Welcome the participant.
2. Read [`consent-form.md`](./consent-form.md).
3. If consent is declined, stop.
4. Assign an anonymous participant ID.
5. Say: “Please think aloud if you are comfortable. I will not help unless you are stuck for more than two minutes, and any help will be recorded.”

## Persona briefing

Read only the briefing for that persona from [`scenarios.md`](./scenarios.md). Then sign in, or ask the participant to sign in with the prepared account.

## Task loop

For each task:

1. Read the task wording exactly.
2. Start the timer.
3. Observe. Do not point to controls.
4. If the participant is silent and stuck for two minutes, ask: “What are you trying to find?” Do not answer the task.
5. If they ask for the answer, mark the task assisted if you provide it.
6. Stop the timer when they say they are done, skip, or reach 8 minutes.
7. Score the task with [`completion-criteria.md`](./completion-criteria.md).
8. Ask: “Overall, how easy or difficult was this task? 1 is very difficult, 7 is very easy.”
9. Ask: “What, if anything, made this difficult?”
10. Record difficulties in the participant’s words.

## Closing questionnaire

Administer [`questionnaire.md`](./questionnaire.md). Ask every open question even if the participant already commented during tasks.

## After the session

1. Save `datasets/phase4-synthetic/usability/sessions/<sessionId>.json`.
2. Set `consent.given` to `true` only if consent was given.
3. Set `developerSelfTest` to `false` only if the participant is independent.
4. Run `npm run eval:usability` from `backend/`.
5. Do not edit participant wording except to remove accidental personal data.

## Neutral prompts

Allowed:

- “Please continue.”
- “What are you looking for?”
- “You can skip this task.”

Not allowed:

- “Click Extract supplier details.”
- “The mismatch is on the bank letter.”
- “The AI is only advisory.” unless the participant has already finished M5 or M7 and you are debriefing after scoring.
