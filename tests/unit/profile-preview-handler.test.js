import { beforeEach, describe, expect, it, vi } from 'vitest';

const createAdapter = vi.fn();
const getStorageType = vi.fn();
const fetchSubscriptionNodes = vi.fn();

vi.mock('../../functions/storage-adapter.js', () => ({
    StorageFactory: {
        createAdapter: (...args) => createAdapter(...args),
        getStorageType: (...args) => getStorageType(...args),
    },
}));

vi.mock('../../functions/modules/subscription/node-fetcher.js', () => ({
    fetchSubscriptionNodes: (...args) => fetchSubscriptionNodes(...args),
}));

describe('handleProfileMode preview transforms', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        getStorageType.mockResolvedValue('d1');
    });

    it('keeps the same filtered nodes with original and renamed labels', async () => {
        createAdapter.mockReturnValue({
            getProfileById: vi.fn().mockResolvedValue({
                id: 'profile-1',
                enabled: true,
                subscriptions: ['sub-1'],
                manualNodes: [],
                operators: [
                    {
                        id: 'rename-1',
                        type: 'rename',
                        enabled: true,
                        params: {
                            regex: {
                                enabled: true,
                                rules: [{ pattern: '香港Z01', replacement: '香港 01' }],
                            },
                        },
                    },
                    {
                        id: 'filter-1',
                        type: 'filter',
                        params: { include: { enabled: true, rules: ['香港 01$'] } },
                    },
                ],
            }),
            getSubscriptionsByIds: vi.fn().mockResolvedValue([
                {
                    id: 'sub-1',
                    enabled: true,
                    url: 'https://example.com/sub',
                    name: 'Test Sub',
                },
            ]),
            get: vi.fn().mockResolvedValue({ defaultOperators: [] }),
        });

        fetchSubscriptionNodes.mockResolvedValue({
            success: true,
            nodes: [
                {
                    name: '香港Z01',
                    url: 'trojan://example-hk@example.com:443#%E9%A6%99%E6%B8%AFZ01',
                    protocol: 'trojan',
                    region: '香港',
                    subscriptionName: 'Test Sub',
                },
                {
                    name: '日本Z01',
                    url: 'trojan://example-jp@example.com:443#%E6%97%A5%E6%9C%ACZ01',
                    protocol: 'trojan',
                    region: '日本',
                    subscriptionName: 'Test Sub',
                },
            ],
        });

        const { handleProfileMode } =
            await import('../../functions/modules/subscription/profile-handler.js');
        const preview = (showProcessed, includeOriginalNames = false) =>
            handleProfileMode(
                new Request('https://example.com/api/subscription_nodes'),
                {},
                'profile-1',
                'MiSub-Test/1.0',
                showProcessed,
                false,
                0,
                new Set(),
                null,
                { includeOriginalNames }
            );
        const [original, renamed] = await Promise.all([preview(false), preview(true, true)]);

        expect(original.nodes.map((node) => node.name)).toEqual(['香港Z01']);
        expect(renamed.nodes.map((node) => node.name)).toEqual(['香港 01']);
        expect(original.nodes[0].url).toContain('#%E9%A6%99%E6%B8%AFZ01');
        expect(renamed.nodes[0].url).toContain('#%E9%A6%99%E6%B8%AF%2001');
        expect(new URL(original.nodes[0].url).username).toBe('example-hk');
        expect(new URL(renamed.nodes[0].url).username).toBe('example-hk');
        expect(renamed.nodes[0].originalName).toBe('香港Z01');
        expect(renamed.nodes[0].originalUrl).toBe(original.nodes[0].url);
    });

    it('keeps an HTTP proxy subscription node separate from an HTTPS source URL', async () => {
        const targetSubscriptions = [
            { id: 'subscription-http', enabled: true, url: 'https://sub.example.com/link', name: 'HTTPS source' },
            { id: 'node-http', enabled: true, url: 'http://alice:***@192.0.2.10:8080/#office-http', name: 'Office HTTP' },
        ];
        createAdapter.mockReturnValue({
            getProfileById: vi.fn().mockResolvedValue({
                id: 'profile-http', enabled: true, subscriptions: ['subscription-http', 'node-http'], manualNodes: [], operators: [],
            }),
            getSubscriptionsByIds: vi.fn().mockResolvedValue(targetSubscriptions),
            get: vi.fn().mockResolvedValue({ defaultOperators: [] }),
        });

        const { handleProfileMode } = await import('../../functions/modules/subscription/profile-handler.js');
        const result = await handleProfileMode(
            new Request('https://example.com/api/subscription_nodes'), {}, 'profile-http', 'MiSub-Test/1.0', false, false
        );

        expect(result.success).toBe(true);
        expect(result.nodes.map((node) => node.name)).toContain('Office HTTP');
        expect(fetchSubscriptionNodes).toHaveBeenCalledTimes(1);
        expect(fetchSubscriptionNodes).toHaveBeenCalledWith(
            'https://sub.example.com/link', 'HTTPS source', expect.any(String), undefined,
            false, undefined, undefined, false, false, false,
            expect.anything(), expect.objectContaining({ id: 'subscription-http' })
        );
    });

    it('includes enabled manual protocol nodes in profile preview', async () => {
        createAdapter.mockReturnValue({
            getProfileById: vi.fn().mockResolvedValue({
                id: 'profile-manual',
                enabled: true,
                subscriptions: [],
                manualNodes: ['node-ss', 'node-off'],
                operators: [],
            }),
            getSubscriptionsByIds: vi.fn().mockResolvedValue([
                {
                    id: 'node-ss',
                    enabled: true,
                    name: 'Manual SS',
                    url: 'ss://YWVzLTI1Ni1nY206cGFzcw@example.com:443#Old',
                },
                {
                    id: 'node-off',
                    enabled: false,
                    name: 'Disabled',
                    url: 'vless://uuid@example.com:443#Disabled',
                },
            ]),
            get: vi.fn().mockResolvedValue({ defaultOperators: [] }),
        });

        const { handleProfileMode } =
            await import('../../functions/modules/subscription/profile-handler.js');
        const result = await handleProfileMode(
            new Request('https://example.com/api/subscription_nodes'),
            {},
            'profile-manual',
            'MiSub-Test/1.0',
            false,
            false
        );

        expect(result.success).toBe(true);
        expect(result.nodes).toHaveLength(1);
        expect(result.nodes[0].name).toBe('Manual SS');
        expect(result.nodes[0].url).toContain('#Manual%20SS');
        expect(fetchSubscriptionNodes).not.toHaveBeenCalled();
    });
});
