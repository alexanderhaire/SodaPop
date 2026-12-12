/**
 * Four more sample horses whose shares trade, added to the first sample data
 * so the practice market has several markets and not one.
 *
 * Everything here is fictional, like the rest of the sample data. Each horse
 * closed its offering about three months ago and has raced for its owners
 * since: Cherry Cola and Sarsaparilla for Cherry Fizz Racing, Root Beer Float
 * and Lemon Lime for Root Beer Stables. Each is open to every member, with no
 * limit per member, and sample members bought the shares before the close.
 *
 * The same code serves a new sample site and one loaded before these horses
 * existed. The first load calls it at its end; the server calls it again at
 * each start, so a site that already has sample data, with its visitors'
 * accounts and orders, gains the horses once, without being emptied. The
 * record of which horses are in is kept in platform_state (MORE_HORSES_KEY).
 *
 * A horse is added whole or not at all: every step of its life so far, from
 * the listing to the latest race, is made inside one transaction, through the
 * same services the API uses, and the record is written in that transaction.
 * If a step cannot be done, as when a visitor signed in as a sample stable has
 * changed it so that its listings cannot be approved, the horse's transaction
 * is undone, one line says why in the log, the site stays as it was, and the
 * next start tries again. Nothing here stops the server from starting.
 */

import { dollars, type UpdateKind } from "@sodapop/shared";
import { findUserById, type AuthUser } from "../auth.ts";
import type { AppContext } from "../context.ts";
import { one } from "../db/index.ts";
import { getState } from "../platform.ts";
import { declareDistribution, markDistributionPaid, recordRace } from "../services/books.ts";
import { closeOffering } from "../services/closing.ts";
import { addDocument, createListing } from "../services/listings.ts";
import { DEMO_ACCOUNTS } from "./accounts.ts";
import { HISTORY_TO_COME, markOfLaterHorse, MORE_HORSES_KEY, type MoreHorses } from "./sampleMarkets.ts";
import {
  dateAt,
  daysFromNow,
  joined,
  listingInput,
  race,
  sampleDocument,
  sampleSteps,
  type ListingSpec,
  type SampleBill,
} from "./sampleTools.ts";

/** The offering went live this many months back, and closed on the first of the month after. */
const WENT_LIVE_MONTHS_BACK = 4;
const CLOSED_MONTHS_BACK = 3;
/** The months of bills on the books since the close. */
const BILL_MONTHS = [3, 2, 1];

/** What has happened to a horse since its offering closed, each so many days ago, in the order it happened. */
type Happening =
  | { what: "race"; daysAgo: number; result: Omit<Parameters<typeof race>[0], "raceDate"> }
  | { what: "payout"; daysAgo: number; total: number; memo: string }
  | { what: "news"; daysAgo: number; kind: UpdateKind; title: string; body: string };

interface SampleHorse {
  /** The key of the horse's market (sampleMarkets.ts), and of its entry in the record of horses added. */
  key: string;
  name: string;
  /** The sample stable that lists it, by its slug, and the sample account that manages that stable. */
  stableSlug: string;
  manager: string;
  /** The part of the horse above which an owner needs a licence where it races. */
  licensingThresholdBps: number;
  listing: Omit<ListingSpec, "stableId">;
  /** The sample members who bought before the close, and how many shares each. */
  buyers: readonly { email: string; units: number }[];
  /** Bills paid in the days after the close, and those of each month since. */
  openingBills: readonly SampleBill[];
  monthlyBills: readonly SampleBill[];
  welcome: string;
  since: readonly Happening[];
}

const SAM = DEMO_ACCOUNTS.member;
const ANA = "ana@sodapop.test";
const MARCUS = "marcus@sodapop.test";
const PRIYA = "priya@sodapop.test";

const year = () => new Date().getUTCFullYear();

/** The four horses, in the order they are added. */
function sampleHorses(): SampleHorse[] {
  return [
    {
      key: "cherry-cola",
      name: "Cherry Cola",
      stableSlug: "cherry-fizz-racing",
      manager: DEMO_ACCOUNTS.stable,
      licensingThresholdBps: 500,
      listing: {
        jurisdiction: "us-ky",
        tier: "mid",
        insuredValueCents: dollars(22_000),
        managementFeeBps: 500,
        horse: {
          name: "Cherry Cola",
          breed: "thoroughbred",
          sex: "filly",
          color: "Dark bay",
          foaledYear: year() - 3,
          sire: "Fizz Factor",
          dam: "Cherry Phosphate",
          damSire: "Counter Service",
          registrationNumber: null,
          trainerName: "Hattie Clay",
          trainerBase: "Churchill Downs, Louisville, Kentucky",
          status: "racing",
          story:
            "Cherry Cola is a quick dark bay filly the stable bought privately as a two-year-old in training. She took four starts to learn her job and has run a little better each time since. She is a sprinter with early speed, and she runs in allowance company in Kentucky. This is sample data for demonstration.",
          photoUrl: null,
          priorStarts: 6,
          priorWins: 1,
          priorSeconds: 1,
          priorThirds: 2,
          priorEarningsCents: dollars(38_900),
        },
        terms: {
          structure: "prepaid",
          valuationCents: dollars(22_000),
          valuationBasis:
            "Bought privately for $18,000 fourteen months ago. Since then she has won a maiden race and placed in two allowance races; a bloodstock agent who has not worked for the stable put her between $20,000 and $25,000.",
          acquisitionCostCents: dollars(18_000),
          acquisitionNote: "Bought privately as a two-year-old in training",
          unitsTotal: 1_300,
          unitsRetained: 130,
          reserveMonths: 12,
          setupCostsCents: dollars(2_400),
          minUnitsToClose: 300,
          maxUnitsPerMember: null,
          closesOn: null,
          saleCarryBps: 1_000,
          perks: "Morning workouts by arrangement, paddock and winner's circle access on race days, a monthly owners' call.",
          riskNotes:
            "She is lightly raced, and what she is worth depends on a handful of starts. A filly with early speed can win clear one day and be caught the next.",
        },
        racingAssumptions: {
          startsPerYear: 8,
          averagePurseCents: dollars(42_000),
          fieldSize: 8,
          finishRatesBps: [1_700, 1_500, 1_400, 1_200, 1_000],
        },
      },
      buyers: [
        { email: ANA, units: 430 },
        { email: MARCUS, units: 390 },
        { email: PRIYA, units: 200 },
        { email: SAM, units: 45 },
      ],
      openingBills: [
        {
          category: "professional_fees",
          day: 3,
          amount: 1_700,
          memo: "Co-ownership agreement and entity filing",
          payee: "Bluegrass Equine Law (sample)",
        },
        {
          category: "veterinary",
          day: 4,
          amount: 550,
          memo: "Pre-offering veterinary examination and X-rays",
          payee: "Dr. P. Amara, DVM (sample)",
        },
      ],
      monthlyBills: [
        { category: "insurance", day: 1, amount: 110, memo: "Mortality insurance, monthly instalment", payee: "Paddock Mutual (sample)" },
        { category: "platform_fee", day: 1, amount: 75, memo: "SodaPop servicing fee", payee: "SodaPop" },
        { category: "farrier", day: 11, amount: 150, memo: "Shoeing", payee: "T. Brandt, farrier (sample)" },
        { category: "professional_fees", day: 15, amount: 100, memo: "Bookkeeping", payee: "Stride Accounting (sample)" },
        { category: "veterinary", day: 19, amount: 380, memo: "Routine care", payee: "Dr. P. Amara, DVM (sample)" },
        { category: "transport", day: 23, amount: 160, memo: "Van to the races", payee: "Bluegrass Horse Transport (sample)" },
        { category: "supplies", day: 25, amount: 130, memo: "Supplements and tack", payee: "Hattie Clay Racing (sample)" },
        { category: "training", day: 28, amount: 2_900, memo: "Training, day rate $95", payee: "Hattie Clay Racing (sample)" },
      ],
      welcome:
        "The offering has closed and the operating account is funded. Thank you all. She is in steady work at Churchill Downs and runs this month. Every workout, every vet visit and every bill will be posted here.",
      since: [
        {
          what: "race",
          daysAgo: 78,
          result: { track: "Churchill Downs", purseCents: dollars(42_000), fieldSize: 9, finishPosition: 4, jockeyName: "L. Abara (sample)" },
        },
        {
          what: "news",
          daysAgo: 77,
          kind: "race_result",
          title: "Fourth at Churchill Downs",
          body: "She broke a step slow and ran on well through the stretch. A fair first run for the partnership. The purse and every deduction are on the ledger.",
        },
        {
          what: "race",
          daysAgo: 52,
          result: {
            track: "Churchill Downs",
            raceClass: "allowance_optional_claiming",
            purseCents: dollars(40_000),
            fieldSize: 8,
            finishPosition: 2,
            jockeyName: "L. Abara (sample)",
            notes: "Led to the eighth pole and was caught late.",
          },
        },
        {
          what: "news",
          daysAgo: 51,
          kind: "race_result",
          title: "Second at Churchill Downs",
          body: "She went to the front, set an honest pace and was caught only in the last few strides. I am proposing a small payout from her part of the purse.",
        },
        { what: "payout", daysAgo: 44, total: 2_600, memo: "Part of her second-place purse at Churchill Downs" },
        {
          what: "race",
          daysAgo: 31,
          result: { track: "Churchill Downs", purseCents: dollars(44_000), fieldSize: 10, finishPosition: 5, jockeyName: "L. Abara (sample)" },
        },
        {
          what: "news",
          daysAgo: 30,
          kind: "race_result",
          title: "Fifth at Churchill Downs",
          body: "A bigger field and a wide trip. Hattie was not unhappy with her and will keep her at six furlongs.",
        },
        {
          what: "race",
          daysAgo: 15,
          result: {
            track: "Churchill Downs",
            purseCents: dollars(46_000),
            fieldSize: 8,
            finishPosition: 1,
            jockeyName: "L. Abara (sample)",
            notes: "Broke on top, was never headed and won by two lengths.",
          },
        },
        {
          what: "news",
          daysAgo: 14,
          kind: "race_result",
          title: "Winner at Churchill Downs",
          body: "She put it all together: away first, in front all the way and two lengths clear at the line. After the jockey, the trainer, the barn and my management fee, most of the winner's part of the purse reached the operating account.",
        },
      ],
    },
    {
      key: "root-beer-float",
      name: "Root Beer Float",
      stableSlug: "root-beer-stables",
      manager: DEMO_ACCOUNTS.secondStable,
      licensingThresholdBps: 300,
      listing: {
        jurisdiction: "us-ny",
        tier: "regional",
        insuredValueCents: dollars(36_000),
        managementFeeBps: 500,
        horse: {
          name: "Root Beer Float",
          breed: "thoroughbred",
          sex: "gelding",
          color: "Chestnut",
          foaledYear: year() - 6,
          sire: "Float Along",
          dam: "Two Scoops",
          damSire: "Malted Major",
          registrationNumber: null,
          trainerName: "Carmen Vidal",
          trainerBase: "Aqueduct, Ozone Park, New York",
          status: "racing",
          story:
            "Root Beer Float is a six-year-old chestnut gelding, a New York-bred who has made his living in claiming races at Aqueduct. The stable claimed him for $36,000 in the summer, off two wins. He has found the going harder this autumn and has dropped into cheaper races, where another owner can claim him at any start. This is sample data for demonstration.",
          photoUrl: null,
          priorStarts: 31,
          priorWins: 6,
          priorSeconds: 5,
          priorThirds: 4,
          priorEarningsCents: dollars(187_650),
        },
        terms: {
          structure: "prepaid",
          valuationCents: dollars(36_000),
          valuationBasis: "Claimed for $36,000 two months before the offering opened; valued at his claiming price.",
          acquisitionCostCents: dollars(36_000),
          acquisitionNote: "Claimed at Aqueduct",
          unitsTotal: 1_500,
          unitsRetained: 150,
          reserveMonths: 9,
          setupCostsCents: dollars(1_800),
          minUnitsToClose: 400,
          maxUnitsPerMember: null,
          closesOn: null,
          saleCarryBps: 0,
          perks: "Race-day access at Aqueduct, and a place in the winner's circle photo if he gets there.",
          riskNotes:
            "He runs in claiming races and can be claimed at any start. When he runs for a lower price, that price is what he is valued at, and the value of every share falls with it.",
        },
        racingAssumptions: {
          startsPerYear: 9,
          averagePurseCents: dollars(36_000),
          fieldSize: 8,
          finishRatesBps: [1_500, 1_500, 1_400, 1_200, 1_100],
        },
      },
      buyers: [
        { email: MARCUS, units: 520 },
        { email: ANA, units: 480 },
        { email: PRIYA, units: 200 },
        { email: SAM, units: 60 },
      ],
      openingBills: [
        {
          category: "professional_fees",
          day: 3,
          amount: 1_300,
          memo: "Co-ownership agreement and entity filing",
          payee: "Empire Equine Law (sample)",
        },
        {
          category: "veterinary",
          day: 4,
          amount: 500,
          memo: "Pre-offering veterinary examination and X-rays",
          payee: "Dr. S. Lindgren, DVM (sample)",
        },
      ],
      monthlyBills: [
        { category: "insurance", day: 1, amount: 180, memo: "Mortality insurance, monthly instalment", payee: "Paddock Mutual (sample)" },
        { category: "platform_fee", day: 1, amount: 75, memo: "SodaPop servicing fee", payee: "SodaPop" },
        { category: "farrier", day: 10, amount: 160, memo: "Shoeing", payee: "J. Okoro, farrier (sample)" },
        { category: "professional_fees", day: 15, amount: 100, memo: "Bookkeeping", payee: "Stride Accounting (sample)" },
        { category: "veterinary", day: 18, amount: 330, memo: "Routine care", payee: "Dr. S. Lindgren, DVM (sample)" },
        { category: "transport", day: 22, amount: 140, memo: "Van to the races", payee: "Ozone Park Horse Vans (sample)" },
        { category: "supplies", day: 26, amount: 110, memo: "Supplements and tack", payee: "Carmen Vidal Racing (sample)" },
        { category: "training", day: 28, amount: 2_250, memo: "Training, day rate $75", payee: "Carmen Vidal Racing (sample)" },
      ],
      welcome:
        "The offering has closed and the operating account is funded. Thank you all. He runs for a price tag every time, so I will say plainly after each race what he is valued at. Every bill will be posted here.",
      since: [
        {
          what: "race",
          daysAgo: 77,
          result: {
            track: "Aqueduct",
            raceClass: "claiming",
            claimingPriceCents: dollars(36_000),
            distance: "7 furlongs",
            purseCents: dollars(40_000),
            fieldSize: 8,
            finishPosition: 3,
            jockeyName: "M. Fontaine (sample)",
          },
        },
        {
          what: "news",
          daysAgo: 76,
          kind: "race_result",
          title: "Third at Aqueduct",
          body: "A solid first run for the partnership. He sat mid-pack and kept on for third. Nobody claimed him. I am proposing a small payout from his part of the purse.",
        },
        { what: "payout", daysAgo: 69, total: 1_800, memo: "Part of his third-place purse at Aqueduct" },
        {
          what: "race",
          daysAgo: 55,
          result: {
            track: "Aqueduct",
            raceClass: "claiming",
            claimingPriceCents: dollars(36_000),
            distance: "7 furlongs",
            purseCents: dollars(40_000),
            fieldSize: 9,
            finishPosition: 6,
            jockeyName: "M. Fontaine (sample)",
            notes: "Never picked up the bridle.",
          },
        },
        {
          what: "news",
          daysAgo: 54,
          kind: "race_result",
          title: "Sixth at Aqueduct",
          body: "He was flat and never looked like placing. The vet found nothing wrong. Carmen will try him for a slightly lower price next time, where the fields are easier.",
        },
        {
          what: "race",
          daysAgo: 30,
          result: {
            track: "Aqueduct",
            raceClass: "claiming",
            claimingPriceCents: dollars(32_000),
            distance: "1 mile",
            purseCents: dollars(36_000),
            fieldSize: 8,
            finishPosition: 5,
            jockeyName: "M. Fontaine (sample)",
          },
        },
        {
          what: "news",
          daysAgo: 29,
          kind: "race_result",
          title: "Fifth at Aqueduct, for a lower price",
          body: "He ran for $32,000 this time, so that is what he is valued at now, and the value of a share has come down with it. He tried, but the mile was too far for him.",
        },
        {
          what: "race",
          daysAgo: 8,
          result: {
            track: "Aqueduct",
            raceClass: "claiming",
            claimingPriceCents: dollars(28_000),
            distance: "6 furlongs",
            purseCents: dollars(32_000),
            fieldSize: 9,
            finishPosition: 7,
            jockeyName: "M. Fontaine (sample)",
            notes: "Bumped at the start and raced wide.",
          },
        },
        {
          what: "news",
          daysAgo: 7,
          kind: "race_result",
          title: "Seventh at Aqueduct",
          body: "A rough start and a wide trip, for a $28,000 price this time. That is his value on the books now. Carmen wants to give him a few easy weeks before he runs again.",
        },
      ],
    },
    {
      key: "sarsaparilla",
      name: "Sarsaparilla",
      stableSlug: "cherry-fizz-racing",
      manager: DEMO_ACCOUNTS.stable,
      licensingThresholdBps: 500,
      listing: {
        jurisdiction: "us-ky",
        tier: "major",
        insuredValueCents: dollars(60_000),
        managementFeeBps: 500,
        horse: {
          name: "Sarsaparilla",
          breed: "thoroughbred",
          sex: "gelding",
          color: "Gray",
          foaledYear: year() - 6,
          sire: "Old Fashioned Cure",
          dam: "Sassafras Lane",
          damSire: "Tonic Water",
          registrationNumber: null,
          trainerName: "Wes Tucker",
          trainerBase: "Ellis Park, Henderson, Kentucky",
          status: "racing",
          story:
            "Sarsaparilla is a gray gelding who has been with the stable for three seasons. He runs a mile or further, mostly on the turf, seldom wins and seldom runs badly, and has brought home a cheque from most of his starts. The stable is sharing him for the first time, with members who would rather own a steady horse than an exciting one. This is sample data for demonstration.",
          photoUrl: null,
          priorStarts: 24,
          priorWins: 4,
          priorSeconds: 6,
          priorThirds: 5,
          priorEarningsCents: dollars(214_300),
        },
        terms: {
          structure: "prepaid",
          valuationCents: dollars(60_000),
          valuationBasis:
            "Two bloodstock agents who have not worked for the stable put him between $55,000 and $66,000 this summer, on three seasons of steady form in allowance races.",
          acquisitionCostCents: dollars(45_000),
          acquisitionNote: "Bought at a sale of horses in training three years ago",
          unitsTotal: 1_000,
          unitsRetained: 100,
          reserveMonths: 12,
          setupCostsCents: dollars(3_000),
          minUnitsToClose: 250,
          maxUnitsPerMember: null,
          closesOn: null,
          saleCarryBps: 1_000,
          perks: "Morning workouts by arrangement, paddock access on race days, a call with the trainer after each start.",
          riskNotes: "He is six years old. A horse of his age can lose his form quickly, and his value would fall with it.",
        },
        racingAssumptions: {
          startsPerYear: 7,
          averagePurseCents: dollars(62_000),
          fieldSize: 9,
          finishRatesBps: [1_200, 2_000, 1_900, 1_400, 1_100],
        },
      },
      buyers: [
        { email: ANA, units: 300 },
        { email: MARCUS, units: 330 },
        { email: PRIYA, units: 140 },
        { email: SAM, units: 20 },
      ],
      openingBills: [
        {
          category: "professional_fees",
          day: 3,
          amount: 2_000,
          memo: "Co-ownership agreement and entity filing",
          payee: "Bluegrass Equine Law (sample)",
        },
        {
          category: "veterinary",
          day: 4,
          amount: 700,
          memo: "Pre-offering veterinary examination and X-rays",
          payee: "Dr. P. Amara, DVM (sample)",
        },
      ],
      monthlyBills: [
        { category: "insurance", day: 1, amount: 300, memo: "Mortality insurance, monthly instalment", payee: "Paddock Mutual (sample)" },
        { category: "platform_fee", day: 1, amount: 75, memo: "SodaPop servicing fee", payee: "SodaPop" },
        { category: "farrier", day: 12, amount: 170, memo: "Shoeing", payee: "T. Brandt, farrier (sample)" },
        { category: "professional_fees", day: 15, amount: 100, memo: "Bookkeeping", payee: "Stride Accounting (sample)" },
        { category: "veterinary", day: 20, amount: 460, memo: "Routine care, joint maintenance", payee: "Dr. P. Amara, DVM (sample)" },
        { category: "transport", day: 24, amount: 220, memo: "Van to the races", payee: "Bluegrass Horse Transport (sample)" },
        { category: "supplies", day: 26, amount: 160, memo: "Supplements and tack", payee: "Wes Tucker Racing (sample)" },
        { category: "training", day: 28, amount: 3_600, memo: "Training, day rate $120", payee: "Wes Tucker Racing (sample)" },
      ],
      welcome:
        "The offering has closed and the operating account is funded. Thank you all. He is the same horse he has been for three seasons: expect a run every three weeks or so, a cheque most times, and a plain account of each one here.",
      since: [
        {
          what: "race",
          daysAgo: 78,
          result: {
            track: "Churchill Downs",
            surface: "turf",
            distance: "1 1/16 miles",
            purseCents: dollars(62_000),
            fieldSize: 9,
            finishPosition: 3,
            jockeyName: "D. Kessler (sample)",
          },
        },
        {
          what: "news",
          daysAgo: 77,
          kind: "race_result",
          title: "Third at Churchill Downs",
          body: "A typical run from him: settled in fifth, came with his run on the turn and held third. The purse and every deduction are on the ledger.",
        },
        {
          what: "race",
          daysAgo: 58,
          result: {
            track: "Churchill Downs",
            surface: "turf",
            distance: "1 mile",
            purseCents: dollars(64_000),
            fieldSize: 8,
            finishPosition: 2,
            jockeyName: "D. Kessler (sample)",
            notes: "Closed from sixth and missed by a neck.",
          },
        },
        {
          what: "news",
          daysAgo: 57,
          kind: "race_result",
          title: "Second at Churchill Downs",
          body: "Beaten a neck. He closed from sixth and was still gaining at the line. With two cheques in the account, I am proposing a payout once the reserve is back to twelve months.",
        },
        { what: "payout", daysAgo: 50, total: 4_000, memo: "Part of his two place cheques, after topping the reserve back up" },
        {
          what: "race",
          daysAgo: 38,
          result: {
            track: "Churchill Downs",
            raceClass: "allowance_optional_claiming",
            surface: "turf",
            distance: "1 1/16 miles",
            purseCents: dollars(60_000),
            fieldSize: 10,
            finishPosition: 4,
            jockeyName: "D. Kessler (sample)",
          },
        },
        {
          what: "news",
          daysAgo: 37,
          kind: "race_result",
          title: "Fourth at Churchill Downs",
          body: "Soft ground did not suit him and he still picked up a cheque. The turf season is over here, so his next run is on the synthetic track at Turfway Park.",
        },
        {
          what: "race",
          daysAgo: 18,
          result: {
            track: "Turfway Park",
            surface: "synthetic",
            distance: "1 mile",
            purseCents: dollars(58_000),
            fieldSize: 8,
            finishPosition: 3,
            jockeyName: "D. Kessler (sample)",
          },
        },
        {
          what: "news",
          daysAgo: 17,
          kind: "race_result",
          title: "Third at Turfway Park",
          body: "His first run on the synthetic track, and he handled it. Third again, and another cheque towards his bills. He will have a short break now and run again next month.",
        },
      ],
    },
    {
      key: "lemon-lime",
      name: "Lemon Lime",
      stableSlug: "root-beer-stables",
      manager: DEMO_ACCOUNTS.secondStable,
      licensingThresholdBps: 300,
      listing: {
        jurisdiction: "us-ny",
        tier: "major",
        insuredValueCents: dollars(80_000),
        managementFeeBps: 500,
        horse: {
          name: "Lemon Lime",
          breed: "thoroughbred",
          sex: "colt",
          color: "Bay",
          foaledYear: year() - 3,
          sire: "Citrus Grove",
          dam: "Twist Of Lime",
          damSire: "Seltzer King",
          registrationNumber: null,
          trainerName: "Joon Park",
          trainerBase: "Belmont Park, Elmont, New York",
          status: "racing",
          story:
            "Lemon Lime is a three-year-old bay colt, a New York-bred the stable bought as a yearling. He won his first start by five lengths and has run in stakes races for New York-breds since, some days brilliantly and some days not at all. He is the stable's best horse and its least predictable. This is sample data for demonstration.",
          photoUrl: null,
          priorStarts: 7,
          priorWins: 3,
          priorSeconds: 1,
          priorThirds: 0,
          priorEarningsCents: dollars(268_400),
        },
        terms: {
          structure: "prepaid",
          valuationCents: dollars(80_000),
          valuationBasis:
            "Bought as a yearling for $55,000. He has won three of his seven starts, two of them stakes races for New York-breds; two bloodstock agents who have not worked for the stable put him between $75,000 and $95,000.",
          acquisitionCostCents: dollars(55_000),
          acquisitionNote: "Bought at a yearling sale",
          unitsTotal: 800,
          unitsRetained: 80,
          reserveMonths: 12,
          setupCostsCents: dollars(4_000),
          minUnitsToClose: 200,
          maxUnitsPerMember: null,
          closesOn: null,
          saleCarryBps: 1_500,
          perks: "Paddock and winner's circle access on race days, a morning at the barn each season, a call with the trainer before each stakes race.",
          riskNotes:
            "He runs in stakes races, where the purses are large and most runners earn little or nothing. His results, and the value of a share, move further than most horses' do.",
        },
        racingAssumptions: {
          startsPerYear: 6,
          averagePurseCents: dollars(110_000),
          fieldSize: 8,
          finishRatesBps: [2_200, 1_400, 1_100, 1_000, 900],
        },
      },
      buyers: [
        { email: MARCUS, units: 230 },
        { email: ANA, units: 250 },
        { email: PRIYA, units: 110 },
        { email: SAM, units: 12 },
      ],
      openingBills: [
        {
          category: "professional_fees",
          day: 3,
          amount: 2_200,
          memo: "Co-ownership agreement and entity filing",
          payee: "Empire Equine Law (sample)",
        },
        {
          category: "veterinary",
          day: 4,
          amount: 800,
          memo: "Pre-offering veterinary examination and X-rays",
          payee: "Dr. S. Lindgren, DVM (sample)",
        },
      ],
      monthlyBills: [
        { category: "insurance", day: 1, amount: 400, memo: "Mortality insurance, monthly instalment", payee: "Paddock Mutual (sample)" },
        { category: "platform_fee", day: 1, amount: 75, memo: "SodaPop servicing fee", payee: "SodaPop" },
        { category: "farrier", day: 9, amount: 190, memo: "Shoeing", payee: "J. Okoro, farrier (sample)" },
        { category: "professional_fees", day: 15, amount: 100, memo: "Bookkeeping", payee: "Stride Accounting (sample)" },
        { category: "veterinary", day: 21, amount: 520, memo: "Routine care, joint maintenance", payee: "Dr. S. Lindgren, DVM (sample)" },
        { category: "transport", day: 23, amount: 260, memo: "Van to the races", payee: "Ozone Park Horse Vans (sample)" },
        { category: "supplies", day: 27, amount: 180, memo: "Supplements and tack", payee: "Joon Park Racing (sample)" },
        { category: "training", day: 28, amount: 3_450, memo: "Training, day rate $115", payee: "Joon Park Racing (sample)" },
      ],
      welcome:
        "The offering has closed and the operating account is funded. Thank you all. He is pointed at the stakes races for New York-breds this autumn. Some of those will go well and some will not, and I will tell you which, here, the same day.",
      since: [
        {
          what: "race",
          daysAgo: 75,
          result: {
            track: "Aqueduct",
            raceName: "Empire Sprint (sample)",
            raceClass: "stakes",
            distance: "6 1/2 furlongs",
            purseCents: dollars(125_000),
            fieldSize: 7,
            finishPosition: 3,
            jockeyName: "R. Quill (sample)",
          },
        },
        {
          what: "news",
          daysAgo: 74,
          kind: "race_result",
          title: "Third in the stakes at Aqueduct",
          body: "He was keen early and paid for it late, but third in a stakes race is a good cheque. I am proposing a payout from part of it.",
        },
        { what: "payout", daysAgo: 66, total: 4_000, memo: "Part of his third-place purse in the stakes at Aqueduct" },
        {
          what: "race",
          daysAgo: 48,
          result: {
            track: "Aqueduct",
            raceName: "Hudson Mile (sample)",
            raceClass: "stakes",
            distance: "1 mile",
            purseCents: dollars(150_000),
            fieldSize: 8,
            finishPosition: 7,
            jockeyName: "R. Quill (sample)",
            notes: "Fought the rider down the backstretch and had nothing left.",
          },
        },
        {
          what: "news",
          daysAgo: 47,
          kind: "race_result",
          title: "Seventh in the stakes at Aqueduct",
          body: "One of his bad days. He would not settle, and the mile found him out. Joon is bringing him back to a sprint, in easier company, to get his head right.",
        },
        {
          what: "race",
          daysAgo: 22,
          result: {
            track: "Aqueduct",
            distance: "6 furlongs",
            purseCents: dollars(90_000),
            fieldSize: 7,
            finishPosition: 2,
            jockeyName: "R. Quill (sample)",
            notes: "Relaxed off the pace and finished fast.",
          },
        },
        {
          what: "news",
          daysAgo: 21,
          kind: "race_result",
          title: "Second at Aqueduct",
          body: "Much more like him. He settled this time and came home fastest of all, beaten half a length. He goes back to a stakes race next.",
        },
        {
          what: "race",
          daysAgo: 5,
          result: {
            track: "Aqueduct",
            raceName: "Empire Dash (sample)",
            raceClass: "stakes",
            distance: "6 furlongs",
            purseCents: dollars(125_000),
            fieldSize: 9,
            finishPosition: 2,
            jockeyName: "R. Quill (sample)",
            notes: "Led inside the final furlong and was beaten a head.",
          },
        },
        {
          what: "news",
          daysAgo: 4,
          kind: "race_result",
          title: "Second in the stakes at Aqueduct, beaten a head",
          body: "He hit the front inside the final furlong and was caught on the line. A big cheque all the same, and it is in the operating account.",
        },
      ],
    },
  ];
}

/** Thrown when a step cannot be done, with a plain reason for the log. */
class CannotAdd extends Error {}

const reasonOf = (error: unknown) => (error instanceof Error ? error.message : String(error));

/**
 * Add one horse, whole, unless the record says it is in already. True when
 * this call added it.
 */
async function addHorse(ctx: AppContext, horse: SampleHorse): Promise<boolean> {
  return ctx.db.tx(async (tx) => {
    // The record's row is locked until this horse is in or undone, so two servers starting at once add it once.
    await tx.query(`INSERT INTO platform_state (key, value) VALUES ($1, '{}'::jsonb) ON CONFLICT (key) DO NOTHING`, [MORE_HORSES_KEY]);
    const record = await one<{ value: MoreHorses }>(tx, `SELECT value FROM platform_state WHERE key = $1 FOR UPDATE`, [MORE_HORSES_KEY]);
    if (record?.value?.[horse.key]) return false;

    const step: AppContext = { ...ctx, db: joined(ctx.db.kind, tx) };
    const account = async (email: string, role: "member" | "admin" = "member"): Promise<AuthUser> => {
      const found = await one(tx, `SELECT id FROM users WHERE email = $1 AND role = $2`, [email, role]);
      const user = found ? await findUserById(tx, found.id) : null;
      if (!user) throw new CannotAdd(`the sample account ${email} is not there`);
      return user;
    };
    const staff = await one(tx, `SELECT id FROM users WHERE role = 'admin' ORDER BY created_at LIMIT 1`);
    const admin = staff ? await findUserById(tx, staff.id) : null;
    if (!admin) throw new CannotAdd("there is no administrator to review the listing");
    const manager = await account(horse.manager);
    const stable = await one(tx, `SELECT id FROM stables WHERE slug = $1 AND owner_user_id = $2`, [horse.stableSlug, manager.id]);
    if (!stable) throw new CannotAdd(`the sample stable ${horse.stableSlug} is not there`);

    const { goLive, buy, monthlyBills, backdate, update } = sampleSteps(step, admin);
    const offering = await createListing(step, manager, listingInput({ ...horse.listing, stableId: stable.id }));
    await addDocument(step, manager, offering.id, sampleDocument("Jockey Club registration (sample)", "registration"));
    await addDocument(step, manager, offering.id, sampleDocument("Pre-offering veterinary examination (sample)", "vet_exam"));
    await addDocument(step, manager, offering.id, sampleDocument("Co-ownership agreement (sample)", "operating_agreement"));
    // Sold under the rules that let anyone who passes the buyer's checks buy, and trade at once afterwards.
    await goLive(manager, offering.id, { securitiesPath: "reg_a", licensingThresholdBps: horse.licensingThresholdBps });
    for (const buyer of horse.buyers) {
      if (buyer.email !== DEMO_ACCOUNTS.member) {
        await buy(await account(buyer.email), manager, offering.id, buyer.units);
        continue;
      }
      // Visitors sign in as this member and may have changed the account; the horse is added without its shares then.
      try {
        const member = await account(buyer.email);
        await step.db.tx(() => buy(member, manager, offering.id, buyer.units));
      } catch (error) {
        console.log(`[seed] ${buyer.email} could not buy shares of the sample horse ${horse.name}, which is added without them: ${reasonOf(error)}`);
      }
    }
    await backdate(offering.id, WENT_LIVE_MONTHS_BACK);
    await closeOffering(step, manager, offering.id, { asOf: new Date(`${dateAt(CLOSED_MONTHS_BACK, 1)}T14:00:00Z`) });

    await monthlyBills(manager, offering.id, CLOSED_MONTHS_BACK, horse.openingBills);
    for (const monthsBack of BILL_MONTHS) await monthlyBills(manager, offering.id, monthsBack, horse.monthlyBills);
    await update(manager, offering.id, dateAt(CLOSED_MONTHS_BACK, 2), "general", `Welcome to the ${horse.name} partnership`, horse.welcome);
    // Made in the order things happened, as the first sample data is.
    for (const happening of horse.since) {
      const on = daysFromNow(-happening.daysAgo);
      if (happening.what === "race") {
        await recordRace(step, manager, offering.id, race({ ...happening.result, raceDate: on }));
      } else if (happening.what === "payout") {
        const payout = await declareDistribution(step, manager, offering.id, {
          declaredOn: on,
          totalCents: dollars(happening.total),
          memo: happening.memo,
          kind: "earnings",
        });
        await markDistributionPaid(step, manager, payout.id, null, { paymentMethod: "ach", paymentReference: "Sample payout" });
      } else {
        await update(manager, offering.id, on, happening.kind, happening.title, happening.body);
      }
    }

    await tx.query(`UPDATE platform_state SET value = value || jsonb_build_object($2::text, $3::text) WHERE key = $1`, [
      MORE_HORSES_KEY,
      horse.key,
      offering.id,
    ]);
    // In the same step, so the horse is never there without it: its market waits for its sample history, and a
    // member's order in it is refused until the history is in (demoMarketUnderWay). A mark already there stays.
    const mark = markOfLaterHorse(horse.key);
    if (mark) {
      await tx.query(`INSERT INTO platform_state (key, value) VALUES ($1, $2::jsonb) ON CONFLICT (key) DO NOTHING`, [
        mark,
        JSON.stringify(HISTORY_TO_COME),
      ]);
    }
    return true;
  });
}

/**
 * Add the sample horses that are not in yet, on a site showing sample data.
 * The number added by this call: none on a site without sample data, and none
 * once all four are in. A horse that cannot be added is left out whole, with
 * one line in the log, and tried again at the next start. The first load of
 * sample data, which ends with this, says itself that the sample data is in:
 * with `announce` false, the horses added get no line of their own.
 */
export async function addSampleHorses(ctx: AppContext, options: { announce?: boolean } = {}): Promise<number> {
  let added = 0;
  try {
    if ((await getState<boolean>(ctx.db, "demo_data")) !== true) return 0;
    const record = await getState<MoreHorses>(ctx.db, MORE_HORSES_KEY);
    for (const horse of sampleHorses()) {
      if (record?.[horse.key]) continue;
      try {
        if (await addHorse(ctx, horse)) added += 1;
      } catch (error) {
        console.error(
          `[seed] could not add the sample horse ${horse.name}; the site is as it was, and the next start tries again: ${reasonOf(error)}`,
        );
      }
    }
  } catch (error) {
    console.error(`[seed] could not look for sample horses to add; the next start tries again: ${reasonOf(error)}`);
  }
  if (added > 0 && options.announce !== false) {
    console.log(`[seed] added ${added} sample horse${added === 1 ? "" : "s"} whose shares trade`);
  }
  return added;
}
