# PS12 reference material

All examples are fictional. Use Node.js 22 or later. From the project root, run the following command without installing packages.

    node --test reference/rules.test.mjs

These tests check the example business logic only. They do not exercise a new database, authentication, HTTP API, browser, live government verification or funds transfer. Keep this directory outside the deployed application. Test the implementation separately.

## What to reuse

- data/challenge.json provides an importable starting brief. Complete missing wizard fields before publishing. The reference uses a fictional business clock.
- data/cohort.json contains the eight consented profiles for the eligibility preview. Restrict visible discovery to approved profiles. S8 is aggregate-only before approval. Exclude private data from public responses.
- data/schedule.csv belongs to the department. data/municipal.csv belongs to the custodian. Each startup claim is a full one-column replacement. Try claim-88.csv, claim-89.csv and claim-90.csv in order. The last two records added after the first claim are P089 and P090.
- data/exceptions.csv covers four issue types. data/invalid-header.csv must fail import. data/water-response-metric.json exercises a different KPI and comparator.
- data/expected-results.json is an assertion file for tests. Never import that file to provide live results. templates/pilot-pack.md supplies sample clauses to turn into editable templates.
- engine.mjs and rules.test.mjs are a compact illustration inherited from a single-round local demo. Port the pure comparison and scoring logic and write independent tests for the real services. Do not use the reference as a backend. In particular, its simple search spans the full test cohort, aliases follow input order, the clock and actor are supplied by the caller, and sample scores are embedded. Replace those shortcuts with the protected policies in the master prompt. Never copy the sample's default marks into real proposals.

Use a local database reserved for the demo. Keep test credentials, private files and generated secrets out of Git.
