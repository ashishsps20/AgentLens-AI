import { EventEmitter } from 'node:events';
import https from 'node:https';
import { Readable } from 'node:stream';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { buildHttpRequest, executeHttpRequest, requestPinned } from './http-executor.js';

const endpoint = 'https://api.example.com/items/{id}';
const mappings = { endpoint, method: 'GET', path: { id: 'item' }, query: { filter: 'search' } };
const url = new URL('https://api.example.com/items/a');
const budget = () => ({ signal: new AbortController().signal, maxBytes: 40 });
const publicIP = '93.184.215.14';

function response(statusCode, chunks = [], headers = {}) {
  return Object.assign(Readable.from(chunks.map((chunk) => Buffer.from(chunk))), { statusCode, headers });
}

afterEach(() => vi.restoreAllMocks());

describe('HTTP request policy', () => {
  it('encodes safe path values and query delimiters independently', () => {
    const result = buildHttpRequest(mappings, { item: 'a b', search: 'x&admin=true#fragment' }, [endpoint]);
    expect(result.href).toBe('https://api.example.com/items/a%20b?filter=x%26admin%3Dtrue%23fragment');
  });

  it.each(['https://other.example.com/items/{id}', 'https://api.example.com/private/{id}'])(
    'rejects unapproved templates %s', (candidate) => {
      expect(() => buildHttpRequest({ ...mappings, endpoint: candidate }, { item: 'a' }, [endpoint]))
        .toThrow(expect.objectContaining({ code: 'HTTP_ENDPOINT_NOT_ALLOWED' }));
    },
  );

  it.each([
    'http://api.example.com/items/{id}', 'https://user:pass@api.example.com/items/{id}',
    'https://api.example.com:444/items/{id}', 'https://api.localhost/items/{id}',
  ])('rejects unsafe templates even if supplied as approved %s', (candidate) => {
    expect(() => buildHttpRequest({ ...mappings, endpoint: candidate }, { item: 'a' }, [candidate]))
      .toThrow(expect.objectContaining({ code: 'HTTP_ENDPOINT_NOT_ALLOWED' }));
  });

  it.each(['..', '%2e%2e', 'a/b', 'a\\b', 'a?x', 'a#x'])('rejects unsafe path values %s', (item) => {
    expect(() => buildHttpRequest(mappings, { item }, [endpoint]))
      .toThrow(expect.objectContaining({ code: 'INVALID_ARGUMENTS' }));
  });

  it.each([
    '127.0.0.1', '10.1.0.1', '100.100.100.200', '172.16.0.1', '192.168.1.1',
    '169.254.169.254', '168.63.129.16', '198.51.100.10', '224.0.0.10', '::1',
    '::ffff:127.0.0.1', 'fc00::1', 'fe80::1', '2606:4700::1111',
  ])('rejects DNS responses containing a blocked or unsupported address %s', async (address) => {
    const request = vi.fn();
    await expect(executeHttpRequest(url, budget(), { resolve: async () => [publicIP, address], request }))
      .rejects.toMatchObject({ code: 'HTTP_ENDPOINT_NOT_ALLOWED' });
    expect(request).not.toHaveBeenCalled();
  });

  it('passes only the resolved, validated address to the transport and resolves once', async () => {
    const resolve = vi.fn().mockResolvedValueOnce([publicIP]).mockResolvedValueOnce(['127.0.0.1']);
    const request = vi.fn().mockResolvedValue(response(200, ['{"ok":', 'true}']));
    const settings = budget();
    await expect(executeHttpRequest(url, settings, { resolve, request })).resolves.toEqual({ ok: true });
    expect(resolve).toHaveBeenCalledExactlyOnceWith(url.hostname, settings.signal);
    expect(request).toHaveBeenCalledExactlyOnceWith(url, publicIP, settings.signal);
  });

  it('dials a literal IP and retains verified TLS identity and Host for the approved name', async () => {
    const stub = Object.assign(new EventEmitter(), { end: vi.fn() });
    const request = vi.spyOn(https, 'request').mockImplementation((_options, callback) => {
      callback(response(200));
      return stub;
    });
    const signal = budget().signal;
    await requestPinned(url, publicIP, signal);
    const options = request.mock.calls[0][0];
    expect(options).toMatchObject({
      hostname: publicIP, port: 443, servername: url.hostname, rejectUnauthorized: true,
      headers: { Host: url.hostname, Accept: 'application/json', 'Accept-Encoding': 'identity' },
      method: 'GET', agent: false, signal,
    });
    expect(options.checkServerIdentity(publicIP, { subjectaltname: 'DNS:api.example.com' })).toBeUndefined();
    expect(options.checkServerIdentity(publicIP, { subjectaltname: 'DNS:unapproved.example.com' }))
      .toMatchObject({ code: 'ERR_TLS_CERT_ALTNAME_INVALID' });
    expect(stub.end).toHaveBeenCalledOnce();
  });
});

describe('HTTP failures and resource limits', () => {
  function transport(request) {
    return { resolve: async () => [publicIP], request };
  }

  it.each([302, 307, 404, 500])('rejects HTTP %s without following or retrying it', async (statusCode) => {
    const result = response(statusCode, ['private upstream body'], { location: 'https://other.example.com/' });
    const request = vi.fn().mockResolvedValue(result);
    await expect(executeHttpRequest(url, budget(), transport(request))).rejects.toMatchObject({
      code: 'HTTP_EXTERNAL_FAILURE', message: 'External endpoint returned a non-success status.',
    });
    expect(request).toHaveBeenCalledOnce();
    expect(result.destroyed).toBe(true);
  });

  it('sanitizes transport failures', async () => {
    const request = vi.fn().mockRejectedValue(new Error('sensitive details'));
    await expect(executeHttpRequest(url, budget(), transport(request))).rejects.toMatchObject({
      code: 'HTTP_EXTERNAL_FAILURE', message: 'External HTTPS request failed.',
    });
    expect(request).toHaveBeenCalledOnce();
  });

  it('rejects invalid JSON or malformed UTF-8', async () => {
    for (const data of ['<html>Not JSON</html>', Buffer.from([34, 255, 34])]) {
      const request = async () => response(200, [data]);
      await expect(executeHttpRequest(url, budget(), transport(request)))
        .rejects.toMatchObject({ code: 'HTTP_INVALID_RESPONSE' });
    }
  });

  it.each([
    [[], { 'content-length': '100' }],
    [['x'.repeat(30), 'x'.repeat(20)], {}],
  ])('bounds both declared and streamed response size', async (chunks, headers) => {
    const result = response(200, chunks, headers);
    await expect(executeHttpRequest(url, budget(), transport(async () => result)))
      .rejects.toMatchObject({ code: 'TOOL_RESULT_TOO_LARGE' });
    expect(result.destroyed).toBe(true);
  });

  it('cancels a live request when the deadline expires', async () => {
    const controller = new AbortController();
    const request = vi.fn((_url, _address, signal) => new Promise((_resolve, reject) => {
      signal.addEventListener('abort', () => reject(signal.reason), { once: true });
      controller.abort(new DOMException('Deadline', 'TimeoutError'));
    }));
    await expect(executeHttpRequest(url, { ...budget(), signal: controller.signal }, transport(request)))
      .rejects.toMatchObject({ code: 'TOOL_TIMEOUT' });
    expect(request).toHaveBeenCalledOnce();
  });

  it('never opens a connection if cancellation occurs during DNS resolution', async () => {
    const controller = new AbortController();
    const request = vi.fn();
    const resolve = async () => {
      controller.abort();
      return [publicIP];
    };
    await expect(executeHttpRequest(url, { ...budget(), signal: controller.signal }, { resolve, request }))
      .rejects.toMatchObject({ code: 'TOOL_CANCELLED' });
    expect(request).not.toHaveBeenCalled();
  });
});
