import { AiService } from './ai.service.js';
import { calculateInsights } from './insights.js';

describe('AI provider boundary', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });
  it.each(['openai', 'anthropic'])(
    'sends aggregates but no transaction titles to %s',
    async (provider) => {
      vi.stubEnv('NOTIFLY_AI_PROVIDER', provider);
      vi.stubEnv('NOTIFLY_AI_MODEL', '[TEST] model');
      vi.stubEnv('NOTIFLY_AI_API_KEY', '[TEST] synthetic-key');
      vi.stubEnv('NOTIFLY_AI_BASE_URL', 'https://example.invalid/v1/');
      const fetchMock = vi
        .fn<typeof fetch>()
        .mockResolvedValue(
          new Response(
            JSON.stringify(
              provider === 'openai'
                ? { choices: [{ message: { content: '[TEST] report' } }] }
                : { content: [{ type: 'text', text: '[TEST] report' }] },
            ),
            { status: 200 },
          ),
        );
      vi.stubGlobal('fetch', fetchMock);
      const insights = calculateInsights([], '7', 'UTC', new Date('2026-01-01'));
      insights.largestExpenses = [
        { title: '[TEST] PRIVATE TITLE', amountMinor: 100, date: '2026-01-01' },
      ];
      const result = await new AiService().chat('[TEST] Explain spending', insights, [
        { role: 'user', content: '[TEST] prior question' },
      ]);
      expect(result.answer).toBe('[TEST] report');
      const [url, options] = fetchMock.mock.calls[0]!;
      expect(String(url)).toBe(
        `https://example.invalid/v1/${provider === 'anthropic' ? 'messages' : 'chat/completions'}`,
      );
      expect(options?.body).not.toContain('PRIVATE TITLE');
      expect(options?.body).not.toContain('synthetic-key');
      expect(options?.body).toContain('prior question');
    },
  );
  it('does not disclose provider error bodies', async () => {
    vi.stubEnv('NOTIFLY_AI_MODEL', '[TEST]');
    vi.stubEnv('NOTIFLY_AI_API_KEY', '[TEST]');
    vi.stubEnv('NOTIFLY_AI_PROVIDER', 'openai');
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValue(new Response('[TEST] sensitive provider diagnostic', { status: 400 })),
    );
    await expect(new AiService().chat('[TEST]', calculateInsights([]))).rejects.toThrow(
      'could not complete',
    );
  });
});
