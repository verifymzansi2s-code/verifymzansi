import { z } from "zod";

const socialTargetTypeSchema = z.enum(["business", "listing", "promotion"]);

export const socialTargetSchema = z.object({
  targetType: socialTargetTypeSchema,
  targetId: z.string().uuid("Invalid target"),
});

export const socialCommentCreateSchema = socialTargetSchema.extend({
  body: z
    .string()
    .trim()
    .min(3, "Comment must be at least 3 characters")
    .max(2000, "Comment cannot exceed 2000 characters"),
});

export const socialCommentUpdateSchema = z.object({
  body: z
    .string()
    .trim()
    .min(3, "Comment must be at least 3 characters")
    .max(2000, "Comment cannot exceed 2000 characters"),
});

export const socialRatingSchema = socialTargetSchema.extend({
  score: z
    .number()
    .int()
    .min(1, "Rating must be between 1 and 5")
    .max(5, "Rating must be between 1 and 5"),
});

export type SocialTargetInput = z.infer<typeof socialTargetSchema>;
export type SocialCommentCreateInput = z.infer<typeof socialCommentCreateSchema>;
export type SocialCommentUpdateInput = z.infer<typeof socialCommentUpdateSchema>;
export type SocialRatingInput = z.infer<typeof socialRatingSchema>;
