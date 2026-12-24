# PilotDocket demo plan

All data is fictional. This is an independent prototype; it is not a government system, and nothing here is a real payment, legal signature, government certificate or live registry lookup.

## 1. Start the demo

```bash
npm run seed:demo        # default checkpoint: signed_certificate_missing
npm run demo:checkpoint -- <draft|ready_for_scoring|active_trial|signed_certificate_missing>
npm run dev              # API :4000 and web :5173
```

Open http://127.0.0.1:5173. Logins are listed in `docs/demo-credentials.txt` (random per-person passwords, rewritten on each seed/checkpoint). Use separate browser profiles or a private window per role.

| Role | Email | Demo purpose |
| --- | --- | --- |
| Platform admin | admin@pilotdocket.example | Verification requests, people, invitations, audit |
| Department officer | officer@vadodara.example | VAD-01 workspace, pilots, expansion |
| Second department officer | officer@surat.example | Isolation checks (cannot open VAD-01) |
| Pending officer applicant | pending.officer@vadodara.example | Pending verification state |
| Expert | expert@reviewers.example | Anonymous scoring queue |
| Second expert | expert2@reviewers.example | Recusal and tie checks |
| Independent validator | validator@validators.example | Validation queue and sign-off |
| Finance reviewer | finance@reviewers.example | Payment review, simulated settlement |
| Selected startup | looproute@startups.example | LoopRoute — pilot workspace, certificate upload |
| Other startups | wardpath@startups.example, … | Applications, invitations, directory search |

Local mail inbox: `.data/mail/*.json`. No real email leaves the machine.

## 2. Checkpoints

Every checkpoint is created by `npm run demo:checkpoint -- <name>` using the ordinary services. It rebuilds **only** the fictional VAD-01 workspace and refuses production or unapproved non-local databases.

| Checkpoint | Business clock (IST) | What is ready |
| --- | --- | --- |
| `draft` | 10 Jan 2027, 10:00 | Draft challenge/round for the officer; nothing published |
| `ready_for_scoring` | 15 Jan 2027, 09:00 | Round closed; both bids submitted; expert can declare conflict and score |
| `active_trial` | 26 Jan 2027, 10:00 | Pilot activated; evidence workspace open for claims and references |
| `signed_certificate_missing` | 26 Jan 2027, 10:00 | M1 signed off by the validator; milestone certificate still missing; payment “Certificate Due”; expansion waiting on site clearances |

The demo business clock is shown in the workspace header and affects business deadlines only. Authentication and token expiry always use real system time. There is no presentation mode that skips permissions or changes results.

## 3. The 2:50 recording plan

Use the seeded `signed_certificate_missing` checkpoint for the payment/expansion part, and switch to `ready_for_scoring` or `active_trial` with an explicit time jump for the earlier parts.

| Time | Show | Where |
| --- | --- | --- |
| 0:00–0:45 | State the disputed claim: “90 of 100 on-time pickups, with a ₹50,000 milestone”, the department’s need, and the two separate decisions — is the result earned, and can it be paid? | Landing page / public challenge VAD-01 |
| 0:45–1:08 | Search for WardPath; save privately; show the four eligibility counts (2 of 8 with ₹50 lakh + 3 years; 3; 3; 6 when thresholds are relaxed) and why S7/S8 remain out; reset optional thresholds; publish once; show the public link and Invite action. | Officer → Challenges → draft editor → Eligibility impact |
| 1:08–1:28 | Same rubric on public and invited routes; LoopRoute applies independently and wins on the recorded scores; open the agreement. | Officer → Challenge → Bids / Selection; Startup → application receipt |
| 1:28–2:03 | Upload the 94-row claim, expand the six repeated IDs, correct to the full 89/90 snapshot, show added IDs, independent sign-off. | Startup → Pilot → Evidence; Validator → Validation queue |
| 2:03–2:38 | Show the two owners (department/startup obligations); receive the certificate; show exactly one finance review and blocked site permissions; resolve Ward C, D, E; show expansion ready for human review without duplicating finance; export the decision record. | Pilot → Obligations / Finance / Expansion / Timeline |
| 2:38–2:50 | State the implementation status and remaining human approvals. Show the simulated external services. Do not claim a deployed government integration. | Timeline export / About / README limitations |

Sample answers to show in the review: LoopRoute (alias A) quality 90, rollout 80, cost value 70 → weighted 83.0; WardPath (alias B) quality 80, rollout 75, cost value 90 → weighted 80.5. Changing a draft mark before finalising changes the ranking; final scores lock.

## 4. Worked evidence example

Files are downloadable from **/resources** (or `apps/web/public/demo-files/`). Upload them through the ordinary UI only.

- `schedule.csv` — P001–P100, due 2027-01-25T10:00:00+05:30. Uploaded by the officer as **Schedule (fixed and locked)**.
- `municipal.csv` — P001–P090 at 09:50, P091 at 10:08 (late), no later IDs. Uploaded as **Municipal log (versioned)**.
- `claim-88.csv` (94 rows including six repeats) → 88 matched, 2 short of 90; assessment does not pass.
- `claim-89.csv` (95 rows) → 89 matched, 1 short.
- `claim-90.csv` (96 rows) → 90 matched, passes, ready for review.
- `exceptions.csv` — P001, P001, P091, P092, P999 → accepted, repeat, late, missing log, unknown, in that order (use as a targeted check of the parser/rules; the main claim snapshot is the demo path).
- `water-response-example.json` — reviewed-metric example for a different challenge: baseline 18 h, target ≤ 12 h, observed 11.5 h, awaiting independent confirmation.
- `sample-brief.json` — importable draft brief for the challenge wizard; complete missing fields before publishing.

What the evidence comparison does and does not prove: matching two files shows **record consistency only**. If the underlying collection is disputed, the validator selects **Dispute evidence**; a field-check obligation is created for a person and finance pauses. Free text is not guaranteed anonymous; experts can report an identity leak, which withholds the bid for manual clearance.

## 5. Separate holds to demonstrate

On the pilot workspace the three answers are always shown separately:

- **Performance:** Met / Below target — signed or not signed by the independent validator.
- **Payment:** Certificate Due → Queued → In review → Approved for processing (not a payment) → Settlement recorded (simulated). Blocked site permissions never block an earned milestone payment step.
- **Expansion:** Waiting for clearances → Ready for expansion review → Stop / Extend trial / Recommend wider procurement. Expansion never happens automatically and a recommendation is not a contract award.

Also show the reverse order: a signed certificate without a passing signed result, or a signed result without an accepted certificate, does not queue finance. The server enforces both conditions.

## 6. Handover and recording notes

- Export JSON/PDF from **Pilot → Timeline → Export handover**.
- Download the assessment **reason report** (JSON/CSV/PDF) from **Pilot → Evidence**.
- Keep the persistent ribbon visible: “Independent prototype · Sample data · No real payments or signatures”.
- Use the demo clock label in the header to explain fixed January 2027 dates.
- Record at 1280×720 or wider; the layout also works at mobile widths but the 2:50 plan uses desktop. Use separate browser profiles per role to avoid session switching.
