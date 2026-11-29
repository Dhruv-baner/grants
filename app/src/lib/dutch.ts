// The Dutch companies the live check may read, and its limits. In its own file so the page can use it without pulling in the server-side fetcher.
export interface Company { id: string; name: string; url: string; region: string; } // the region is where the head office is, from general knowledge, for a soft check only
export const DUTCH: Company[] = [
  { id: "nedap", name: "Nedap", url: "https://www.nedap.com", region: "Gelderland" }, { id: "alfen", name: "Alfen", url: "https://alfen.com", region: "Flevoland" }, { id: "avantium", name: "Avantium", url: "https://www.avantium.com", region: "North Holland" },
  { id: "damen", name: "Damen Shipyards", url: "https://www.damen.com", region: "South Holland" }, { id: "fugro", name: "Fugro", url: "https://www.fugro.com", region: "South Holland" }, { id: "asml", name: "ASML", url: "https://www.asml.com", region: "North Brabant" },
  { id: "vanoord", name: "Van Oord", url: "https://www.vanoord.com", region: "South Holland" }, { id: "coolblue", name: "Coolblue", url: "https://www.coolblue.nl", region: "South Holland" }, { id: "philips", name: "Philips", url: "https://www.philips.com", region: "North Holland" },
  { id: "heineken", name: "Heineken", url: "https://www.theheinekencompany.com", region: "North Holland" }, { id: "boskalis", name: "Boskalis", url: "https://boskalis.com", region: "South Holland" }, { id: "vopak", name: "Vopak", url: "https://www.vopak.com", region: "South Holland" },
  { id: "lely", name: "Lely", url: "https://www.lely.com", region: "South Holland" }, { id: "tonys", name: "Tony's Chocolonely", url: "https://tonyschocolonely.com", region: "North Holland" }, { id: "adyen", name: "Adyen", url: "https://www.adyen.com", region: "North Holland" },
  { id: "tomtom", name: "TomTom", url: "https://www.tomtom.com", region: "North Holland" }, { id: "rabobank", name: "Rabobank", url: "https://www.rabobank.com", region: "Utrecht" }, { id: "cosun", name: "Royal Cosun", url: "https://www.cosun.com", region: "North Brabant" },
  { id: "sligro", name: "Sligro", url: "https://www.sligrofoodgroup.com", region: "North Brabant" }, { id: "bavaria", name: "Bavaria", url: "https://www.bavaria.com", region: "North Brabant" },
];
export type Mode = "fetch" | "oneshot" | "agent";
/** How many companies one request may check: the agent runs side by side within the host's time limit, so it takes fewer. */
export const maxFor = (mode: Mode) => (mode === "agent" ? 4 : 6);
export const MAX_COMPANIES = 6;
export { PRICE } from "./agent/cost";
