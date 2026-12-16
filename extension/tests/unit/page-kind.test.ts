import { expect, it } from "vitest";
import { kindFromDocument, pageMatch, pathTemplate, readPageMatch, samePageKind } from "../../src/shared/page-kind";

it("replaces ids, slugs and names in an address with wildcards", () => {
  expect(pathTemplate("/")).toBe("/");
  expect(pathTemplate("/r/singularity/comments/1ylpzz6/gpt63_astra_reconstructed_4_shredded_documents_in/"))
    .toBe("/r/*/comments/*/*");
  expect(pathTemplate("/r/webdev/new/")).toBe("/r/*/new");
  expect(pathTemplate("/2024/05/how-to-build-a-thing")).toBe("/*/*/*");
  expect(pathTemplate("/@someone")).toBe("/*");
  expect(pathTemplate("/Docs/Guide")).toBe("/docs/guide");
});

it("tells Reddit feeds, posts, profiles and searches apart from the address", () => {
  const kind = (href: string) => pageMatch(href, null)?.kind;
  expect(kind("https://www.reddit.com/")).toBe("feed");
  expect(kind("https://www.reddit.com/r/webdev/new/")).toBe("feed");
  expect(kind("https://www.reddit.com/popular/")).toBe("feed");
  expect(kind("https://www.reddit.com/r/singularity/comments/1ylpzz6/gpt63_astra/")).toBe("post");
  expect(kind("https://www.reddit.com/user/someone/")).toBe("profile");
  expect(kind("https://www.reddit.com/search/?q=cats")).toBe("search");
  expect(kind("https://example.com/find?q=cats")).toBe("search");
  expect(kind("https://example.com/plain")).toBe("other");
});

it("reads the kind from the page when the address does not say", () => {
  const doc = (html: string) => new DOMParser().parseFromString(html, "text/html");
  expect(kindFromDocument(doc('<meta property="og:type" content="article"><h1>T</h1>'))).toBe("article");
  expect(kindFromDocument(doc("<main><ul>" + "<li><a href='/x'>x</a></li>".repeat(8) + "</ul></main>"))).toBe("feed");
  expect(kindFromDocument(doc("<main><article><h1>Title</h1><p>Text</p></article></main>"))).toBe("article");
  expect(kindFromDocument(doc("<main><p>Hello</p></main>"))).toBe("other");
});

it("matches pages of the same kind or address shape, never two unknown pages by kind alone", () => {
  const home = pageMatch("https://www.reddit.com/", null)!;
  const sub = pageMatch("https://www.reddit.com/r/webdev/", null)!;
  const post = pageMatch("https://www.reddit.com/r/x/comments/abc1/t/", null)!;
  const otherPost = pageMatch("https://www.reddit.com/r/y/comments/def2/u/", null)!;
  expect(samePageKind(home, sub)).toBe(true);
  expect(samePageKind(post, otherPost)).toBe(true);
  expect(samePageKind(home, post)).toBe(false);
  expect(samePageKind({ kind: "other", template: "/a" }, { kind: "other", template: "/b" })).toBe(false);
  expect(samePageKind({ kind: "other", template: "/a/*" }, { kind: "other", template: "/a/*" })).toBe(true);
});

it("validates a stored page match", () => {
  expect(readPageMatch({ kind: "post", template: "/r/*/comments/*/*" })).toEqual({ kind: "post", template: "/r/*/comments/*/*" });
  expect(readPageMatch({ kind: "nope", template: "/" })).toBeNull();
  expect(readPageMatch({ kind: "feed", template: "no-slash" })).toBeNull();
  expect(readPageMatch({ kind: "feed", template: "/<script>" })).toBeNull();
});
