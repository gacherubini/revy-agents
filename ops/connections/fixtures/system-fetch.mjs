// Loaded with --import in a child process of the tests: requests to the made-up system (fake-system.mjs) go to the test's http server.
const real = globalThis.fetch;
globalThis.fetch = (url, options) => real(String(url).replace('https://system.test', process.env.FAKE_SYSTEM_URL), options);
