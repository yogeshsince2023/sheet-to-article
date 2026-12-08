# Contributing

Thanks for helping. Keep changes small and tested.

1. Fork, then `npm install`.
2. Make your change. The runner only moves data; all article writing lives in `skill/`.
3. Run `npm test`. It uses a fake Claude and fake Google, so it needs no accounts.
4. Add a test for new behaviour in `tests/test-offline.js`.
5. Open a pull request and say what you changed and why.

Never commit `credentials.json`, `token.json` or `.env`. Never put a real brand name, domain or client data in the repo.
