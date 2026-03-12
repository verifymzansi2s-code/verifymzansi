-- Social engagement: follows, comments, ratings

CREATE TABLE IF NOT EXISTS public.follows (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  follower_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  target_type TEXT NOT NULL CHECK (target_type IN ('business', 'listing', 'promotion')),
  target_id UUID NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (follower_id, target_type, target_id)
);

CREATE TABLE IF NOT EXISTS public.comments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  author_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  target_type TEXT NOT NULL CHECK (target_type IN ('business', 'listing', 'promotion')),
  target_id UUID NOT NULL,
  body TEXT NOT NULL CHECK (char_length(trim(body)) BETWEEN 3 AND 2000),
  status TEXT NOT NULL DEFAULT 'live' CHECK (status IN ('live', 'hidden', 'deleted')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.ratings (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  author_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  target_type TEXT NOT NULL CHECK (target_type IN ('business', 'listing', 'promotion')),
  target_id UUID NOT NULL,
  score INTEGER NOT NULL CHECK (score BETWEEN 1 AND 5),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (author_id, target_type, target_id)
);

CREATE INDEX IF NOT EXISTS idx_follows_target
  ON public.follows (target_type, target_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_follows_follower
  ON public.follows (follower_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_comments_target_live
  ON public.comments (target_type, target_id, created_at DESC)
  WHERE status = 'live';

CREATE INDEX IF NOT EXISTS idx_comments_author
  ON public.comments (author_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_ratings_target
  ON public.ratings (target_type, target_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_ratings_author
  ON public.ratings (author_id, created_at DESC);

ALTER TABLE public.follows ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.comments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ratings ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Users can view own follows"
  ON public.follows FOR SELECT
  USING (auth.uid() = follower_id);

CREATE POLICY "Users can create own follows"
  ON public.follows FOR INSERT
  WITH CHECK (auth.uid() = follower_id);

CREATE POLICY "Users can delete own follows"
  ON public.follows FOR DELETE
  USING (auth.uid() = follower_id);

CREATE POLICY "Users can insert own comments"
  ON public.comments FOR INSERT
  WITH CHECK (auth.uid() = author_id);

CREATE POLICY "Users can update own comments"
  ON public.comments FOR UPDATE
  USING (auth.uid() = author_id)
  WITH CHECK (auth.uid() = author_id);

CREATE POLICY "Users can delete own comments"
  ON public.comments FOR DELETE
  USING (auth.uid() = author_id);

CREATE POLICY "Users can create own ratings"
  ON public.ratings FOR INSERT
  WITH CHECK (auth.uid() = author_id);

CREATE POLICY "Users can update own ratings"
  ON public.ratings FOR UPDATE
  USING (auth.uid() = author_id)
  WITH CHECK (auth.uid() = author_id);

CREATE POLICY "Users can delete own ratings"
  ON public.ratings FOR DELETE
  USING (auth.uid() = author_id);

DROP TRIGGER IF EXISTS set_updated_at_comments ON public.comments;
CREATE TRIGGER set_updated_at_comments
  BEFORE UPDATE ON public.comments
  FOR EACH ROW
  EXECUTE FUNCTION public.update_updated_at();

DROP TRIGGER IF EXISTS set_updated_at_ratings ON public.ratings;
CREATE TRIGGER set_updated_at_ratings
  BEFORE UPDATE ON public.ratings
  FOR EACH ROW
  EXECUTE FUNCTION public.update_updated_at();

ALTER TABLE public.reports DROP CONSTRAINT IF EXISTS reports_target_type_check;
ALTER TABLE public.reports
  ADD CONSTRAINT reports_target_type_check
  CHECK (target_type IN ('listing', 'promotion', 'business', 'account_profile', 'comment'));
