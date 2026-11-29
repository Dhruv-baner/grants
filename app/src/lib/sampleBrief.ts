// A made-up company brief with known facts, for testing the document path end to end. Client-safe: no server imports.
import type { AgentResult } from "./agent/types";
export const SAMPLE_BRIEF = `Veldkamp Energietechniek B.V.
Company overview and investment plan 2027

About the company

Veldkamp Energietechniek B.V. is a manufacturer of industrial heat pumps and heat recovery systems. The company is based in Ede, in the province of Gelderland, the Netherlands. Our head office and production site are at Industrieweg 14, 6718 TA Ede.

Veldkamp was founded in 1998. We employ 62 people, of whom 9 work in our research and development team. Annual turnover in 2025 was EUR 14.2 million. Veldkamp is a small and medium-sized enterprise (SME).

We design and manufacture industrial heat pumps and heat recovery systems for the food and beverage industry and for the chemical sector. Our customers are in the Netherlands, Germany and Belgium.

Technology and research and development

Our in-house R&D team of 9 engineers develops heat pump compressors, heat exchangers and control software. We work together with a Dutch university of applied sciences on testing and validation. Our engineers register their R&D hours, and we have applied for the WBSO scheme in previous years.

Investment plan 2027

In 2027 we plan two projects.

Project 1 is a new high-temperature heat pump. We will develop a heat pump that delivers process heat of up to 140 degrees Celsius for the food and chemical industries. The R&D budget is EUR 1.2 million over 24 months. The project needs about 12,000 hours of development work per year. We plan to start on 1 March 2027 and to build a prototype for tests at a customer site.

Project 2 is the energy transition of our own production site. We will replace our two gas-fired boilers with a heat pump system and add heat recovery from our test installations. We will also install solar panels on the roof of our production hall. The planned investment is EUR 450,000. Nothing has been ordered or signed yet. We plan to place the orders in the second quarter of 2027.

Sustainability

We aim to cut the natural gas use of our site by 80 percent by 2028. Our products help customers reduce CO2 emissions from industrial heat and save energy.

This is a fictional company created for a demonstration. Any resemblance to a real company is coincidental.
`;
export const SAMPLE_EXPECT = { country: "NL", region: "Gelderland", size: "medium", sectors: ["Industry & manufacturing", "Energy & climate"] };
/** What the agent should find in the sample brief, as a short list of checks with what it actually found. */
export function checkSample(r: AgentResult): { label: string; ok: boolean; detail: string }[] {
  const e = (f: string) => r.ledger.find((x) => x.field === f); const d = (f: string) => (e(f) ? `${e(f)!.value} (${e(f)!.confidence})` : "not found");
  return [
    { label: "The run finished with a usable result", ok: r.ok, detail: r.ok ? r.stage : `${r.stage}${r.code ? ` (${r.code})` : ""}` },
    { label: "Country is the Netherlands, backed by a quote", ok: e("country")?.value === "NL" && e("country")?.confidence === "stated", detail: d("country") },
    { label: "Region is Gelderland", ok: e("region")?.value === "Gelderland", detail: d("region") },
    { label: "Size is medium, from the stated 62 employees", ok: e("size")?.value === "medium" && e("size")?.confidence === "stated", detail: d("size") },
    { label: "A sector from the brief is found (industry or energy)", ok: SAMPLE_EXPECT.sectors.some((s) => e("sectors")?.value.includes(s)), detail: d("sectors") },
    { label: "What it does mentions heat pumps", ok: /heat pump/i.test(e("activities")?.value ?? ""), detail: d("activities").slice(0, 90) },
    { label: "Every fact has a quote from the brief", ok: r.ledger.length > 0 && r.ledger.every((x) => x.sources.length > 0 && x.sources.every((s) => s.quote.length >= 8)), detail: `${r.ledger.length} facts` },
    { label: "Under 2 cents and under 30 seconds", ok: r.costUsd < 0.02 && r.ms < 30_000, detail: `${(r.costUsd * 100).toFixed(2)} cents, ${(r.ms / 1000).toFixed(1)} s` },
  ];
}
