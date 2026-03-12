"use client";

import Link from "next/link";
import { useMemo, useState, useTransition } from "react";
import { MessageSquare, Pencil, Star, Trash2, UserCheck, UserPlus } from "lucide-react";
import { useAuth } from "@/hooks/use-auth";
import { useToast } from "@/hooks/use-toast";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Textarea } from "@/components/ui/textarea";
import { ReportDialog } from "@/components/shared/report-dialog";
import { ShareButton } from "@/components/shared/share-button";
import { TrustBadge } from "@/components/trust/trust-badge";
import type { SocialCommentRecord, SocialSummary } from "@/lib/social";
import type { SocialTargetType, TrustLevel } from "@/types/enums";

interface SocialEngagementProps {
  targetType: SocialTargetType;
  targetId: string;
  targetName: string;
  shareText: string;
  initialSummary: SocialSummary;
  initialComments: SocialCommentRecord[];
  discussionTitle?: string;
  discussionId?: string;
  showDiscussion?: boolean;
  className?: string;
}

export function SocialEngagement({
  targetType,
  targetId,
  targetName,
  shareText,
  initialSummary,
  initialComments,
  discussionTitle = "Customer discussion",
  discussionId,
  showDiscussion = true,
  className,
}: SocialEngagementProps) {
  const { user, isAuthenticated, isVerified } = useAuth();
  const { toast } = useToast();
  const [summary, setSummary] = useState(initialSummary);
  const [comments, setComments] = useState(initialComments);
  const [commentBody, setCommentBody] = useState("");
  const [editingCommentId, setEditingCommentId] = useState<string | null>(null);
  const [editingBody, setEditingBody] = useState("");
  const [isPending, startTransition] = useTransition();
  const resolvedDiscussionId = discussionId ?? `discussion-${targetType}-${targetId}`;

  const averageLabel = useMemo(() => {
    if (summary.averageRating == null) return "No ratings yet";
    return `${summary.averageRating.toFixed(1)} (${summary.ratingsCount})`;
  }, [summary.averageRating, summary.ratingsCount]);

  async function refreshComments() {
    const response = await fetch(
      `/api/social/comments?targetType=${targetType}&targetId=${targetId}`,
      { cache: "no-store" }
    );
    const payload = (await response.json()) as {
      summary?: SocialSummary;
      comments?: SocialCommentRecord[];
      error?: string;
    };

    if (!response.ok) {
      throw new Error(payload.error || "Failed to refresh discussion");
    }

    if (payload.summary) setSummary(payload.summary);
    if (payload.comments) setComments(payload.comments);
  }

  function handleFollow() {
    if (!isAuthenticated) {
      toast({
        title: "Sign in required",
        description: "Create an account or sign in to follow this post.",
        variant: "destructive",
      });
      return;
    }

    startTransition(async () => {
      try {
        const response = await fetch("/api/social/follows", {
          method: summary.isFollowing ? "DELETE" : "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ targetType, targetId }),
        });
        const payload = (await response.json()) as { summary?: SocialSummary; error?: string };
        if (!response.ok || !payload.summary) {
          throw new Error(payload.error || "Failed to update follow status");
        }
        setSummary(payload.summary);
      } catch (error) {
        toast({
          title: "Unable to update follow",
          description: error instanceof Error ? error.message : "Please try again.",
          variant: "destructive",
        });
      }
    });
  }

  function handleRating(score: number) {
    if (!isAuthenticated) {
      toast({
        title: "Sign in required",
        description: "Sign in to leave a rating.",
        variant: "destructive",
      });
      return;
    }
    if (!isVerified) {
      toast({
        title: "Verification required",
        description: "Complete verification before rating posts on VerifyMzansi.",
        variant: "destructive",
      });
      return;
    }

    startTransition(async () => {
      try {
        const response = await fetch("/api/social/ratings", {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ targetType, targetId, score }),
        });
        const payload = (await response.json()) as { summary?: SocialSummary; error?: string };
        if (!response.ok || !payload.summary) {
          throw new Error(payload.error || "Failed to save rating");
        }
        setSummary(payload.summary);
      } catch (error) {
        toast({
          title: "Unable to save rating",
          description: error instanceof Error ? error.message : "Please try again.",
          variant: "destructive",
        });
      }
    });
  }

  function handleCommentSubmit() {
    if (!isAuthenticated) {
      toast({
        title: "Sign in required",
        description: "Sign in to comment.",
        variant: "destructive",
      });
      return;
    }
    if (!isVerified) {
      toast({
        title: "Verification required",
        description: "Complete verification before commenting on posts.",
        variant: "destructive",
      });
      return;
    }

    startTransition(async () => {
      try {
        const response = await fetch("/api/social/comments", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ targetType, targetId, body: commentBody }),
        });
        const payload = (await response.json()) as {
          summary?: SocialSummary;
          comments?: SocialCommentRecord[];
          error?: string;
        };
        if (!response.ok || !payload.summary || !payload.comments) {
          throw new Error(payload.error || "Failed to post comment");
        }
        setSummary(payload.summary);
        setComments(payload.comments);
        setCommentBody("");
      } catch (error) {
        toast({
          title: "Unable to post comment",
          description: error instanceof Error ? error.message : "Please try again.",
          variant: "destructive",
        });
      }
    });
  }

  function handleCommentUpdate(commentId: string) {
    startTransition(async () => {
      try {
        const response = await fetch(`/api/social/comments/${commentId}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ body: editingBody }),
        });
        const payload = (await response.json()) as { error?: string };
        if (!response.ok) {
          throw new Error(payload.error || "Failed to update comment");
        }
        await refreshComments();
        setEditingCommentId(null);
        setEditingBody("");
      } catch (error) {
        toast({
          title: "Unable to update comment",
          description: error instanceof Error ? error.message : "Please try again.",
          variant: "destructive",
        });
      }
    });
  }

  function handleCommentDelete(commentId: string) {
    startTransition(async () => {
      try {
        const response = await fetch(`/api/social/comments/${commentId}`, {
          method: "DELETE",
        });
        const payload = (await response.json()) as { error?: string };
        if (!response.ok) {
          throw new Error(payload.error || "Failed to delete comment");
        }
        await refreshComments();
      } catch (error) {
        toast({
          title: "Unable to delete comment",
          description: error instanceof Error ? error.message : "Please try again.",
          variant: "destructive",
        });
      }
    });
  }

  return (
    <div className={className}>
      <Card className="border-brand-blue/15">
        <CardContent className="flex flex-col gap-4 p-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex flex-wrap items-center gap-3">
            <Button
              variant={summary.isFollowing ? "secondary" : "outline"}
              className="gap-2"
              onClick={handleFollow}
              disabled={isPending}
            >
              {summary.isFollowing ? (
                <UserCheck className="h-4 w-4" />
              ) : (
                <UserPlus className="h-4 w-4" />
              )}
              {summary.isFollowing ? "Following" : "Follow"}
            </Button>

            <div className="flex items-center gap-2 text-sm">
              <div className="flex items-center gap-1">
                {Array.from({ length: 5 }).map((_, index) => (
                  <button
                    key={index}
                    type="button"
                    className="transition-transform hover:scale-110"
                    onClick={() => handleRating(index + 1)}
                    disabled={isPending}
                    aria-label={`Rate ${index + 1} stars`}
                  >
                    <Star
                      className={`h-4 w-4 ${
                        (summary.myRating ?? 0) > index
                          ? "fill-current text-amber-500"
                          : "text-muted-foreground"
                      }`}
                    />
                  </button>
                ))}
              </div>
              <span className="font-medium">{averageLabel}</span>
            </div>

            <button
              type="button"
              className="inline-flex items-center gap-2 rounded-md border px-3 py-2 text-sm transition-colors hover:bg-muted"
              onClick={() =>
                document
                  .getElementById(resolvedDiscussionId)
                  ?.scrollIntoView({ behavior: "smooth", block: "start" })
              }
            >
              <MessageSquare className="h-4 w-4" />
              {summary.commentsCount} comments
            </button>

            <Badge variant="outline">{summary.followersCount} followers</Badge>
          </div>

          <div className="flex items-center gap-2">
            <ShareButton title={targetName} text={shareText} />
            <ReportDialog targetId={targetId} targetType={targetType} targetName={targetName} />
          </div>
        </CardContent>
      </Card>

      {showDiscussion ? (
        <Card id={resolvedDiscussionId} className="mt-4 border-brand-blue/15">
          <CardHeader className="pb-3">
            <CardTitle className="font-display text-lg">{discussionTitle}</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            {!isAuthenticated ? (
              <div className="rounded-lg border border-dashed p-4 text-sm text-muted-foreground">
                <Link href="/login" className="font-medium text-brand-blue hover:underline">
                  Sign in
                </Link>{" "}
                to follow, comment, and rate this post.
              </div>
            ) : !isVerified ? (
              <div className="rounded-lg border border-dashed p-4 text-sm text-muted-foreground">
                <Link href="/verification" className="font-medium text-brand-blue hover:underline">
                  Complete verification
                </Link>{" "}
                to comment and rate this post.
              </div>
            ) : (
              <div className="space-y-3 rounded-xl border bg-muted/20 p-4">
                <Textarea
                  value={commentBody}
                  onChange={(event) => setCommentBody(event.target.value)}
                  placeholder="Join the discussion..."
                  className="min-h-[100px]"
                />
                <div className="flex justify-end">
                  <Button
                    onClick={handleCommentSubmit}
                    disabled={isPending || commentBody.trim().length < 3}
                  >
                    Post comment
                  </Button>
                </div>
              </div>
            )}

            {comments.length === 0 ? (
              <p className="text-sm text-muted-foreground">
                No comments yet. Be the first to start the discussion.
              </p>
            ) : (
              <div className="space-y-3">
                {comments.map((comment) => {
                  const isOwner = user?.id === comment.authorId;
                  const isEditing = editingCommentId === comment.id;

                  return (
                    <div key={comment.id} className="rounded-xl border p-4">
                      <div className="flex items-start justify-between gap-3">
                        <div className="flex items-center gap-3">
                          <div className="flex h-10 w-10 items-center justify-center rounded-full bg-brand-green text-sm font-bold text-white">
                            {comment.authorName.charAt(0).toUpperCase()}
                          </div>
                          <div>
                            <div className="flex items-center gap-2">
                              <p className="font-medium">{comment.authorName}</p>
                              {comment.authorTrustLevel > 0 ? (
                                <TrustBadge
                                  level={comment.authorTrustLevel as TrustLevel}
                                  size="sm"
                                />
                              ) : null}
                            </div>
                            <p className="text-xs text-muted-foreground">
                              {new Date(comment.createdAt).toLocaleString("en-ZA")}
                            </p>
                          </div>
                        </div>

                        <div className="flex items-center gap-1">
                          <ReportDialog
                            targetId={comment.id}
                            targetType="comment"
                            targetName={`Comment on ${targetName}`}
                            variant="ghost"
                            size="icon"
                          />
                          {isOwner ? (
                            <>
                              <Button
                                variant="ghost"
                                size="icon"
                                onClick={() => {
                                  setEditingCommentId(comment.id);
                                  setEditingBody(comment.body);
                                }}
                              >
                                <Pencil className="h-4 w-4" />
                              </Button>
                              <Button
                                variant="ghost"
                                size="icon"
                                onClick={() => handleCommentDelete(comment.id)}
                              >
                                <Trash2 className="h-4 w-4" />
                              </Button>
                            </>
                          ) : null}
                        </div>
                      </div>

                      <div className="mt-3">
                        {isEditing ? (
                          <div className="space-y-3">
                            <Textarea
                              value={editingBody}
                              onChange={(event) => setEditingBody(event.target.value)}
                              className="min-h-[100px]"
                            />
                            <div className="flex justify-end gap-2">
                              <Button
                                variant="outline"
                                onClick={() => {
                                  setEditingCommentId(null);
                                  setEditingBody("");
                                }}
                              >
                                Cancel
                              </Button>
                              <Button
                                onClick={() => handleCommentUpdate(comment.id)}
                                disabled={isPending || editingBody.trim().length < 3}
                              >
                                Save
                              </Button>
                            </div>
                          </div>
                        ) : (
                          <p className="whitespace-pre-wrap text-sm leading-relaxed text-muted-foreground">
                            {comment.body}
                          </p>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </CardContent>
        </Card>
      ) : null}
    </div>
  );
}
