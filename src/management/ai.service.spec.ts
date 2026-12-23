import { AiService } from './ai.service.js';
import { calculateInsights } from './insights.js';

const answer = (body: object) =>
  vi.fn<typeof fetch>().mockImplementation(async () => Response.json(body));
const useOpenAi = (url: string, key = '') => {
  vi.stubEnv('NOTIFLY_AI_PROVIDER', 'openai');
  vi.stubEnv('NOTIFLY_AI_MODEL', '[TEST] model');
  vi.stubEnv('NOTIFLY_AI_API_KEY', key);
  vi.stubEnv('NOTIFLY_AI_BASE_URL', url);
};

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
      const insights = calculateInsights(
        [
          {
            id: '[TEST] PRIVATE ROW ID',
            title: '[TEST] PRIVATE TITLE',
            category: '[TEST] Dining',
            amountMinor: 1000,
            feeMinor: 0,
            currency: 'PHP',
            type: 'EXPENSE',
            occurredAtMillis: Date.parse('2026-02-03T12:00:00Z'),
            source: '[TEST]',
            sourceId: '[TEST] PRIVATE SOURCE',
          },
        ],
        'year',
        'UTC',
        new Date('2026-03-15T12:00:00Z'),
      );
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
      expect(options?.body).not.toContain('PRIVATE ROW ID');
      expect(options?.body).not.toContain('PRIVATE SOURCE');
      expect(options?.body).not.toContain('synthetic-key');
      expect(options?.body).toContain('prior question');
      expect(JSON.parse(String(options?.body))).not.toHaveProperty('reasoning_effort');
      const body = JSON.parse(String(options?.body));
      const system = provider === 'openai' ? body.messages[0].content : body.system;
      const aggregates = JSON.parse(system.split('Aggregates: ')[1]);
      expect(aggregates.monthly[1].categories).toEqual([
        {
          category: '[TEST] Dining',
          amountMinor: 1000,
          previousAmountMinor: 0,
          changeMinor: 1000,
          changePercent: null,
        },
      ]);
      expect(aggregates.monthly[2].complete).toBe(false);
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

  it('uses a model on this computer without a key or HTTPS, and nothing else', async () => {
    const fetchMock = answer({ choices: [{ message: { content: '[TEST] ok' } }] });
    vi.stubGlobal('fetch', fetchMock);
    useOpenAi('http://host.docker.internal:11434/v1/');
    expect(new AiService().config()).toMatchObject({ enabled: true, local: true, imports: true });
    await new AiService().chat('[TEST]', calculateInsights([]));
    expect(fetchMock.mock.calls[0]![1]?.headers).not.toHaveProperty('Authorization');

    useOpenAi('https://example.invalid/v1/');
    expect(new AiService().config()).toMatchObject({
      enabled: false,
      local: false,
      host: 'example.invalid',
    });
    useOpenAi('http://192.168.1.5:11434/v1/', '[TEST] key');
    await expect(new AiService().chat('[TEST]', calculateInsights([]))).rejects.toThrow(
      'require HTTPS',
    );
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('names the recipient when a local address forwards to a cloud model', async () => {
    vi.stubGlobal('fetch', answer({ choices: [{ message: { content: '[TEST] ok' } }] }));
    useOpenAi('http://127.0.0.1:11434/v1/');
    for (const model of ['gpt-oss:120b-cloud', 'glm-5.3:cloud']) {
      vi.stubEnv('NOTIFLY_AI_MODEL', model);
      expect(new AiService().config()).toMatchObject({
        enabled: true,
        local: false,
        host: 'Ollama Cloud',
      });
    }
    await expect(new AiService().chat('[TEST]', calculateInsights([]))).resolves.toBeTruthy();
  });

  it('sends the reasoning setting only when configured', async () => {
    const fetchMock = answer({ choices: [{ message: { content: '[TEST] ok' } }] });
    vi.stubGlobal('fetch', fetchMock);
    useOpenAi('https://example.invalid/v1/', '[TEST] key');
    await new AiService().chat('[TEST]', calculateInsights([]));
    vi.stubEnv('NOTIFLY_AI_REASONING_EFFORT', 'none');
    await new AiService().chat('[TEST]', calculateInsights([]));
    const [first, second] = fetchMock.mock.calls.map((call) => JSON.parse(String(call[1]?.body)));
    expect(first).not.toHaveProperty('reasoning_effort');
    expect(second.reasoning_effort).toBe('none');
  });

  it('says so when the model is too slow', async () => {
    useOpenAi('https://example.invalid/v1/', '[TEST] key');
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new DOMException('', 'TimeoutError')));
    await expect(new AiService().readImage('', '', 'data:', {})).rejects.toThrow('too long');
  });

  it.each([null, '[TEST] half an ans'])('refuses a cut-off answer (%j)', async (content) => {
    useOpenAi('https://example.invalid/v1/', '[TEST] key');
    vi.stubGlobal(
      'fetch',
      answer({ choices: [{ finish_reason: 'length', message: { content } }] }),
    );
    await expect(new AiService().readImage('', '', 'data:', {})).rejects.toThrow('response limit');
  });

  it('reserves enough output for reasoning and an answer to a comprehensive report', async () => {
    vi.stubEnv('NOTIFLY_AI_PROVIDER', 'openai');
    vi.stubEnv('NOTIFLY_AI_MODEL', '[TEST] reasoning-model');
    vi.stubEnv('NOTIFLY_AI_API_KEY', '[TEST] synthetic-key');
    vi.stubEnv('NOTIFLY_AI_REASONING_EFFORT', 'low');
    vi.stubGlobal(
      'fetch',
      vi.fn<typeof fetch>().mockImplementation(async (_url, options) => {
        const body = JSON.parse(String(options?.body));
        // Reproduce a provider spending its initial budget on reasoning before answering.
        const exhausted = body.max_completion_tokens <= 1600 || body.reasoning_effort !== 'low';
        return new Response(
          JSON.stringify({
            choices: [
              {
                finish_reason: exhausted ? 'length' : 'stop',
                message: { content: exhausted ? null : '[TEST] comprehensive report' },
              },
            ],
            usage: { completion_tokens_details: { reasoning_tokens: 1600 } },
          }),
        );
      }),
    );
    await expect(
      new AiService().chat(
        '[TEST] Give a comprehensive yearly cash flow report',
        calculateInsights([]),
      ),
    ).resolves.toMatchObject({ answer: '[TEST] comprehensive report' });
  });

  it.each(['openai', 'anthropic'])(
    'rejects a truncated %s report instead of returning it',
    async (provider) => {
      vi.stubEnv('NOTIFLY_AI_PROVIDER', provider);
      vi.stubEnv('NOTIFLY_AI_MODEL', '[TEST] model');
      vi.stubEnv('NOTIFLY_AI_API_KEY', '[TEST] synthetic-key');
      vi.stubGlobal(
        'fetch',
        vi.fn().mockResolvedValue(
          new Response(
            JSON.stringify(
              provider === 'anthropic'
                ? {
                    stop_reason: 'max_tokens',
                    content: [{ type: 'text', text: '[TEST] No-spend days: 155 of' }],
                  }
                : {
                    choices: [
                      {
                        finish_reason: 'length',
                        message: { content: '[TEST] No-spend days: 155 of' },
                      },
                    ],
                  },
            ),
          ),
        ),
      );
      await expect(new AiService().chat('[TEST] report', calculateInsights([]))).rejects.toThrow(
        'response limit',
      );
    },
  );
});
