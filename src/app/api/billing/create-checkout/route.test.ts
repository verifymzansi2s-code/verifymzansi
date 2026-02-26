import { describe, it, expect, vi, beforeEach } from 'vitest';
import { POST as createCheckout } from '@/app/api/billing/create-checkout/route';
import { createClient } from '@/lib/supabase/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { type NextRequest } from 'next/server';

vi.mock('@/lib/supabase/server', () => ({
    createClient: vi.fn(),
}));

vi.mock('@/lib/supabase/admin', () => ({
    createAdminClient: vi.fn(),
}));

vi.mock('@/lib/services/audit', () => ({
    logAuditEvent: vi.fn(),
}));

function createMockRequest(body: Record<string, unknown>) {
    const json = JSON.stringify(body);
    return {
        text: async () => json,
        json: async () => body,
    } as unknown as NextRequest;
}

describe('POST /api/billing/create-checkout', () => {
    const mockSupabase = {
        auth: { getUser: vi.fn() },
    };

    const mockAdmin = {
        from: vi.fn(),
    };

    beforeEach(() => {
        vi.clearAllMocks();
        vi.mocked(createClient).mockResolvedValue(mockSupabase as never);
        vi.mocked(createAdminClient).mockReturnValue(mockAdmin as never);
    });

    it('returns 401 if user is not authenticated', async () => {
        mockSupabase.auth.getUser.mockResolvedValue({ data: { user: null } });

        const req = createMockRequest({ planId: '123' });
        const res = await createCheckout(req);

        expect(res.status).toBe(401);
    });

    it('returns 404 cleanly instead of crashing when profile is not found', async () => {
        mockSupabase.auth.getUser.mockResolvedValue({ data: { user: { id: 'user-1' } } });

        mockAdmin.from.mockImplementation((table: string) => {
            if (table === 'seller_profiles') {
                return {
                    select: vi.fn().mockReturnThis(),
                    eq: vi.fn().mockReturnThis(),
                    maybeSingle: vi.fn().mockResolvedValue({ data: null }) // Profile not found
                };
            }
        });

        const req = createMockRequest({ planId: '550e8400-e29b-41d4-a716-446655440000' });
        const res = await createCheckout(req);
        const data = await res.json();

        expect(res.status).toBe(404);
        expect(data.error).toBe('Seller profile not found');
    });

    it('returns 404 cleanly instead of crashing when plan is not found', async () => {
        mockSupabase.auth.getUser.mockResolvedValue({ data: { user: { id: 'user-1' } } });

        mockAdmin.from.mockImplementation((table: string) => {
            if (table === 'seller_profiles') {
                return {
                    select: vi.fn().mockReturnThis(),
                    eq: vi.fn().mockReturnThis(),
                    maybeSingle: vi.fn().mockResolvedValue({ data: { id: 'profile-1' } })
                };
            }
            if (table === 'plans') {
                return {
                    select: vi.fn().mockReturnThis(),
                    eq: vi.fn().mockReturnThis(),
                    maybeSingle: vi.fn().mockResolvedValue({ data: null }) // Plan not found
                };
            }
        });

        const req = createMockRequest({ planId: '550e8400-e29b-41d4-a716-446655440000' });
        const res = await createCheckout(req);
        const data = await res.json();

        expect(res.status).toBe(404);
        expect(data.error).toBe('Plan not found or inactive');
    });
});
