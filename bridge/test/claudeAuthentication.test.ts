// Offline tests for how Claude Code signs in: an API key from the repo's .env
// (the default) or the terminal subscription login (COGNIFY_CLAUDE_AUTH=subscription).
// No Claude Code process is started and no real key is used.

import assert from "node:assert/strict";
import { test } from "node:test";
import {
  describeClaudeAuthentication,
  expectedApiKeySource,
  makeApiKeyEnvironment,
  makeSubscriptionOnlyEnvironment,
  resolveClaudeAuthentication,
} from "../src/claudeAuthentication.js";

const fakeKey = "sk-ant-test-0000000000wxyz";

test("api_key is the default mode, and the key in .env wins over the process environment", () => {
  const authentication = resolveClaudeAuthentication({ ANTHROPIC_API_KEY: fakeKey }, { ANTHROPIC_API_KEY: "sk-ant-from-shell" });
  assert.deepEqual(authentication, { mode: "api_key", apiKey: fakeKey });
  assert.equal(expectedApiKeySource(authentication), "ANTHROPIC_API_KEY");
});

test("the key falls back to the process environment, and an empty value counts as unset", () => {
  assert.equal(resolveClaudeAuthentication({}, { ANTHROPIC_API_KEY: fakeKey }).apiKey, fakeKey);
  assert.equal(resolveClaudeAuthentication({ ANTHROPIC_API_KEY: "  " }, {}).apiKey, null);
});

test("COGNIFY_CLAUDE_AUTH=subscription switches back to the terminal login and ignores any key", () => {
  const authentication = resolveClaudeAuthentication({ COGNIFY_CLAUDE_AUTH: "subscription", ANTHROPIC_API_KEY: fakeKey }, {});
  assert.deepEqual(authentication, { mode: "subscription", apiKey: null });
  assert.equal(expectedApiKeySource(authentication), "none");
});

test("an unknown mode is refused", () => {
  assert.throws(() => resolveClaudeAuthentication({ COGNIFY_CLAUDE_AUTH: "terminal" }, {}), /api_key" or "subscription/);
});

test("the API key environment carries the key and no auth token", () => {
  const environment = makeApiKeyEnvironment(fakeKey);
  assert.equal(environment.ANTHROPIC_API_KEY, fakeKey);
  assert.equal(environment.ANTHROPIC_AUTH_TOKEN, undefined);
  assert.equal(environment.CLAUDE_CODE_DISABLE_CLAUDE_MDS, "1");
});

test("a missing key fails loudly instead of falling back to the subscription", () => {
  assert.throws(() => makeApiKeyEnvironment(null), /No Anthropic API key/);
});

test("the subscription environment strips every Anthropic credential", () => {
  const previousKey = process.env.ANTHROPIC_API_KEY;
  process.env.ANTHROPIC_API_KEY = fakeKey;
  try {
    const environment = makeSubscriptionOnlyEnvironment();
    assert.equal(environment.ANTHROPIC_API_KEY, undefined);
    assert.equal(environment.ANTHROPIC_AUTH_TOKEN, undefined);
    assert.equal(environment.CLAUDE_AGENT_SDK_CLIENT_APP, "cognify/0.1");
  } finally {
    if (previousKey === undefined) delete process.env.ANTHROPIC_API_KEY;
    else process.env.ANTHROPIC_API_KEY = previousKey;
  }
});

test("the startup line never shows the whole key", () => {
  const line = describeClaudeAuthentication({ mode: "api_key", apiKey: fakeKey });
  assert.ok(line.endsWith("sk-…wxyz"), line);
  assert.ok(!line.includes(fakeKey));
});
