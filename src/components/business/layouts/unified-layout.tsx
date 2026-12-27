import type { ReactNode } from "react";
import Image from "next/image";
import { MapPin } from "lucide-react";
import { tourismProfile, visibleTourismDetails } from "@/lib/forms/tourism-profile";
import { getBusinessVenuePhotoUrls } from "@/lib/business/venue-photos";
import { CustomerAccessSummary } from "@/components/business/customer-access-summary";
import { DirectionsLink, PostTopLinks } from "@/components/listings/post-links";
import { isVisitOnlyDetails } from "@/lib/presentation/business-details-display";
import { ContentContactActions } from "@/components/listings/content-contact-actions";
import { businessContactConfig } from "@/components/listings/contact-action-configs";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent } from "@/components/ui/card";
import { normalizeMediaUrl } from "@/lib/utils/media-url";
import { CATEGORY_CTA_CONFIG } from "@/lib/business/category-layout-map";
import {
  BUSINESS_CATEGORY_LABELS,
  BUSINESS_TYPE_LABELS,
  type BusinessCategory,
  type BusinessType,
  type TrustLevel,
} from "@/types/enums";
import {
  TourismDetailsCard,
  type BusinessDetailRecord,
  type BusinessOwnerRecord,
  type BusinessPromotionRecord,
} from "@/components/business/business-detail-content";
import { StickyContactBar } from "@/components/business/shared/sticky-contact-bar";
import { followLink, readMainAction, shownMainAction } from "@/lib/business/main-action";
import { ManagedByCard } from "@/components/business/shared/business-sidebar-cards";
import { BusinessDetailsAccordion } from "@/components/business/shared/business-details-accordion";
import { BusinessMediaColumn } from "@/components/business/layouts/business-media-column";
import { BusinessViewCount } from "@/components/business/layouts/business-view-count";
import { BusinessPromotionsSection } from "@/components/business/layouts/business-promotions-section";
import type { TourismCategoryDetails } from "@/types/tourism-details";
import { getCategoryDetailFields } from "@/lib/forms/business-category-details";
import type { BusinessProfileFamily } from "@/lib/presentation/profile-variants";
import { contactPhone } from "@/lib/utils/contact-links";
import { humanizeKey } from "@/lib/presentation/listing-facts";
import {
  acceptsInboxEnquiries,
  getBusinessProfileFacts,
  getBusinessVerificationFacts,
  getBusinessQuickFacts,
  getSubcategoryLabel,
  getTourismSpotlightFacts,
} from "@/lib/presentation/business-facts";
import { placeLine } from "@/lib/utils/place-line";
import { BusinessStickers } from "@/components/trust/business-stickers";
import { ID_REVIEWED_TRUST_LEVEL } from "@/lib/business-verification/public";

interface UnifiedLayoutProps {
  family: BusinessProfileFamily;
  business: BusinessDetailRecord;
  trustLevel: TrustLevel | null;
  ownerProfile: BusinessOwnerRecord | null;
  promotions: BusinessPromotionRecord[];
  showPromotions: boolean;
  showPublicActions: boolean;
  layoutMode?: "public" | "review";
  galleryPhotos: string[];
  deliveryAvailable: boolean;
  /** Hides the "Live offers" fact: the page shows the business's stock below. */
  hideLiveOffers?: boolean;
}

function SectionCard({
  title,
  body,
  lead,
}: {
  title: string;
  body: ReactNode;
  /** Optional content above the section heading (e.g. the page title). */
  lead?: ReactNode;
}) {
  return (
    <Card className="surface-card elev-sm">
      <CardContent className="space-y-3 p-5">
        {lead}
        <h2 className="font-display text-lg font-semibold tracking-tight">{title}</h2>
        {body}
      </CardContent>
    </Card>
  );
}

export function UnifiedLayout({
  family,
  business,
  trustLevel,
  ownerProfile,
  promotions,
  showPromotions,
  showPublicActions,
  layoutMode = "public",
  galleryPhotos,
  deliveryAvailable,
  hideLiveOffers = false,
}: UnifiedLayoutProps) {
  const trackPublicView = layoutMode === "public" && business.status === "live";
  const isReviewLayout = layoutMode === "review";
  // Create/edit previews already have a page h1.
  const TitleTag = isReviewLayout ? "h2" : "h1";

  const businessType = business.business_type as BusinessType;
  const businessCategory = business.category as BusinessCategory;
  const typeLabel =
    BUSINESS_TYPE_LABELS[businessType] ??
    (business.business_type ? humanizeKey(business.business_type) : null);
  const categoryLabel = BUSINESS_CATEGORY_LABELS[businessCategory] ?? null;
  const subcategoryLabel = getSubcategoryLabel(business.category, business.subcategory);
  const ctaConfig = CATEGORY_CTA_CONFIG[businessCategory];
  const quickFacts = getBusinessQuickFacts(family, business, deliveryAvailable, promotions);
  // Tourism already shows languages in the spotlight section — skip duplicate.
  const profileFacts = getBusinessProfileFacts(business, {
    includeLanguages: family !== "tourism",
  });
  const verificationFacts = getBusinessVerificationFacts(business);
  const tourismCopy = tourismProfile(business.subcategory);
  const tourismDetails = visibleTourismDetails(
    business.subcategory,
    (business.category_details ?? {}) as Record<string, unknown>
  );
  const venuePhotos = getBusinessVenuePhotoUrls(
    business.business_details,
    business.category_details
  );
  const bookingUrl =
    typeof tourismDetails.booking_url === "string" && tourismDetails.booking_url.trim()
      ? tourismDetails.booking_url
      : null;
  const mainAction = readMainAction(tourismDetails);
  const appLinks = [
    { href: mainAction.appStoreUrl, label: "App Store" },
    { href: mainAction.playStoreUrl, label: "Google Play" },
  ].filter((item): item is { href: string; label: string } => Boolean(item.href));
  const servicesHeading =
    family === "tourism"
      ? tourismCopy.details
      : family === "professional"
        ? "Services & Expertise"
        : ctaConfig?.servicesHeading;
  const showStickyContactBar = layoutMode === "public" && showPublicActions;
  const acceptsEnquiries = acceptsInboxEnquiries(business.category_details);
  const contactConfig = businessContactConfig(
    business.id,
    business.business_name,
    `${family === "tourism" ? "/tourism-events" : "/mzansi-business"}/${business.id}`
  );
  // An order link: the one asked for with the main button, else an online
  // shop's order address from the business details.
  const savedOrderUrl = (business.business_details as Record<string, unknown> | null)?.order_url;
  const orderUrl =
    mainAction.orderUrl ??
    (typeof savedOrderUrl === "string" && savedOrderUrl.trim() ? savedOrderUrl : null);
  // The poster's main button, else the category's usual one (food orders,
  // beauty and health book, shops send people to their website, trades get a
  // WhatsApp, stays book), when the post has what it needs.
  const resolvedMainAction = shownMainAction(
    family === "tourism" ? "tourism" : "business",
    business.category,
    mainAction.action,
    {
      contactMethods: [
        ...(contactPhone(business.phone) || business.contact_available?.phone ? ["call"] : []),
        ...(contactPhone(business.whatsapp) || business.contact_available?.whatsapp
          ? ["whatsapp"]
          : []),
        ...(acceptsEnquiries ? ["form"] : []),
      ],
      website: business.website,
      followUrl: followLink(tourismDetails, business.social_links),
      bookingUrl,
      orderUrl,
      appStoreUrl: mainAction.appStoreUrl,
      playStoreUrl: mainAction.playStoreUrl,
    }
  );
  const hasOtherContact = Boolean(
    business.email ||
    business.website ||
    Object.values(business.social_links ?? {}).some((url) => Boolean(url))
  );
  const shellClassName = isReviewLayout
    ? "grid grid-cols-1 gap-6 2xl:grid-cols-[minmax(0,20rem)_minmax(0,1fr)] 2xl:items-start"
    : showStickyContactBar &&
        (bookingUrl ||
          appLinks.length > 0 ||
          resolvedMainAction ||
          contactPhone(business.phone) ||
          contactPhone(business.whatsapp) ||
          business.contact_available?.phone ||
          business.contact_available?.whatsapp ||
          acceptsEnquiries)
      ? "grid grid-cols-1 gap-6 pb-24 lg:grid-cols-[minmax(0,20rem)_minmax(0,1fr)_minmax(18rem,20rem)] lg:items-start lg:pb-0"
      : "grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,20rem)_minmax(0,1fr)_minmax(18rem,20rem)] lg:items-start";

  // Full-size patches under the business name; each explains itself on tap.
  const patches = (
    <BusinessStickers
      size="md"
      state={{
        idReviewed: trustLevel != null && trustLevel >= ID_REVIEWED_TRUST_LEVEL,
        cipcCheckedAt: business.cipc_verified_at,
        seenAt: business.seen_verified_at,
        seenMethod: business.seen_method,
        seenCity: business.seen_city,
      }}
    />
  );

  const introBody = (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        {typeLabel && family !== "tourism" ? (
          <Badge variant="outline" className="text-[13px]">
            {typeLabel}
          </Badge>
        ) : null}
        {categoryLabel ? (
          <Badge variant="secondary" className="text-[13px]">
            {categoryLabel}
          </Badge>
        ) : null}
        {subcategoryLabel ? (
          <Badge variant="secondary" className="bg-primary/10 text-[13px] text-primary">
            {subcategoryLabel}
          </Badge>
        ) : null}
      </div>

      {(business.location_city || business.location_province || business.location_town) && (
        <div className="flex items-center gap-2 text-sm text-muted-foreground">
          <MapPin className="h-4 w-4 text-muted-foreground" />
          <span>
            {placeLine([
              business.location_town,
              business.location_city,
              business.location_province,
            ])}
          </span>
        </div>
      )}

      {business.location_address ? (
        <p className="text-sm text-muted-foreground">{business.location_address}</p>
      ) : null}

      <DirectionsLink url={business.map_directions} />
      <BusinessViewCount
        businessId={business.id}
        initialCount={business.view_count ?? 0}
        trackView={trackPublicView}
      />

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        {[...quickFacts, ...verificationFacts, ...profileFacts].map((fact) => (
          <div
            key={`${fact.label}-${fact.value}`}
            className="rounded-2xl border border-slate-200/70 bg-slate-50/90 px-3 py-2 dark:border-white/10 dark:bg-white/[0.03]"
          >
            <p className="text-xs font-semibold text-muted-foreground">{fact.label}</p>
            <p className="mt-1 text-sm font-medium">{fact.value}</p>
          </div>
        ))}
      </div>
      {business.description ? (
        <p className="whitespace-pre-wrap text-sm leading-relaxed text-muted-foreground">
          {business.description}
        </p>
      ) : null}
    </div>
  );

  const spotlightBody =
    family === "tourism" ? (
      <div className="space-y-3">
        <div className="grid gap-3 sm:grid-cols-2">
          {getTourismSpotlightFacts(tourismDetails).map((fact) => (
            <div
              key={fact.label}
              className={
                fact.wide
                  ? "rounded-2xl bg-muted/40 p-3 sm:col-span-2"
                  : "rounded-2xl bg-muted/40 p-3"
              }
            >
              <p className="text-xs font-semibold text-muted-foreground">{fact.label}</p>
              <p className="mt-1 text-sm font-medium">{fact.value}</p>
            </div>
          ))}
        </div>
      </div>
    ) : family === "professional" ? (
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="rounded-2xl bg-muted/40 p-3">
          <p className="text-xs font-semibold text-muted-foreground">How we work</p>
          <p className="mt-1 text-sm font-medium">{typeLabel ?? "Not listed"}</p>
        </div>
        <div className="rounded-2xl bg-muted/40 p-3">
          <p className="text-xs font-semibold text-muted-foreground">Delivery</p>
          <p className="mt-1 text-sm font-medium">
            {deliveryAvailable ? "Available for customers" : "Not listed"}
          </p>
        </div>
      </div>
    ) : (
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="rounded-2xl bg-muted/40 p-3">
          <p className="text-xs font-semibold text-muted-foreground">
            {business.cover_video && !galleryPhotos.length ? "Video" : "Photos"}
          </p>
          <p className="mt-1 text-sm font-medium">
            {galleryPhotos.length > 0
              ? `${galleryPhotos.length} ${galleryPhotos.length === 1 ? "photo" : "photos"}`
              : business.cover_video
                ? "Video cover shown"
                : business.cover_photo
                  ? "Main photo shown"
                  : "No photos added"}
          </p>
        </div>
        {hideLiveOffers ? null : (
          <div className="rounded-2xl bg-muted/40 p-3">
            <p className="text-xs font-semibold text-muted-foreground">Live offers</p>
            <p className="mt-1 text-sm font-medium">
              {promotions.length > 0
                ? `${promotions.length} Tourism & Events posts visible`
                : "No live posts yet"}
            </p>
          </div>
        )}
      </div>
    );

  const hasSpotlight = family !== "tourism" || getTourismSpotlightFacts(tourismDetails).length > 0;

  const infoColumn = (
    <div className="space-y-5">
      <SectionCard
        lead={
          <div className="space-y-3">
            <div className="flex items-center gap-3">
              {/* Phones: the logo leaves the video, so it sits beside the name here. */}
              {business.cover_video && business.logo_url ? (
                <Image
                  src={normalizeMediaUrl(business.logo_url)}
                  alt=""
                  width={48}
                  height={48}
                  className="h-12 w-12 shrink-0 rounded-xl border border-border bg-white object-contain p-1 md:hidden"
                />
              ) : null}
              <TitleTag className="min-w-0 break-words font-display text-2xl font-bold leading-tight tracking-tight sm:text-3xl">
                {business.business_name}
              </TitleTag>
            </div>
            {patches}
            {/* The important links, under the name: on a phone's first screen. */}
            <PostTopLinks
              className="mt-3"
              website={business.website}
              social={business.social_links}
              booking={
                bookingUrl
                  ? {
                      href: bookingUrl,
                      label:
                        family === "tourism"
                          ? (ctaConfig?.primaryCta ?? "Book now")
                          : "Book online",
                    }
                  : null
              }
              order={orderUrl}
              appStore={mainAction.appStoreUrl}
              playStore={mainAction.playStoreUrl}
            />
          </div>
        }
        title={family === "tourism" ? tourismCopy.about : "About"}
        body={introBody}
      />

      {hasSpotlight ? (
        <SectionCard
          title={
            family === "tourism"
              ? "At a glance"
              : family === "professional"
                ? "Working details"
                : "Products and offers"
          }
          body={spotlightBody}
        />
      ) : null}

      {family === "tourism" ? (
        <TourismDetailsCard
          title={tourismCopy.details}
          details={tourismDetails as TourismCategoryDetails}
        />
      ) : null}
      {/* Tourism details are already shown in full by TourismDetailsCard above. */}
      {family !== "tourism" &&
      getCategoryDetailFields(businessCategory).some((field) => {
        const value = business.category_details?.[field.name];
        return value != null && value !== "" && (!Array.isArray(value) || value.length > 0);
      }) ? (
        <SectionCard
          title="More details"
          body={
            <dl className="grid gap-4 sm:grid-cols-2">
              {getCategoryDetailFields(businessCategory).map((field) => {
                const value = business.category_details?.[field.name];
                if (value == null || value === "" || (Array.isArray(value) && !value.length))
                  return null;
                const format = (item: unknown) =>
                  field.options?.find((option) => option.value === item)?.label ??
                  String(item).replace(/_/g, " ");
                return (
                  <div key={field.name}>
                    <dt className="text-sm text-muted-foreground">{field.label}</dt>
                    <dd className="whitespace-pre-wrap break-words text-sm font-medium">
                      {typeof value === "boolean"
                        ? value
                          ? "Yes"
                          : "No"
                        : Array.isArray(value)
                          ? value.map(format).join(", ")
                          : format(value)}
                    </dd>
                  </div>
                );
              })}
            </dl>
          }
        />
      ) : null}

      <CustomerAccessSummary
        value={business.category_details?.customer_access}
        meetingPoint={tourismDetails.meeting_point}
      />
      {venuePhotos.length > 0 ? (
        <SectionCard
          title="Finding us"
          body={
            <ul className="grid grid-cols-2 gap-2 sm:grid-cols-3">
              {venuePhotos.map((url, index) => (
                <li
                  key={url}
                  className="aspect-[4/3] overflow-hidden rounded-xl border border-border bg-muted"
                >
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={normalizeMediaUrl(url)}
                    alt={`Entrance or landmark photo ${index + 1}`}
                    className="h-full w-full object-cover"
                    loading="lazy"
                  />
                </li>
              ))}
            </ul>
          }
        />
      ) : null}
      <BusinessDetailsAccordion
        business={business}
        businessType={businessType}
        businessDetails={
          isVisitOnlyDetails(business.business_details) ? null : business.business_details
        }
        serviceAreas={business.service_areas}
        servicesOffered={business.services_offered ?? []}
        servicesHeading={servicesHeading}
        paymentMethods={business.payment_methods_accepted}
        deliveryAvailable={deliveryAvailable}
        operatingHours={business.operating_hours}
      />
    </div>
  );

  return (
    <>
      <div className={shellClassName} data-layout-mode={layoutMode} data-profile-family={family}>
        <BusinessMediaColumn
          family={family}
          business={business}
          galleryPhotos={galleryPhotos}
          layoutMode={layoutMode}
        />

        <div className="space-y-5">{infoColumn}</div>

        <div className={isReviewLayout ? "space-y-4 2xl:col-span-2" : "space-y-4"}>
          <ManagedByCard
            ownerProfile={ownerProfile}
            position={business.owner_position_title ?? null}
            positionSource={business.owner_verified_role ?? null}
          />
          {business.email && (
            <Card className="surface-card elev-sm">
              <CardContent className="space-y-4 p-5">
                <h2 className="font-display text-lg font-semibold">Contact</h2>
                <a
                  href={`mailto:${business.email}`}
                  className="block break-all rounded-xl border px-3 py-2 text-sm"
                >
                  {business.email}
                </a>
              </CardContent>
            </Card>
          )}

          {showPublicActions ? (
            <Card id="contact" className="scroll-mt-24">
              <CardContent className="space-y-3 p-5">
                <ContentContactActions
                  phone={business.phone}
                  whatsapp={business.whatsapp}
                  revealable={
                    business.contact_available && !business.phone && !business.whatsapp
                      ? {
                          phone: business.contact_available.phone,
                          whatsapp: business.contact_available.whatsapp,
                        }
                      : null
                  }
                  showPhoneButton={true}
                  showMessageButton={acceptsEnquiries}
                  config={contactConfig}
                  hasOtherContact={hasOtherContact}
                />
              </CardContent>
            </Card>
          ) : null}
        </div>
        {showPromotions && promotions.length > 0 ? (
          <BusinessPromotionsSection promotions={promotions} logoUrl={business.logo_url} />
        ) : null}
      </div>

      {showStickyContactBar ? (
        <StickyContactBar
          business={business}
          sharePath={contactConfig.sharePath}
          booking={
            bookingUrl
              ? {
                  url: bookingUrl,
                  // The same words as the booking button in the header.
                  label:
                    family === "tourism" ? (ctaConfig?.primaryCta ?? "Book Now") : "Book online",
                }
              : null
          }
          enquiry={acceptsEnquiries ? contactConfig : null}
          mainAction={resolvedMainAction}
          order={orderUrl}
          apps={{ appStore: mainAction.appStoreUrl, playStore: mainAction.playStoreUrl }}
        />
      ) : null}
    </>
  );
}
