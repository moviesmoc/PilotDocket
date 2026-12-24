import { z } from 'zod';

/** Shared API contract constants and small schemas used across web and api. */
export const ROLES = ['PLATFORM_ADMIN', 'OFFICER', 'STARTUP_MEMBER', 'EXPERT', 'VALIDATOR', 'FINANCE'] as const;
export type Role = (typeof ROLES)[number];

export const WORKSPACE_ROLES = ['OFFICER', 'STARTUP_MEMBER', 'EXPERT', 'VALIDATOR', 'FINANCE'] as const;

export const API_PREFIX = '/api/v1';

export const FILE_PURPOSES = [
  'VERIFICATION_DOC', 'BID_EVIDENCE', 'BID_IDENTITY', 'CHALLENGE_PUBLIC', 'CHALLENGE_PRIVATE',
  'REFERENCE_SCHEDULE', 'REFERENCE_MUNICIPAL', 'CLAIM', 'CLAIM_SUPPORT', 'CERTIFICATE', 'TEMPLATE_FILE'
] as const;

export const weightsSchema = z.object({
  quality: z.number().min(0).max(100),
  rollout: z.number().min(0).max(100),
  costValue: z.number().min(0).max(100)
}).refine((w) => w.quality + w.rollout + w.costValue === 100, { message: 'Weights must add up to 100' });

export const eligibilityPolicySchema = z.object({
  minTurnoverLakh: z.number().min(0),
  minYears: z.number().min(0),
  requireVerified: z.boolean(),
  requireFieldReady: z.boolean()
});

export const markSchema = z.object({
  mark: z.number().int().min(0).max(100).nullable().optional(),
  reason: z.string().trim().max(2000).optional()
});

export const reviewMarksSchema = z.object({
  quality: markSchema.optional(),
  rollout: markSchema.optional(),
  costValue: markSchema.optional()
});

export const paginationQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20)
});

export interface ApiErrorEnvelope {
  error: {
    code: string;
    message: string;
    fieldErrors?: { field: string; message: string }[];
    requestId?: string;
  };
}

export interface Paginated<T> {
  items: T[];
  page: number;
  limit: number;
  total: number;
}
