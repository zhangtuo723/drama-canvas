import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { helpLinks, telegramGroup } from "../web/help-links.js";

const read = (path) =>
  readFileSync(new URL("../" + path, import.meta.url), "utf8");

test("help links point to existing templates and match the published README", () => {
  const readme = read("README.md");
  for (const key of ["bug", "feature", "discovery"]) {
    const url = new URL(helpLinks[key]);
    assert.equal(url.origin, "https://github.com");
    assert.equal(url.pathname, "/zhangtuo723/drama-canvas/issues/new");
    const form = read(
      ".github/ISSUE_TEMPLATE/" + url.searchParams.get("template"),
    );
    assert.match(form, /公开/);
    assert.ok(readme.includes(url.href));
  }
  const { version } = JSON.parse(read("package.json"));
  assert.ok(read("CHANGELOG.md").includes("## " + version));
  assert.ok(readme.includes(helpLinks.changes));
  assert.ok(readme.includes(helpLinks.star));
});

test("the README and viewer share the same Telegram invitation", () => {
  const { telegram } = JSON.parse(read("site/_data/community.json"));
  const urls = read("README.md").match(/https:\/\/t\.me\/[^\s)]+/g) ?? [];
  assert.deepEqual(urls, telegram ? [telegram] : []);
});

test("Telegram accepts a configured group and rejects unrelated links", () => {
  const { telegram } = JSON.parse(read("site/_data/community.json"));
  assert.equal(telegramGroup(telegram), telegram || null);
  for (const invalid of [
    "",
    null,
    undefined,
    "http://t.me/demo123",
    "https://t.me.evil.test/group",
    "https://t.me/",
    "https://t.me/share/url?url=example",
    "https://t.me/boost/example_group",
    "javascript:alert(1)",
  ]) {
    assert.equal(telegramGroup(invalid), null);
  }
  for (const path of [
    "group_example",
    "+abc_123-def",
    "joinchat/abc_123-def",
  ]) {
    assert.equal(telegramGroup("https://t.me/" + path), "https://t.me/" + path);
  }
});
