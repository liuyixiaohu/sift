import { afterEach, describe, expect, it } from "vitest";
import { parseHTML } from "linkedom";

import { checkDetailForCard, getActiveCard } from "../src/jobs/active.js";
import {
  cardHasRepostedText,
  detailMatchesCard,
  detailPanelHasReposted,
  readDetail,
} from "../src/jobs/dom.js";

function installDom(html, url = "https://www.linkedin.com/jobs/search-results/?currentJobId=222") {
  const { document, window } = parseHTML(html);
  globalThis.document = document;
  globalThis.window = window;
  globalThis.location = new URL(url);
  return document;
}

afterEach(() => {
  delete globalThis.document;
  delete globalThis.window;
  delete globalThis.location;
});

describe("repost detection", () => {
  it("ignores Sift's own injected Reposted badge", () => {
    const doc = installDom(`
      <div id="card">
        <span>Software Engineer</span>
        <div class="lj-badges"><span>Reposted</span></div>
      </div>
    `);
    expect(cardHasRepostedText(doc.querySelector("#card"))).toBe(false);
  });

  it("preserves genuine LinkedIn card repost detection", () => {
    const doc = installDom(`
      <div id="card"><span>Software Engineer</span><span>Reposted 2 days ago</span></div>
    `);
    expect(cardHasRepostedText(doc.querySelector("#card"))).toBe(true);
  });

  it("does not scan the whole page when no detail panel exists", () => {
    installDom(`<main><div class="result-card"><span>Reposted 2 days ago</span></div></main>`);
    expect(detailPanelHasReposted()).toBe(false);
  });

  it("preserves genuine repost detection inside the detail panel", () => {
    installDom(`
      <main><article>
        <a href="https://www.linkedin.com/jobs/view/111">Software Engineer</a>
        <strong>Reposted 3 hours ago</strong>
      </article></main>
    `);
    expect(detailPanelHasReposted()).toBe(true);
  });

  it("uses rendered detail identity instead of the URL's ahead-of-DOM job ID", () => {
    const doc = installDom(`
      <main>
        <div class="jobs-search-results-list">
          <div id="card-111">
            <button aria-label="Dismiss Software Engineer job"></button>
            <a href="https://www.linkedin.com/jobs/view/111">Software Engineer</a>
          </div>
          <div id="card-222">
            <button aria-label="Dismiss Product Manager job"></button>
            <a href="https://www.linkedin.com/jobs/view/222">Product Manager</a>
          </div>
        </div>
        <article>
          <a href="https://www.linkedin.com/jobs/view/111">Software Engineer</a>
          <strong>Reposted 3 hours ago</strong>
        </article>
      </main>
    `);

    expect(readDetail().id).toBe("111");
    expect(getActiveCard()).toBe(doc.querySelector("#card-111"));
    expect(detailMatchesCard(doc.querySelector("#card-111"))).toBe(true);
    expect(detailMatchesCard(doc.querySelector("#card-222"))).toBe(false);
  });

  it("does not copy a stale repost flag onto the newly selected card", () => {
    const doc = installDom(`
      <main>
        <div id="card-222">
          <button aria-label="Dismiss Product Manager job"></button>
          <a href="https://www.linkedin.com/jobs/view/222">Product Manager</a>
        </div>
        <article>
          <a href="https://www.linkedin.com/jobs/view/111">Software Engineer</a>
          <strong>Reposted 3 hours ago</strong>
        </article>
      </main>
    `);
    const newlySelectedCard = doc.querySelector("#card-222");

    expect(checkDetailForCard(newlySelectedCard, { renderLists() {} })).toBe(false);
    expect(newlySelectedCard.dataset.ljReasons).toBeUndefined();
  });
});

describe("search results with anonymous detail wrappers", () => {
  it("matches the rendered title and reads inline repost metadata", () => {
    const doc = installDom(`
      <div id="card"><button aria-label="Dismiss Intern job"></button></div>
      <div><div><a href="/jobs/view/111">Intern</a>
        <p>Spring, TX · <span>Reposted 5 days ago</span> · Over 100 people clicked apply</p>
      </div><div><h2>About the job</h2></div></div>
    `);
    expect(detailMatchesCard(doc.querySelector("#card"))).toBe(true);
    expect(detailPanelHasReposted()).toBe(true);
    doc.querySelector("p").textContent = "Spring, TX · Reposted 5 days ago · 20 applicants";
    expect(detailPanelHasReposted()).toBe(true);
  });

  it("ignores neighboring cards and description text", () => {
    installDom(`<main>
      <div><button aria-label="Dismiss Other job"></button><span>Reposted 2 days ago</span></div>
      <div><a href="/jobs/view/222">Intern</a><p>Round Rock, TX · 2 days ago</p>
      <h2>About the job</h2><span>Reposted 2 days ago</span></div>
    </main>`);
    expect(detailPanelHasReposted()).toBe(false);
  });
});

it("ignores empty links and Show all links carrying currentJobId", () => {
  const doc = installDom(`<main>
    <div id="card"><button aria-label="Dismiss Intern job"></button></div>
    <section><a href="/jobs/view/111">Intern</a>
      <div>Spring, TX · Reposted 5 days ago · 50 applicants</div>
      <div><a href="?currentJobId=222"></a><a href="?currentJobId=222">Show all</a>
      <h2>About the job</h2></div>
    </section></main>`);
  expect(readDetail().id).toBe("111");
  expect(detailMatchesCard(doc.querySelector("#card"))).toBe(true);
  expect(detailPanelHasReposted()).toBe(true);
});

it("distinguishes same-title roles by location and fails closed when ambiguous", () => {
  const doc = installDom(`<main><div>
    <div id="nj"><p>Intern</p><p>Example</p><p>New Jersey (Remote)</p><button aria-label="Dismiss Intern job"></button></div>
    <div id="mi"><p>Intern</p><p>Example</p><p>Michigan (Remote)</p><button aria-label="Dismiss Intern job"></button></div>
    </div><section><a role="link">Intern</a><p>Michigan · Reposted 1 day ago</p>
    <h2>About the job</h2></section></main>`);
  expect(getActiveCard()).toBe(doc.querySelector("#mi"));
  expect(detailMatchesCard(doc.querySelector("#nj"))).toBe(false);
  doc.querySelector("section p").textContent = "Reposted 1 day ago";
  expect(getActiveCard()).toBeNull();
});
