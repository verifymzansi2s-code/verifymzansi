"use client";

import { useEffect, useState } from "react";
import { useRouter, useParams } from "next/navigation";
import { Loader2, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Header } from "@/components/layout/header";
import { Footer } from "@/components/layout/footer";
import { PageHeader } from "@/components/layout/page-header";
import { useToast } from "@/hooks/use-toast";
import { createClient } from "@/lib/supabase/client";
import { CategoryPicker } from "@/components/listings/category-picker";
import { MediaUpload } from "@/components/ui/media-upload";
import { getProvinceNames, getCitiesForProvince } from "@/lib/constants/sa-provinces";
import type { ListingCategory, UploadArea } from "@/types/enums";
import { mapListingCategory } from "@/lib/utils/enum-compat";
import { normalizeMediaUrls } from "@/lib/utils/media-url";

export default function EditListingPage() {
  const params = useParams();
  const id = params.id as string;
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [price, setPrice] = useState("");
  const [category, setCategory] = useState<ListingCategory | "">("");
  const [categoryAttributes, setCategoryAttributes] = useState<Record<string, string | boolean>>(
    {}
  );
  const [province, setProvince] = useState("");
  const [city, setCity] = useState("");
  const [town, setTown] = useState("");
  const [isLoading, setIsLoading] = useState(true);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [existingPhotos, setExistingPhotos] = useState<string[]>([]);
  const [existingVideos, setExistingVideos] = useState<string[]>([]);
  const [newPhotoFiles, setNewPhotoFiles] = useState<File[]>([]);
  const [newVideoFile, setNewVideoFile] = useState<File[]>([]);
  const router = useRouter();
  const { toast } = useToast();
  const provinces = getProvinceNames();
  const cities = province ? getCitiesForProvince(province) : [];

  useEffect(() => {
    async function load() {
      const supabase = createClient();
      const { data } = await supabase.from("listings").select("*").eq("id", id).single();

      if (!data) {
        toast({ title: "Listing not found", variant: "destructive" });
        router.push("/dashboard/listings");
        return;
      }

      setTitle(data.title || "");
      setDescription(data.description || "");
      setPrice(data.price_cents ? (data.price_cents / 100).toString() : "");
      setCategory((data.category as ListingCategory) || "");
      setCategoryAttributes((data.attributes as Record<string, string | boolean>) || {});
      setProvince(data.location_province || "");
      setCity(data.location_city || "");
      setTown(((data as Record<string, unknown>).location_suburb as string) || "");
      setExistingPhotos(
        normalizeMediaUrls(Array.isArray(data.photos) ? (data.photos as string[]) : [])
      );
      setExistingVideos(
        normalizeMediaUrls(Array.isArray(data.videos) ? (data.videos as string[]) : [])
      );
      setIsLoading(false);
    }
    load();
  }, [id, router, toast]);

  function handleCategoryChange(cat: ListingCategory) {
    setCategory(cat);
    setCategoryAttributes({});
  }

  function handleAttributeChange(name: string, value: string | boolean) {
    setCategoryAttributes((prev) => ({ ...prev, [name]: value }));
  }

  async function uploadMedia(files: File[], area: UploadArea): Promise<string[]> {
    if (files.length === 0) return [];
    const uploadData = new FormData();
    uploadData.append("area", area);
    files.forEach((f) => uploadData.append("files", f));
    const uploadRes = await fetch("/api/media/upload", { method: "POST", body: uploadData });
    if (!uploadRes.ok) throw new Error("Upload failed");
    const uploadJson = await uploadRes.json();
    return uploadJson.urls || [];
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!title || !description || !price || !category) {
      toast({ title: "Please fill in all required fields", variant: "destructive" });
      return;
    }

    setIsSubmitting(true);
    try {
      const newPhotoUrls = await uploadMedia(newPhotoFiles, "listing");
      const newVideoUrls = await uploadMedia(newVideoFile, "listing_video");

      const supabase = createClient();
      const { error } = await supabase
        .from("listings")
        .update({
          title,
          description,
          price_cents: Math.round(parseFloat(price) * 100),
          category: mapListingCategory(category),
          attributes: categoryAttributes,
          location_province: province || null,
          location_city: city || null,
          location_suburb: town || null,
          photos: [...existingPhotos, ...newPhotoUrls],
          videos: [...existingVideos, ...newVideoUrls],
        })
        .eq("id", id);

      if (error) {
        toast({
          title: "Failed to update listing",
          description: error.message,
          variant: "destructive",
        });
        return;
      }

      toast({ title: "Listing updated!" });
      router.push("/dashboard/listings");
    } catch {
      toast({ title: "Something went wrong", variant: "destructive" });
    } finally {
      setIsSubmitting(false);
    }
  }

  if (isLoading) {
    return (
      <div className="flex min-h-screen flex-col">
        <Header isAuthenticated />
        <main className="flex-1 flex items-center justify-center">
          <Loader2 className="h-8 w-8 animate-spin text-muted-foreground" />
        </main>
      </div>
    );
  }

  return (
    <div className="flex min-h-screen flex-col">
      <Header isAuthenticated />

      <main className="flex-1">
        <div className="container-page py-6">
          <div className="max-w-2xl mx-auto space-y-6">
            <PageHeader
              title="Edit Listing"
              breadcrumbs={[
                { label: "Dashboard", href: "/dashboard" },
                { label: "My Listings", href: "/dashboard/listings" },
                { label: "Edit" },
              ]}
            />

            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <Badge className="bg-brand-green text-white">Mzansi Market</Badge>
                </CardTitle>
              </CardHeader>
              <CardContent>
                <form onSubmit={handleSubmit} className="space-y-5">
                  {/* ── Category Picker ────────────────────────── */}
                  <CategoryPicker
                    value={category}
                    onChange={handleCategoryChange}
                    attributes={categoryAttributes}
                    onAttributeChange={handleAttributeChange}
                  />

                  {/* ── Title ──────────────────────────────────── */}
                  <div className="space-y-2">
                    <Label htmlFor="title">Title *</Label>
                    <Input
                      id="title"
                      value={title}
                      onChange={(e) => setTitle(e.target.value)}
                      required
                    />
                  </div>

                  {/* ── Description ────────────────────────────── */}
                  <div className="space-y-2">
                    <Label htmlFor="description">Description *</Label>
                    <textarea
                      id="description"
                      title="Listing description"
                      placeholder="Describe your listing..."
                      className="flex min-h-[120px] w-full rounded-md border border-input bg-background px-3 py-2 text-sm ring-offset-background placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
                      value={description}
                      onChange={(e) => setDescription(e.target.value)}
                      required
                    />
                  </div>

                  {/* ── Price ──────────────────────────────────── */}
                  <div className="space-y-2">
                    <Label htmlFor="price">Price (ZAR) *</Label>
                    <Input
                      id="price"
                      type="number"
                      min="0"
                      step="0.01"
                      value={price}
                      onChange={(e) => setPrice(e.target.value)}
                      required
                    />
                  </div>

                  {/* ── Location: Province / City / Town ───────── */}
                  <div className="space-y-3">
                    <Label className="text-base font-semibold">Location</Label>
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                      <div className="space-y-1.5">
                        <Label htmlFor="province">Province</Label>
                        <select
                          id="province"
                          aria-label="Province"
                          className="flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm ring-offset-background focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
                          value={province}
                          onChange={(e) => {
                            setProvince(e.target.value);
                            setCity("");
                            setTown("");
                          }}
                        >
                          <option value="">Select province</option>
                          {provinces.map((p) => (
                            <option key={p} value={p}>
                              {p}
                            </option>
                          ))}
                        </select>
                      </div>

                      <div className="space-y-1.5">
                        <Label htmlFor="city">City</Label>
                        <select
                          id="city"
                          aria-label="City"
                          className="flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm ring-offset-background focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
                          value={city}
                          onChange={(e) => setCity(e.target.value)}
                          disabled={!province}
                        >
                          <option value="">Select city</option>
                          {cities.map((c) => (
                            <option key={c} value={c}>
                              {c}
                            </option>
                          ))}
                        </select>
                      </div>

                      <div className="space-y-1.5">
                        <Label htmlFor="town">Town / Suburb</Label>
                        <Input
                          id="town"
                          value={town}
                          onChange={(e) => setTown(e.target.value)}
                          placeholder="e.g. Sandton, Umlazi"
                          disabled={!city}
                        />
                      </div>
                    </div>
                  </div>

                  {/* ── Existing Images ──────────────────────── */}
                  {existingPhotos.length > 0 && (
                    <div className="space-y-2">
                      <Label>Current Photos</Label>
                      <div className="grid grid-cols-3 gap-2">
                        {existingPhotos.map((url, i) => (
                          <div
                            key={url}
                            className="relative group rounded-md overflow-hidden border"
                          >
                            {/* eslint-disable-next-line @next/next/no-img-element */}
                            <img
                              src={url}
                              alt={`Photo ${i + 1}`}
                              className="aspect-square object-cover w-full"
                            />
                            <button
                              type="button"
                              title="Remove photo"
                              onClick={() =>
                                setExistingPhotos((prev) => prev.filter((_, idx) => idx !== i))
                              }
                              className="absolute top-1 right-1 bg-black/60 text-white rounded-full p-0.5 opacity-0 group-hover:opacity-100 transition-opacity"
                            >
                              <X className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  {/* ── New Photo Upload ──────────────────────── */}
                  <MediaUpload
                    label={`Add Photos (max ${8 - existingPhotos.length} more)`}
                    maxFiles={8 - existingPhotos.length}
                    files={newPhotoFiles}
                    onChange={setNewPhotoFiles}
                    accept="image/*"
                    disabled={existingPhotos.length >= 8}
                  />

                  {/* ── Existing Videos ──────────────────────── */}
                  {existingVideos.length > 0 && (
                    <div className="space-y-2">
                      <Label>Current Video</Label>
                      <div className="flex gap-2">
                        {existingVideos.map((url, i) => (
                          <div
                            key={url}
                            className="relative group rounded-md overflow-hidden border w-48"
                          >
                            <video src={url} className="aspect-video object-cover w-full" />
                            <button
                              type="button"
                              title="Remove video"
                              onClick={() =>
                                setExistingVideos((prev) => prev.filter((_, idx) => idx !== i))
                              }
                              className="absolute top-1 right-1 bg-black/60 text-white rounded-full p-0.5 opacity-0 group-hover:opacity-100 transition-opacity"
                            >
                              <X className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  {/* ── New Video Upload ──────────────────────── */}
                  {existingVideos.length === 0 && (
                    <MediaUpload
                      label="Add Video (max 1)"
                      maxFiles={1}
                      files={newVideoFile}
                      onChange={setNewVideoFile}
                      accept="video/*"
                    />
                  )}

                  <div className="flex gap-3">
                    <Button
                      type="button"
                      variant="outline"
                      onClick={() => router.back()}
                      className="flex-1"
                    >
                      Cancel
                    </Button>
                    <Button type="submit" className="flex-1" disabled={isSubmitting}>
                      {isSubmitting && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                      Save Changes
                    </Button>
                  </div>
                </form>
              </CardContent>
            </Card>
          </div>
        </div>
      </main>

      <Footer />
    </div>
  );
}
