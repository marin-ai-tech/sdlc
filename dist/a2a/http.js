import * as http from 'node:http';
import * as https from 'node:https';
import { SdlcError } from '../core/errors.js';
import { checkedAddress } from './address.js';
/** No upstream text or Node error leaves this boundary: both may echo Authorization. */
export async function requestBytes(url, method, cap, timeoutMs, headers = {}, body) {
    const started = Date.now();
    const target = await checkedAddress(url, timeoutMs);
    const remaining = timeoutMs - (Date.now() - started);
    if (remaining <= 0)
        throw new SdlcError('a2a_timeout', { key: 'error.a2a_timeout' });
    const transport = target.url.protocol === 'https:' ? https : http;
    const pinned = new URL(target.url);
    pinned.hostname = target.family === 6 ? `[${target.address}]` : target.address;
    try {
        return await new Promise((resolve, reject) => {
            let settled = false;
            const finish = (error, data) => {
                if (settled)
                    return;
                settled = true;
                clearTimeout(timer);
                if (error)
                    reject(error);
                else
                    resolve(data);
            };
            const req = transport.request(pinned, {
                method,
                headers: { ...headers, host: target.url.host },
                servername: target.url.hostname.replace(/^\[|\]$/g, ''),
            }, (res) => {
                if ((res.statusCode ?? 0) >= 300 && (res.statusCode ?? 0) < 400) {
                    req.destroy();
                    finish(new SdlcError('a2a_redirect', { key: 'error.a2a_redirect' }));
                    return;
                }
                if (res.statusCode !== 200) {
                    req.destroy();
                    finish(new SdlcError('a2a_http_error', { key: 'error.a2a_http_error' }));
                    return;
                }
                const chunks = [];
                let bytes = 0;
                res.on('data', (part) => {
                    bytes += part.length;
                    if (bytes > cap) {
                        req.destroy();
                        const code = method === 'GET' ? 'a2a_card_too_large' : 'a2a_answer_too_large';
                        finish(new SdlcError(code, { key: `error.${code}` }));
                        return;
                    }
                    chunks.push(part);
                });
                res.on('end', () => finish(undefined, Buffer.concat(chunks)));
                res.on('error', () => finish(new SdlcError('a2a_http_error', { key: 'error.a2a_http_error' })));
            });
            const timer = setTimeout(() => {
                req.destroy();
                finish(new SdlcError('a2a_timeout', { key: 'error.a2a_timeout' }));
            }, remaining);
            req.on('error', () => finish(new SdlcError('a2a_http_error', { key: 'error.a2a_http_error' })));
            req.end(body);
        });
    }
    catch (error) {
        if (error instanceof SdlcError)
            throw error;
        throw new SdlcError('a2a_http_error', { key: 'error.a2a_http_error' });
    }
}
