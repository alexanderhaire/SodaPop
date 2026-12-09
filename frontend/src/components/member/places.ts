/**
 * Countries and U.S. states for the profile form. The server stores a
 * two-letter country code and a free-text region.
 */

// ISO 3166-1 alpha-2. Names come from the browser, so they are never out of date here.
const COUNTRY_CODES =
  "AD AE AF AG AI AL AM AO AQ AR AS AT AU AW AX AZ BA BB BD BE BF BG BH BI BJ BL BM BN BO BQ BR BS BT BV BW BY BZ " +
  "CA CC CD CF CG CH CI CK CL CM CN CO CR CU CV CW CX CY CZ DE DJ DK DM DO DZ EC EE EG EH ER ES ET FI FJ FK FM FO FR " +
  "GA GB GD GE GF GG GH GI GL GM GN GP GQ GR GS GT GU GW GY HK HM HN HR HT HU ID IE IL IM IN IO IQ IR IS IT JE JM JO JP " +
  "KE KG KH KI KM KN KP KR KW KY KZ LA LB LC LI LK LR LS LT LU LV LY MA MC MD ME MF MG MH MK ML MM MN MO MP MQ MR MS MT " +
  "MU MV MW MX MY MZ NA NC NE NF NG NI NL NO NP NR NU NZ OM PA PE PF PG PH PK PL PM PN PR PS PT PW PY QA RE RO RS RU RW " +
  "SA SB SC SD SE SG SH SI SJ SK SL SM SN SO SR SS ST SV SX SY SZ TC TD TF TG TH TJ TK TL TM TN TO TR TT TV TW TZ " +
  "UA UG UM US UY UZ VA VC VE VG VI VN VU WF WS YE YT ZA ZM ZW";

function regionNames(): (code: string) => string {
  try {
    const names = new Intl.DisplayNames(["en"], { type: "region" });
    return (code) => names.of(code) ?? code;
  } catch {
    return (code) => code;
  }
}

let cachedCountries: { value: string; label: string }[] | null = null;

/** Every country, by name, with the United States first. */
export function countryOptions(): { value: string; label: string }[] {
  if (cachedCountries) return cachedCountries;
  const nameOf = regionNames();
  const all = COUNTRY_CODES.split(" ")
    .map((code) => ({ value: code, label: nameOf(code) }))
    .sort((a, b) => a.label.localeCompare(b.label, "en"));
  cachedCountries = [
    { value: "", label: "Choose a country" },
    { value: "US", label: nameOf("US") },
    ...all.filter((country) => country.value !== "US"),
  ];
  return cachedCountries;
}

export function countryName(code: string | null): string | null {
  if (!code) return null;
  return regionNames()(code.toUpperCase());
}

const US_STATES: [string, string][] = [
  ["AL", "Alabama"],
  ["AK", "Alaska"],
  ["AZ", "Arizona"],
  ["AR", "Arkansas"],
  ["CA", "California"],
  ["CO", "Colorado"],
  ["CT", "Connecticut"],
  ["DE", "Delaware"],
  ["DC", "District of Columbia"],
  ["FL", "Florida"],
  ["GA", "Georgia"],
  ["HI", "Hawaii"],
  ["ID", "Idaho"],
  ["IL", "Illinois"],
  ["IN", "Indiana"],
  ["IA", "Iowa"],
  ["KS", "Kansas"],
  ["KY", "Kentucky"],
  ["LA", "Louisiana"],
  ["ME", "Maine"],
  ["MD", "Maryland"],
  ["MA", "Massachusetts"],
  ["MI", "Michigan"],
  ["MN", "Minnesota"],
  ["MS", "Mississippi"],
  ["MO", "Missouri"],
  ["MT", "Montana"],
  ["NE", "Nebraska"],
  ["NV", "Nevada"],
  ["NH", "New Hampshire"],
  ["NJ", "New Jersey"],
  ["NM", "New Mexico"],
  ["NY", "New York"],
  ["NC", "North Carolina"],
  ["ND", "North Dakota"],
  ["OH", "Ohio"],
  ["OK", "Oklahoma"],
  ["OR", "Oregon"],
  ["PA", "Pennsylvania"],
  ["RI", "Rhode Island"],
  ["SC", "South Carolina"],
  ["SD", "South Dakota"],
  ["TN", "Tennessee"],
  ["TX", "Texas"],
  ["UT", "Utah"],
  ["VT", "Vermont"],
  ["VA", "Virginia"],
  ["WA", "Washington"],
  ["WV", "West Virginia"],
  ["WI", "Wisconsin"],
  ["WY", "Wyoming"],
  ["AS", "American Samoa"],
  ["GU", "Guam"],
  ["MP", "Northern Mariana Islands"],
  ["PR", "Puerto Rico"],
  ["VI", "U.S. Virgin Islands"],
];

/**
 * The states, plus whatever is already saved if it is not one of them, so
 * opening the form never silently changes a member's details.
 */
export function usStateOptions(current: string): { value: string; label: string }[] {
  const options = [{ value: "", label: "Choose a state" }, ...US_STATES.map(([value, label]) => ({ value, label }))];
  if (current && !US_STATES.some(([code]) => code === current)) options.push({ value: current, label: current });
  return options;
}

/** "Ohio, United States" from the codes the server stores. */
export function placeLine(country: string | null, region: string | null): string | null {
  const state = country?.toUpperCase() === "US" ? US_STATES.find(([code]) => code === region)?.[1] : null;
  const parts = [state ?? region, countryName(country)].filter(Boolean);
  return parts.length > 0 ? parts.join(", ") : null;
}
