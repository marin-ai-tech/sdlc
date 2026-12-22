import { promises as dns } from 'node:dns';
import { isIP } from 'node:net';
import { SdlcError } from '../core/errors.js';
function privateAddress(address) {
    if (isIP(address) === 4) {
        const [a, b] = address.split('.').map(Number);
        return a === 127 || a === 10 || (a === 172 && b >= 16 && b <= 31) ||
            (a === 192 && b === 168);
    }
    const lower = address.toLowerCase();
    if (lower === '::1')
        return true;
    if (lower.startsWith('::ffff:'))
        return privateAddress(lower.slice(7));
    const first = parseInt(lower.split(':')[0], 16);
    return first >= 0xfc00 && first <= 0xfdff;
}
/** Pin a request to one of the addresses checked here, including after DNS resolution. */
export async function checkedAddress(value, deadlineMs) {
    let url;
    try {
        url = new URL(value);
    }
    catch {
        throw new SdlcError('a2a_card_address', { key: 'error.a2a_card_address' });
    }
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || !url.hostname) {
        throw new SdlcError('a2a_card_address', { key: 'error.a2a_card_address' });
    }
    const host = url.hostname.replace(/^\[|\]$/g, '');
    let addresses;
    let timer;
    let timedOut = false;
    try {
        addresses = await Promise.race([
            dns.lookup(host, { all: true }),
            new Promise((_, reject) => {
                timer = setTimeout(() => {
                    timedOut = true;
                    reject(new Error('deadline'));
                }, deadlineMs);
            }),
        ]);
    }
    catch {
        if (timedOut)
            throw new SdlcError('a2a_timeout', { key: 'error.a2a_timeout' });
        throw new SdlcError('a2a_card_address', { key: 'error.a2a_card_address' });
    }
    finally {
        if (timer)
            clearTimeout(timer);
    }
    if (addresses.length === 0 ||
        (url.protocol === 'http:' && addresses.some((item) => !privateAddress(item.address)))) {
        throw new SdlcError('a2a_card_address', { key: 'error.a2a_card_address' });
    }
    return { url, address: addresses[0].address, family: addresses[0].family };
}
