import type { Stage } from "./types";
/** What to tell the person, and what to try, for each place a run can stop. Client-safe: no server imports. */
export const STAGE_HINT: Record<Stage, string> = {
  ok: "",
  resolve: "The company name could not be turned into a website. Enter the website address instead.",
  robots: "The site's robots.txt does not allow automated reading. Upload the company's annual report or another file, or enter the profile by hand.",
  fetch: "The site could not be reached. See the reason in the steps, then try again, upload a file, or enter the profile by hand.",
  thin_text: "The site shows almost no text without running its scripts, so there is nothing to read. Upload its annual report or another file, or enter the profile by hand.",
  extract: "The AI's answers could not be used for any page. Try again; if it repeats, the model or the reply format is the cause, not the website.",
  budget: "The run stopped at its limit on model calls or tokens, with what it had found so far.",
  timeout: "The run stopped at its time limit, with what it had found so far.",
  cancelled: "The run was cancelled.",
};
export const STAGE_LABEL: Record<Stage, string> = { ok: "Finished", resolve: "Name lookup", robots: "Blocked by robots.txt", fetch: "Website not reachable", thin_text: "No text to read", extract: "The AI's answers unusable", budget: "Stopped at the budget", timeout: "Stopped at the time limit", cancelled: "Cancelled" };
export const SETTLE: Record<string, string> = {
  country: "Check the address on the website's footer or contact page.", region: "Check the address: the province or state is in the postcode area and the city.", size: "Check the annual report or the about page for the number of employees.",
  sectors: "Read the products or services page to see what the company sells.", activities: "Read the about or products page.", name: "Check the page title or the legal notice.", signals: "Read the innovation, sustainability or news pages.",
};
/** What to tell the person when the first page could not be fetched, by the reason. */
export const FETCH_HINT: Record<string, string> = {
  blocked: "That site blocks automated reading (it refused the request). Upload its annual report or another file, or enter the profile by hand.", not_found: "That page was not found. Check the website address.", timeout: "The site took too long to answer. Try again, or enter the profile by hand.",
  dns: "That website address could not be found. Check the spelling.", tls: "The site's security certificate could not be verified, so it was not read.", server: "The site is having problems and did not answer. Try again later, or enter the profile by hand.",
  not_html: "That address is a file, not a web page. Upload the file instead.", other: "Could not read that website. Enter the profile by hand.",
};
export const CODE_HINT: Record<string, string> = { file: "The file could not be read. Use a PDF, Word or text file of up to 4 MB, with text that can be selected (not a scan).", empty: "The pages state nothing that could be quoted exactly. Try a different company, or upload a document.", llm: "The model could not be reached. Check the key and the account's credits, then try again.", unreadable: STAGE_HINT.extract };
