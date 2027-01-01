// Pure CSV formatting helpers for exporting visible LinkedIn job listings.
// No DOM, no chrome APIs, no side effects.

export const UTF8_BOM = "\uFEFF";

export const JOBS_EXPORT_HEADERS = [
  "title",
  "company",
  "location",
  "workplace type",
  "posted time",
  "job URL",
  "sift flag",
  "date exported",
];

/**
 * RFC 4180 CSV field escaping: quote fields containing commas, double quotes,
 * CR, or LF, and double any embedded double quotes.
 */
export function escapeCsvField(value) {
  const str = value == null ? "" : String(value);
  if (/[",\r\n]/.test(str)) {
    return '"' + str.replace(/"/g, '""') + '"';
  }
  return str;
}

/**
 * Build the download filename for a given YYYY-MM-DD local date string.
 */
export function jobsExportFilename(dateExported) {
  return "sift-jobs-" + dateExported + ".csv";
}

/**
 * Serialize extracted job rows into an RFC 4180 CSV string with a UTF-8 BOM
 * (so Excel opens non-ASCII text properly) and header row.
 */
export function jobsToCsv(jobs, dateExported) {
  const rows = [JOBS_EXPORT_HEADERS.map(escapeCsvField).join(",")];
  for (const job of jobs || []) {
    const row = [
      job.title || "",
      job.company || "",
      job.location || "",
      job.workplaceType || "",
      job.postedTime || "",
      job.url || "",
      job.siftFlag || "",
      dateExported || "",
    ];
    rows.push(row.map(escapeCsvField).join(","));
  }
  return UTF8_BOM + rows.join("\r\n");
}
