import { DEFAULT_ALLOWED_NETWORKS } from '../config/app.config.js';
import { assertValidNetworks, createAddressMatcher } from './address-matcher.js';

describe('createAddressMatcher', () => {
  const isAllowed = createAddressMatcher(DEFAULT_ALLOWED_NETWORKS);

  it.each([
    '192.168.1.20',
    '10.1.2.3',
    '172.20.0.5',
    '169.254.10.1',
    'fd12:3456::1',
    'fe80::1%wlan0',
    '::ffff:192.168.1.20',
  ])('accepts LAN address %s', (address) => {
    expect(isAllowed(address)).toBe(true);
  });

  it.each([
    '8.8.8.8',
    '172.32.0.1',
    '100.64.1.1',
    '2001:4860:4860::8888',
    '::ffff:8.8.8.8',
    '',
    undefined,
    'nonsense',
  ])('rejects %s', (address) => {
    expect(isAllowed(address)).toBe(false);
  });

  it('always accepts loopback, even when it is not listed', () => {
    const onlyOneSubnet = createAddressMatcher(['192.168.50.0/24']);

    expect(onlyOneSubnet('127.0.0.1')).toBe(true);
    expect(onlyOneSubnet('::1')).toBe(true);
    expect(onlyOneSubnet('192.168.1.20')).toBe(false);
  });

  it('accepts single addresses without a prefix', () => {
    expect(createAddressMatcher(['100.100.1.1'])('100.100.1.1')).toBe(true);
  });
});

describe('assertValidNetworks', () => {
  it.each(['192.168.1.0/33', 'fe80::/129', 'lan', '10.0.0.0/8/1', '10.0.0.0/x'])(
    'rejects %s',
    (cidr) => {
      expect(() => assertValidNetworks([cidr])).toThrow(/not a valid/);
    },
  );
});
