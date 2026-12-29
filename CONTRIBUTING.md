# Contributing

Use Node.js 22 or newer. No dependency installation is needed for the local checks.

1. Create a branch for your change.
2. Run `npm test` and keep the existing behaviour covered.
3. For visual changes, check desktop and phone-sized layouts in light and dark modes.
4. Keep keys, generated recordings, private material, and local paths out of commits.
5. Explain user-facing changes in the pull request and update the README when behaviour changes.

Do not call paid services in tests. Use the fake response patterns in `test/` and `test/recordings.test.mjs`.

By contributing, you agree that your contribution is licensed under Apache License 2.0.
