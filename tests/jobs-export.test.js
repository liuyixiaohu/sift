import { afterEach, describe, expect, it, vi } from "vitest";
import { parseHTML } from "linkedom";
import {
  JOBS_EXPORT_HEADERS,
  UTF8_BOM,
  escapeCsvField,
  jobsExportFilename,
  jobsToCsv,
} from "../src/shared/jobs-export.js";
import {
  collectVisibleJobs,
  getJobPostedTime,
  getJobUrl,
  isCardVisibleForExport,
} from "../src/jobs/export.js";

afterEach(() => {
  vi.unstubAllGlobals();
});

function installSearchDom(
  html,
  url = "https://www.linkedin.com/jobs/search-results/?keywords=swe"
) {
  const { document } = parseHTML(html);
  vi.stubGlobal("document", document);
  vi.stubGlobal("location", new URL(url));
  vi.stubGlobal("getComputedStyle", (el) => ({
    display: el.getAttribute?.("data-display") || el.style?.display || "block",
    visibility: el.getAttribute?.("data-visibility") || el.style?.visibility || "visible",
  }));
  return document;
}

function setInnerText(card, lines) {
  Object.defineProperty(card, "innerText", {
    configurable: true,
    get: () => lines.join("\n"),
  });
}

describe("CSV helpers", () => {
  it("uses the exact required headers and filename format", () => {
    expect(JOBS_EXPORT_HEADERS).toEqual([
      "title",
      "company",
      "location",
      "workplace type",
      "posted time",
      "job URL",
      "sift flag",
      "date exported",
    ]);
    expect(jobsExportFilename("2027-01-01")).toBe("sift-jobs-2027-01-01.csv");
  });

  it("escapes commas, double quotes, and newlines per RFC 4180", () => {
    expect(escapeCsvField("Plain text")).toBe("Plain text");
    expect(escapeCsvField("New York, NY")).toBe('"New York, NY"');
    expect(escapeCsvField('Engineer "Core"')).toBe('"Engineer ""Core"""');
    expect(escapeCsvField("Line 1\nLine 2")).toBe('"Line 1\nLine 2"');
    expect(escapeCsvField("Line 1\r\nLine 2")).toBe('"Line 1\r\nLine 2"');
    expect(escapeCsvField('A, "B"\nC')).toBe('"A, ""B""\nC"');
    expect(escapeCsvField(null)).toBe("");
    expect(escapeCsvField(undefined)).toBe("");
  });

  it("serializes jobs to CSV with UTF-8 BOM, blank missing fields, and CRLF line endings", () => {
    const csv = jobsToCsv(
      [
        {
          title: 'Staff Engineer, "Platform"',
          company: "Café Zürich GmbH",
          location: "San Francisco, CA",
          workplaceType: "Hybrid",
          postedTime: "2 days ago",
          url: "https://www.linkedin.com/jobs/view/123456/",
          siftFlag: "dimmed",
        },
        {
          title: "Backend Engineer",
          company: "Beta\nLabs",
          location: "",
          workplaceType: "",
          postedTime: "",
          url: "",
          siftFlag: "",
        },
      ],
      "2027-01-01"
    );

    expect(csv.startsWith(UTF8_BOM)).toBe(true);
    expect(csv).toBe(
      UTF8_BOM +
        [
          "title,company,location,workplace type,posted time,job URL,sift flag,date exported",
          '"Staff Engineer, ""Platform""",Café Zürich GmbH,"San Francisco, CA",Hybrid,2 days ago,https://www.linkedin.com/jobs/view/123456/,dimmed,2027-01-01',
          'Backend Engineer,"Beta\nLabs",,,,,,2027-01-01',
        ].join("\r\n")
    );
  });
});

describe("collectVisibleJobs", () => {
  it("extracts visible job fields accurately and excludes cards hidden by Sift", () => {
    const document = installSearchDom(`
      <div class="list">
        <div class="card" id="c1">
          <a href="https://www.linkedin.com/jobs/view/1001/?trackingId=abc&amp;refId=xyz">Software Engineer</a>
          <button aria-label="Dismiss Software Engineer job"></button>
          <time>2 days ago</time>
        </div>
        <div class="card" id="c2">
          <a href="/jobs/search-results/?currentJobId=2002&amp;keywords=swe">Product Engineer</a>
          <button aria-label="Dismiss Product Engineer job"></button>
          <span>Viewed · 1 week ago</span>
        </div>
        <div class="card lj-card-hidden" id="c3">
          <a href="https://www.linkedin.com/jobs/view/3003/">Hidden Role</a>
          <button aria-label="Dismiss Hidden Role job"></button>
        </div>
        <div class="card lj-card-dimmed" id="c4">
          <a href="https://www.linkedin.com/jobs/view/4004/">Dimmed Role</a>
          <button aria-label="Dismiss Dimmed Role job"></button>
          <div class="lj-badges"><span>Reposted 9 days ago</span><span>Remote</span></div>
        </div>
      </div>
    `);

    setInnerText(document.getElementById("c1"), [
      "Software Engineer (Verified job)",
      "Software Engineer",
      "Acme, Inc.",
      "Plano, TX (On-site)",
      "2 days ago",
    ]);
    setInnerText(document.getElementById("c2"), [
      "Product Engineer",
      "Product Engineer",
      "Blossom",
      "Berkeley, CA",
      "Viewed",
      "1 week ago",
    ]);
    setInnerText(document.getElementById("c3"), ["Hidden Role", "Skip Co", "Austin, TX (Hybrid)"]);
    setInnerText(document.getElementById("c4"), [
      "Dimmed Role",
      "Steady Co",
      "Medical, +1 benefit",
    ]);

    const jobs = collectVisibleJobs();
    expect(jobs).toEqual([
      {
        title: "Software Engineer",
        company: "Acme, Inc.",
        location: "Plano, TX",
        workplaceType: "On-site",
        postedTime: "2 days ago",
        url: "https://www.linkedin.com/jobs/view/1001/",
        siftFlag: "",
      },
      {
        title: "Product Engineer",
        company: "Blossom",
        location: "Berkeley, CA",
        workplaceType: "",
        postedTime: "1 week ago",
        url: "https://www.linkedin.com/jobs/view/2002/",
        siftFlag: "",
      },
      {
        title: "Dimmed Role",
        company: "Steady Co",
        location: "",
        workplaceType: "",
        postedTime: "",
        url: "https://www.linkedin.com/jobs/view/4004/",
        siftFlag: "dimmed",
      },
    ]);
  });

  it("handles display:contents cards whose sole visible child was hidden by Sift", () => {
    const document = installSearchDom(`
      <div class="list">
        <div class="card" id="hidden-contents" data-display="contents">
          <div class="inner lj-card-hidden" data-display="none">
            <a href="https://www.linkedin.com/jobs/view/1111/">Role A</a>
            <button aria-label="Dismiss Role A job"></button>
          </div>
        </div>
        <div class="card" id="visible-contents" data-display="contents">
          <div class="inner lj-card-dimmed" data-display="block">
            <a href="https://www.linkedin.com/jobs/view/2222/">Role B</a>
            <button aria-label="Dismiss Role B job"></button>
          </div>
        </div>
      </div>
    `);

    setInnerText(document.getElementById("hidden-contents"), ["Role A", "Co A", "Boston, MA"]);
    setInnerText(document.getElementById("visible-contents"), [
      "Role B",
      "Co B",
      "United States (Remote)",
    ]);

    expect(isCardVisibleForExport(document.getElementById("hidden-contents"))).toBe(false);
    expect(isCardVisibleForExport(document.getElementById("visible-contents"))).toBe(true);
    expect(collectVisibleJobs()).toEqual([
      {
        title: "Role B",
        company: "Co B",
        location: "United States",
        workplaceType: "Remote",
        postedTime: "",
        url: "https://www.linkedin.com/jobs/view/2222/",
        siftFlag: "dimmed",
      },
    ]);
  });

  it("excludes cards hidden by style or hidden attribute and returns [] when none are visible", () => {
    const document = installSearchDom(`
      <div class="list">
        <div class="card" id="none" data-display="none">
          <button aria-label="Dismiss A job"></button>
        </div>
        <div class="card" id="vis-hidden" data-visibility="hidden">
          <button aria-label="Dismiss B job"></button>
        </div>
        <div hidden>
          <div class="card" id="anc-hidden">
            <button aria-label="Dismiss C job"></button>
          </div>
        </div>
      </div>
    `);

    for (const id of ["none", "vis-hidden", "anc-hidden"]) {
      setInnerText(document.getElementById(id), ["Role", "Co", "Seattle, WA"]);
    }
    expect(collectVisibleJobs()).toEqual([]);
  });

  it("reads standalone workplace chips and reposted times without guessing missing fields", () => {
    const document = installSearchDom(`
      <div class="list">
        <div class="card" id="chip">
          <a href="https://www.linkedin.com/jobs/view/5005/">Data Intern</a>
          <button aria-label="Dismiss Data Intern job"></button>
          <span>Hybrid</span>
          <span>Reposted 3 days ago · 40 applicants</span>
        </div>
        <div class="card" id="no-url">
          <a href="/jobs/search-results/?keywords=intern">No ID Role</a>
          <button aria-label="Dismiss No ID Role job"></button>
        </div>
      </div>
    `);

    setInnerText(document.getElementById("chip"), ["Data Intern", "Example Co", "New York, NY"]);
    setInnerText(document.getElementById("no-url"), ["No ID Role", "Mystery Co"]);

    expect(getJobPostedTime(document.getElementById("chip"))).toBe("Reposted 3 days ago");
    expect(getJobUrl(document.getElementById("no-url"))).toBe("");
    expect(collectVisibleJobs()).toEqual([
      {
        title: "Data Intern",
        company: "Example Co",
        location: "New York, NY",
        workplaceType: "Hybrid",
        postedTime: "Reposted 3 days ago",
        url: "https://www.linkedin.com/jobs/view/5005/",
        siftFlag: "",
      },
      {
        title: "No ID Role",
        company: "Mystery Co",
        location: "",
        workplaceType: "",
        postedTime: "",
        url: "",
        siftFlag: "",
      },
    ]);
  });

  it("ignores cards with no readable title, company, or URL", () => {
    const document = installSearchDom(`
      <div class="list">
        <div class="card" id="empty">
          <button aria-label="Dismiss"></button>
        </div>
        <div class="card" id="real">
          <a href="https://www.linkedin.com/jobs/view/7777/">Real Job</a>
          <button aria-label="Dismiss Real Job job"></button>
        </div>
      </div>
    `);

    setInnerText(document.getElementById("empty"), []);
    setInnerText(document.getElementById("real"), ["Real Job", "Real Co", "Denver, CO"]);

    expect(collectVisibleJobs()).toEqual([
      {
        title: "Real Job",
        company: "Real Co",
        location: "Denver, CO",
        workplaceType: "",
        postedTime: "",
        url: "https://www.linkedin.com/jobs/view/7777/",
        siftFlag: "",
      },
    ]);
  });

  it("falls back to componentkey job-card-component-ref-<id> when cards have no links", () => {
    const document = installSearchDom(`
      <div class="list">
        <div class="card" id="nested-key">
          <div componentkey="job-card-component-ref-4490619154">
            <button aria-label="Dismiss Staff Engineer job"></button>
          </div>
        </div>
        <div class="card" id="self-key" componentkey="job-card-component-ref-9988776655">
          <button aria-label="Dismiss Designer job"></button>
        </div>
        <div class="card" id="bad-key">
          <div componentkey="job-card-component-ref-not-a-number">
            <button aria-label="Dismiss Analyst job"></button>
          </div>
        </div>
        <div class="card" id="skip-bad-key">
          <div componentkey="job-card-component-ref-abc"></div>
          <div componentkey="job-card-component-ref-1234567890">
            <button aria-label="Dismiss QA Engineer job"></button>
          </div>
        </div>
      </div>
    `);

    setInnerText(document.getElementById("nested-key"), ["Staff Engineer", "Acme", "SF, CA"]);
    setInnerText(document.getElementById("self-key"), ["Designer", "Beta", "NY, NY"]);
    setInnerText(document.getElementById("bad-key"), ["Analyst", "Gamma", "LA, CA"]);
    setInnerText(document.getElementById("skip-bad-key"), ["QA Engineer", "Delta", "Austin, TX"]);

    expect(getJobUrl(document.getElementById("nested-key"))).toBe(
      "https://www.linkedin.com/jobs/view/4490619154/"
    );
    expect(getJobUrl(document.getElementById("self-key"))).toBe(
      "https://www.linkedin.com/jobs/view/9988776655/"
    );
    expect(getJobUrl(document.getElementById("bad-key"))).toBe("");
    expect(getJobUrl(document.getElementById("skip-bad-key"))).toBe(
      "https://www.linkedin.com/jobs/view/1234567890/"
    );
  });
});
