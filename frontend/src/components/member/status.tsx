/**
 * How a member's standing with SodaPop is shown: the identity check, the
 * accredited status, and a stable's verification.
 */

import { BadgeCheck } from "lucide-react";
import {
  ACCREDITATION_STATUSES,
  KYC_STATUSES,
  LICENCE_STATUSES,
  type AccreditationStatus,
  type KycStatus,
  type LicenceStatus,
  type OwnerLicenceDto,
  type StableDto,
} from "@sodapop/shared";
import { Badge, type Tone } from "../ui.tsx";

const KYC_TONES: Record<KycStatus, Tone> = {
  not_started: "neutral",
  pending: "gold",
  verified: "turf",
  rejected: "cherry",
};

export function KycBadge({ status, className }: { status: KycStatus; className?: string }) {
  return (
    <Badge tone={KYC_TONES[status]} className={className}>
      {status === "verified" && <BadgeCheck className="size-3.5" aria-hidden />}
      {KYC_STATUSES[status]}
    </Badge>
  );
}

const ACCREDITATION_TONES: Record<AccreditationStatus, Tone> = {
  not_provided: "neutral",
  self_certified: "gold",
  verified: "turf",
};

export function AccreditationBadge({ status, className }: { status: AccreditationStatus; className?: string }) {
  return (
    <Badge tone={ACCREDITATION_TONES[status]} className={className}>
      {status === "verified" && <BadgeCheck className="size-3.5" aria-hidden />}
      {ACCREDITATION_STATUSES[status]}
    </Badge>
  );
}

export type StableVerification = StableDto["verificationStatus"];

export const STABLE_VERIFICATION: Record<StableVerification, string> = {
  unverified: "Not verified",
  pending: "Being checked",
  verified: "Verified",
};

const STABLE_TONES: Record<StableVerification, Tone> = {
  unverified: "neutral",
  pending: "gold",
  verified: "turf",
};

export function StableVerificationBadge({ status, className }: { status: StableVerification; className?: string }) {
  return (
    <Badge tone={STABLE_TONES[status]} className={className}>
      {status === "verified" && <BadgeCheck className="size-3.5" aria-hidden />}
      {STABLE_VERIFICATION[status]}
    </Badge>
  );
}

const LICENCE_TONES: Record<LicenceStatus, Tone> = {
  in_progress: "neutral",
  submitted: "gold",
  verified: "turf",
  rejected: "cherry",
};

/** Where a member's licence stands, with an expired check shown as expired rather than as checked. */
export function LicenceBadge({
  licence,
  className,
}: {
  licence: Pick<OwnerLicenceDto, "status" | "current">;
  className?: string;
}) {
  if (licence.status === "verified" && !licence.current) {
    return (
      <Badge tone="cherry" className={className}>
        Expired
      </Badge>
    );
  }
  return (
    <Badge tone={LICENCE_TONES[licence.status]} className={className}>
      {licence.status === "verified" && <BadgeCheck className="size-3.5" aria-hidden />}
      {LICENCE_STATUSES[licence.status]}
    </Badge>
  );
}

/** One sentence on what an identity-check status means for the member. */
export function kycMeaning(status: KycStatus): string {
  switch (status) {
    case "verified":
      return "SodaPop has confirmed who you are. A stable can record your payment for shares.";
    case "pending":
      return "SodaPop is checking your documents. A stable cannot record a payment from you until this reads Verified.";
    case "rejected":
      return "SodaPop could not confirm who you are from what it received. A stable cannot record a payment from you until that is sorted out.";
    case "not_started":
      return "SodaPop has not checked who you are yet. You can reserve shares now, but a stable cannot record your payment until this reads Verified.";
  }
}
