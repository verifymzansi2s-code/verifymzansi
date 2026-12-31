export type TrustPatchKind = "id" | "cipc" | "seen";

/**
 * Patch names, one-line meanings and what each does not cover (the limits follow
 * the Posting Terms), shared by the patch explanation, intros and help pages.
 */
export const TRUST_PATCH_COPY: Record<
  TrustPatchKind,
  { name: string; meaning: string; limit: string }
> = {
  id: {
    name: "ID reviewed",
    meaning: "We reviewed the phone, ID and selfie of the person behind the profile.",
    limit:
      "It is not a criminal or credit check, and it does not cover the business, the item or the service.",
  },
  cipc: {
    name: "CIPC registered",
    meaning: "In Business on CIPC's own records, managed by a director or company representative.",
    limit: "It is not a tax, B-BBEE, credit or quality check.",
  },
  seen: {
    name: "Viewed by VerifyMzansi",
    meaning: "We viewed the business or item shown. Other items need their own viewing.",
    limit: "It is not a quality rating, an endorsement or proof of ownership.",
  },
};
