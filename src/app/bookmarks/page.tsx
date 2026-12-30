import { Header } from "@/components/layout/header";
import { Footer } from "@/components/layout/footer";
import { BookmarkList } from "@/components/bookmarks/bookmarks";
export const metadata = { title: "Bookmarks", robots: { index: false, follow: false } };
export default function BookmarksPage() {
  return (
    <>
      <Header />
      <main id="main-content" className="container-page py-10">
        <div className="mx-auto max-w-3xl">
          <h1 className="section-title">Bookmarks</h1>
          <p className="mt-3 mb-6 max-w-xl leading-7 text-muted-foreground">
            No sign-in needed. Anyone using this browser profile can see these bookmarks. Clearing
            site data removes them. A post may be unavailable if it has ended.
          </p>
          <BookmarkList />
        </div>
      </main>
      <Footer showPostBand={false} />
    </>
  );
}
