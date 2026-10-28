import { BlockList, isIP } from 'node:net';

const LOOPBACK = ['127.0.0.0/8', '::1/128'];

function family(address: string): 'ipv4' | 'ipv6' | undefined {
  switch (isIP(address)) {
    case 4:
      return 'ipv4';
    case 6:
      return 'ipv6';
    default:
      return undefined;
  }
}

function addNetwork(list: BlockList, cidr: string): void {
  const [address = '', prefixText, extra] = cidr.split('/');
  const type = family(address);
  const maxPrefix = type === 'ipv4' ? 32 : 128;
  const prefix = prefixText === undefined ? maxPrefix : Number(prefixText);
  if (
    !type ||
    extra !== undefined ||
    !Number.isInteger(prefix) ||
    prefix < 0 ||
    prefix > maxPrefix
  ) {
    throw new Error(`"${cidr}" is not a valid IPv4 or IPv6 network in CIDR notation`);
  }
  list.addSubnet(address, prefix, type);
}

/** Throws with a readable message when any entry is not an IP address or CIDR network. */
export function assertValidNetworks(cidrs: readonly string[]): void {
  const list = new BlockList();
  for (const cidr of cidrs) addNetwork(list, cidr);
}

/**
 * Returns a predicate that accepts addresses inside the given networks or the loopback range.
 * IPv4-mapped IPv6 addresses (`::ffff:192.168.1.5`) match their IPv4 network.
 */
export function createAddressMatcher(
  cidrs: readonly string[],
): (address: string | undefined) => boolean {
  const allowed = new BlockList();
  for (const cidr of [...LOOPBACK, ...cidrs]) addNetwork(allowed, cidr);
  return (address) => {
    // Link-local IPv6 peers can carry a zone suffix (`fe80::1%eth0`) that BlockList rejects.
    const bare = address?.split('%')[0];
    if (!bare) return false;
    const type = family(bare);
    return type !== undefined && allowed.check(bare, type);
  };
}
