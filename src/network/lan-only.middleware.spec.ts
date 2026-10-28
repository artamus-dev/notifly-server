import type { NextFunction, Request, Response } from 'express';
import { lanOnly } from './lan-only.middleware.js';

function call(remoteAddress: string | undefined) {
  const next = vi.fn<() => void>();
  const json = vi.fn<(body: unknown) => void>();
  const res = { status: vi.fn<(code: number) => { json: typeof json }>(() => ({ json })) };
  lanOnly(['192.168.0.0/16'])(
    { socket: { remoteAddress } } as Request,
    res as unknown as Response,
    next as NextFunction,
  );
  return { next, status: res.status, json };
}

describe('lanOnly', () => {
  it('passes LAN clients through', () => {
    const { next, status } = call('192.168.1.7');

    expect(next).toHaveBeenCalledOnce();
    expect(status).not.toHaveBeenCalled();
  });

  it('answers 403 for clients outside the allowed networks', () => {
    const { next, status, json } = call('203.0.113.9');

    expect(next).not.toHaveBeenCalled();
    expect(status).toHaveBeenCalledWith(403);
    expect(json).toHaveBeenCalledWith(expect.objectContaining({ statusCode: 403 }));
  });
});
