/**
 * Owner's licences: who issues them, how a member gets one, and which ones a
 * horse needs before a member may hold more than its usual per-member limit.
 *
 * Only a racing commission (or, for registration, HISA) can grant a licence.
 * SodaPop shows the steps, keeps track of where a member is, and checks the
 * licence number once they have it. The guides below repeat what each
 * authority's own pages said when they were checked; the pages win if they
 * have changed since.
 */

import type { Breed } from "./domain.ts";
import { findJurisdictionPreset, JURISDICTION_PRESETS, type SourceRef } from "./presets.ts";

export const LICENSING_AUTHORITY_IDS = ["us-ky", "us-ny", "us-ca", "us-fl", "hisa"] as const;
export type LicensingAuthorityId = (typeof LICENSING_AUTHORITY_IDS)[number];

export const LICENCE_STATUSES = {
  in_progress: "In progress",
  submitted: "Waiting for SodaPop to check",
  verified: "Checked",
  rejected: "Not accepted",
} as const;
export type LicenceStatus = keyof typeof LICENCE_STATUSES;

export interface LicenceStep {
  key: string;
  title: string;
  detail: string;
  link?: { label: string; url: string };
}

export interface LicensingGuide {
  id: LicensingAuthorityId;
  /** Where the guide applies. */
  place: string;
  authority: string;
  /** What the member ends up holding. */
  credential: string;
  /** The credential in a sentence: "a Kentucky owner's licence". */
  short: string;
  whoNeedsOne: string;
  /** What it costs, as the authority states it. Null when its pages do not say. */
  fee: string | null;
  steps: LicenceStep[];
  /** The authority's page on applying. */
  applyUrl: string;
  /** Where SodaPop staff can confirm a licence number, if the authority publishes one. */
  lookup: { label: string; url: string } | null;
  contact: string | null;
  sources: SourceRef[];
  /** When SodaPop last read the authority's pages. */
  checkedOn: string;
}

const CHECKED_ON = "2026-12-09";

export const LICENSING_GUIDES: Record<LicensingAuthorityId, LicensingGuide> = {
  "us-ky": {
    id: "us-ky",
    place: "Kentucky",
    authority: "Kentucky Horse Racing and Gaming Corporation",
    credential: "Owner's licence",
    short: "a Kentucky owner's licence",
    whoNeedsOne:
      "Anyone owning more than 5% of a horse that races in Kentucky. A group names a licensed principal owner and discloses every interest to the stewards.",
    fee: "$150 for a Thoroughbred owner, according to the corporation's application form. A card payment adds $4.",
    steps: [
      {
        key: "form",
        title: "Fill in the licensing application",
        detail: "The fillable application is on the corporation's forms page.",
        link: { label: "Kentucky's licensing forms", url: "https://khrc.ky.gov/new_docs.aspx?cat=32" },
      },
      {
        key: "id",
        title: "Add a copy of your driver's licence",
        detail: "New applicants include a copy or photo of a valid driver's licence.",
      },
      {
        key: "send",
        title: "Hand it in or send it",
        detail:
          "At the licence office of a track with a live meet (Kentucky Horse Park, Churchill Downs, Turfway Park), or by email to KHRCLicensing@ky.gov. Emailed applications take 24 to 48 hours.",
      },
      {
        key: "pay",
        title: "Pay the fee",
        detail: "Cash, cheque, money order or card.",
      },
    ],
    applyUrl: "https://khrc.ky.gov/Newstatic_info.aspx?static_id=554&menuid=31",
    lookup: null,
    contact: "859-246-2040 · KHRCLicensing@ky.gov",
    sources: [
      {
        label: "Kentucky Horse Racing and Gaming Corporation, applying for a horse racing licence",
        url: "https://khrc.ky.gov/Newstatic_info.aspx?static_id=554&menuid=31",
        asOf: "2026",
      },
      {
        label: "810 KAR 4:090, owners and licensing",
        url: "https://apps.legislature.ky.gov/law/kar/titles/810/004/090/",
        asOf: "2024",
      },
    ],
    checkedOn: CHECKED_ON,
  },
  "us-ny": {
    id: "us-ny",
    place: "New York",
    authority: "New York State Gaming Commission",
    credential: "Owner's licence",
    short: "a New York owner's licence",
    whoNeedsOne:
      "When a horse has 35 owners or fewer, every one of them must be licensed. With more than 35, only those holding 3% or more.",
    fee: "$100 for a first owner's licence and $50 to renew, plus $90 to process fingerprints. Cheque or money order only; cards are not accepted.",
    steps: [
      {
        key: "form",
        title: "Fill in the racing licence application and the owner's supplement",
        detail:
          "Hand them in at the Commission's office at any open track, or post them to NYS Gaming Commission – Racing Licensing, PO Box 7500, Schenectady, NY 12301-1439.",
        link: { label: "New York's racing licence application", url: "https://gaming.ny.gov/new-york-state-racing-license-application" },
      },
      {
        key: "documents",
        title: "Add two photos and proof of workers' compensation cover",
        detail:
          "Two 2 × 2 inch passport-quality photos with your name on the back, and form C-105.2 or U-26.3 (CE-200 if you are exempt).",
      },
      {
        key: "fingerprints",
        title: "Give state and federal fingerprints",
        detail: "They can be scanned at the Commission's office at an open track. Needed for a first licence.",
      },
      {
        key: "pay",
        title: "Pay by cheque or money order",
        detail: "Payable to NYS Gaming Commission.",
      },
    ],
    applyUrl: "https://gaming.ny.gov/licensing",
    lookup: {
      label: "Horse Racing Licensing data, New York open data",
      url: "https://data.ny.gov/Government-Finance/Horse-Racing-Licensing/cz9u-yj7m/data_preview",
    },
    contact: null,
    sources: [
      { label: "New York State Gaming Commission, licensing", url: "https://gaming.ny.gov/licensing", asOf: "2026" },
      {
        label: "New York owner licensing thresholds (Thoroughbred Daily News)",
        url: "https://www.thoroughbreddailynews.com/new-york-commission-again-takes-aim-at-reducing-mutuel-couplings/",
        asOf: "2026",
      },
    ],
    checkedOn: CHECKED_ON,
  },
  "us-ca": {
    id: "us-ca",
    place: "California",
    authority: "California Horse Racing Board",
    credential: "Owner's licence (Class A)",
    short: "a California owner's licence",
    whoNeedsOne:
      "California licenses owners, and a company that owns a horse names every holder and their percentage. Ask the stable whether a share your size needs its own licence.",
    fee: "$150 for a Class A owner's licence. Fingerprints are free at a CHRB licensing office.",
    steps: [
      {
        key: "form",
        title: "Fill in form CHRB 4, Application for License",
        detail:
          "Side one, and side two for owners. Sign it and email it to a CHRB licensing office or take it in; most new applicants have to go in person.",
        link: { label: "California's page for new applicants", url: "https://www.chrb.ca.gov/new_licenses.html" },
      },
      {
        key: "fingerprints",
        title: "Have Live Scan fingerprints taken",
        detail:
          "Free at any CHRB licensing office; other Live Scan sites charge their own fee. Bring form BCIA 8016. Prints are due within 45 days of a temporary licence.",
      },
      {
        key: "photo",
        title: "Have your photo taken at a CHRB licensing office",
        detail: "The printed licence needs a photo taken there. Photos sent by email or post are not accepted.",
      },
      { key: "pay", title: "Pay the fee", detail: "$150 for a Class A owner." },
    ],
    applyUrl: "https://www.chrb.ca.gov/new_licenses.html",
    lookup: { label: "CHRB licence search", url: "https://www.chrb.ca.gov/license_search.html" },
    contact: "information@chrb.ca.gov",
    sources: [
      { label: "CHRB, new applicants", url: "https://www.chrb.ca.gov/new_licenses.html", asOf: "2026" },
      { label: "CHRB, occupational licence fees", url: "https://www.chrb.ca.gov/occupational_license_fees.html", asOf: "2026" },
    ],
    checkedOn: CHECKED_ON,
  },
  "us-fl": {
    id: "us-fl",
    place: "Florida",
    authority: "Florida Gaming Control Commission, Division of Pari-Mutuel Wagering",
    credential: "Pari-mutuel occupational licence (professional, individual)",
    short: "a Florida occupational licence",
    whoNeedsOne:
      "The officers and managers of a company that owns a horse racing in Florida, and anyone holding 10% or more of it.",
    fee: "$80 for a three-year professional licence, under rule 75-5.001. The fingerprint provider charges its own fee.",
    steps: [
      {
        key: "form",
        title: "Apply online",
        detail:
          "Apply for a pari-mutuel professional individual occupational licence through the state's licensing portal, MyFloridaLicense.com. The Commission's page links to it.",
        link: { label: "Florida's page on applying", url: "https://flgaming.gov/pmw/license/apply/" },
      },
      {
        key: "fingerprints",
        title: "Have your fingerprints taken electronically",
        detail: "At a Live Scan provider. Give it the Commission's ORI number, FL925184Z.",
      },
      { key: "pay", title: "Pay the fee", detail: "$80 for three years." },
    ],
    applyUrl: "https://flgaming.gov/pmw/license/apply/",
    lookup: { label: "Check License Status, on the Commission's page", url: "https://flgaming.gov/pmw/license/apply/" },
    contact: null,
    sources: [
      { label: "Florida Gaming Control Commission, applying for a licence", url: "https://flgaming.gov/pmw/license/apply/", asOf: "2026" },
      {
        label: "Fla. Admin. Code R. 75-5.001, occupational licensure",
        url: "https://www.law.cornell.edu/regulations/florida/Fla-Admin-Code-Ann-R-75-5-001",
        asOf: "current",
      },
    ],
    checkedOn: CHECKED_ON,
  },
  hisa: {
    id: "hisa",
    place: "Thoroughbred racing anywhere in the U.S.",
    authority: "Horseracing Integrity and Safety Authority (HISA)",
    credential: "Registration as an owner",
    short: "HISA registration",
    whoNeedsOne: "Owners of 5% or more of a Thoroughbred that races in the U.S. Below 5%, you need not register.",
    fee: null,
    steps: [
      {
        key: "account",
        title: "Create an account in the HISA portal",
        detail: "Use the Register link on the portal's sign-in page.",
        link: { label: "HISA portal", url: "https://portal.hisausapps.org/login" },
      },
      {
        key: "register",
        title: "Register as an owner",
        detail:
          "When a company or group owns the horse, one owner acts as its Designated Owner in the portal. For a horse on SodaPop that is usually the stable.",
      },
    ],
    applyUrl: "https://hisaus.org/?occupation=owners",
    lookup: null,
    contact: "1-877-513-2919 · feedback@hisaus.org",
    sources: [
      { label: "HISA, information for owners", url: "https://hisaus.org/?occupation=owners", asOf: "2026" },
      {
        label: "HISA registration rule (owners below 5% need not register)",
        url: "https://www.govinfo.gov/content/pkg/FR-2024-02-20/html/2024-03301.htm",
        asOf: "2024",
      },
    ],
    checkedOn: CHECKED_ON,
  },
};

export function isLicensingAuthority(value: string): value is LicensingAuthorityId {
  return (LICENSING_AUTHORITY_IDS as readonly string[]).includes(value);
}

/**
 * The licences a member needs before they may hold more than a horse's usual
 * per-member limit: the owner's licence of the state where it races and, for
 * a Thoroughbred, HISA registration. Null when SodaPop has no guide for where
 * the horse races, in which case the usual limit applies to everyone.
 *
 * This asks for every licence the horse could need above the limit, which is
 * stricter than some states (Florida's own line is 10%). Counsel may narrow it.
 */
export function licencesNeededFor(jurisdiction: string, breed: Breed): LicensingAuthorityId[] | null {
  const preset = findJurisdictionPreset(jurisdiction) ?? JURISDICTION_PRESETS.find((candidate) => candidate.label === jurisdiction);
  if (!preset || !isLicensingAuthority(preset.id) || preset.id === "hisa") return null;
  return breed === "thoroughbred" ? [preset.id, "hisa"] : [preset.id];
}

/** "a Kentucky owner's licence and HISA registration" */
export function describeLicences(ids: readonly LicensingAuthorityId[]): string {
  const names = ids.map((id) => LICENSING_GUIDES[id].short);
  if (names.length <= 1) return names[0] ?? "";
  return `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
}
