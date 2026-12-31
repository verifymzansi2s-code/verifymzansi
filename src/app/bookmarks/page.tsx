import { Header } from "@/components/layout/header";
import { Footer } from "@/components/layout/footer";
import { BookmarkList } from "@/components/bookmarks/bookmark-list";

export const metadata = { title: "Bookmarks", robots: { index: false, follow: false } };

export default function BookmarksPage() {
  return (
    <div className="flex min-h-screen flex-col">
      <Header />
      <main id="main-content" className="container-page flex-1 py-8 sm:py-12">
        <div className="mx-auto max-w-3xl">
          <h1 className="section-title">Bookmarks</h1>
          <p className="mb-5 mt-2 max-w-xl leading-7 text-muted-foreground">
            Bookmarks are saved in this browser. Clearing your browser data will remove them. Anyone
            who uses this browser can see them.
          </p>
          <BookmarkList />
        </div>
      </main>
      <Footer showPostBand={false} />
    </div>
  );
}
