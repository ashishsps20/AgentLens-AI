import { Resolver } from 'node:dns/promises';
import https from 'node:https';
import { BlockList, isIPv4 } from 'node:net';
import { checkServerIdentity } from 'node:tls';
import { endpointTemplate } from './definition.js';
import { ToolExecutionError } from './execution-error.js';

const blockedIPv4 = new BlockList();
// Special-purpose IPv4 ranges, multicast, and the Azure platform virtual IP.
for (const [address, prefix] of [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8],
  ['168.63.129.16', 32], ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24],
  ['192.0.2.0', 24], ['192.31.196.0', 24], ['192.52.193.0', 24], ['192.88.99.0', 24],
  ['192.168.0.0', 16], ['192.175.48.0', 24], ['198.18.0.0', 15], ['198.51.100.0', 24],
  ['203.0.113.0', 24], ['224.0.0.0', 4], ['240.0.0.0', 4],
]) blockedIPv4.addSubnet(address, prefix);

function endpointNotAllowed() {
  return new ToolExecutionError('HTTP_ENDPOINT_NOT_ALLOWED', 'HTTP destination is not approved.');
}

export function isApprovedHttpEndpoint(httpConfig, approvedEndpoints) {
  const { endpoint, method } = httpConfig ?? {};
  if (method !== 'GET' || !endpointTemplate.safeParse(endpoint).success || !approvedEndpoints.includes(endpoint)) return false;

  const { hostname } = new URL(endpoint);
  return !/(?:^|\.)(?:localhost|local|internal)$/.test(hostname) && !/(?:^|\.)home\.arpa$/.test(hostname);
}

export function buildHttpRequest(httpConfig, args, approvedEndpoints) {
  if (!isApprovedHttpEndpoint(httpConfig, approvedEndpoints)) throw endpointNotAllowed();
  const { endpoint, path, query } = httpConfig;
  const parsedTemplate = new URL(endpoint);
  const pathname = parsedTemplate.pathname.replace(/%7B([^/%]+)%7D|\{([^/{}]+)\}/g, (_match, encoded, literal) => {
    const placeholder = encoded ?? literal;
    if (!path || !Object.hasOwn(path, placeholder) || !Object.hasOwn(args, path[placeholder])) {
      throw endpointNotAllowed();
    }
    const value = String(args[path[placeholder]]);
    if (!/^[A-Za-z0-9._~ -]+$/.test(value) || value === '.' || value === '..') {
      throw new ToolExecutionError('INVALID_ARGUMENTS', 'A path argument is not a safe URL segment.');
    }
    return encodeURIComponent(value);
  });
  const url = new URL(parsedTemplate.origin + pathname);
  if (url.origin !== parsedTemplate.origin || url.pathname !== pathname || url.protocol !== 'https:'
      || url.username || url.password || url.port) {
    throw endpointNotAllowed();
  }

  for (const [key, argument] of Object.entries(query ?? {})) {
    if (Object.hasOwn(args, argument)) url.searchParams.append(key, String(args[argument]));
  }
  return url;
}

async function resolveAddresses(hostname, signal) {
  const resolver = new Resolver();
  const cancel = () => resolver.cancel();
  signal.throwIfAborted();
  signal.addEventListener('abort', cancel, { once: true });
  try {
    return await resolver.resolve4(hostname);
  } finally {
    signal.removeEventListener('abort', cancel);
  }
}

export function requestPinned(url, address, signal) {
  return new Promise((resolve, reject) => {
    const request = https.request({
      // A literal address prevents a second DNS lookup. Verify TLS against the approved name.
      hostname: address,
      servername: url.hostname,
      checkServerIdentity: (_hostname, certificate) => checkServerIdentity(url.hostname, certificate),
      port: 443,
      path: url.pathname + url.search,
      method: 'GET',
      headers: { Host: url.hostname, Accept: 'application/json', 'Accept-Encoding': 'identity' },
      rejectUnauthorized: true,
      agent: false,
      signal,
      maxHeaderSize: 16 * 1024,
    }, resolve);
    request.once('error', reject);
    request.end();
  });
}

export async function executeHttpRequest(url, { signal, maxBytes }, {
  resolve = resolveAddresses,
  request = requestPinned,
} = {}) {
  try {
    const addresses = await resolve(url.hostname, signal);
    signal.throwIfAborted();
    if (!addresses.length || addresses.some((address) => !isIPv4(address) || blockedIPv4.check(address))) {
      throw endpointNotAllowed();
    }

    const response = await request(url, addresses[0], signal);
    if (response.statusCode < 200 || response.statusCode >= 300 || !response.statusCode) {
      response.destroy();
      throw new ToolExecutionError('HTTP_EXTERNAL_FAILURE', 'External endpoint returned a non-success status.');
    }
    if (Number(response.headers['content-length']) > maxBytes) {
      response.destroy();
      throw new ToolExecutionError('TOOL_RESULT_TOO_LARGE', 'Tool result exceeds the byte limit.');
    }

    const chunks = [];
    let bytes = 0;
    for await (const chunk of response) {
      bytes += chunk.length;
      if (bytes > maxBytes) {
        response.destroy();
        throw new ToolExecutionError('TOOL_RESULT_TOO_LARGE', 'Tool result exceeds the byte limit.');
      }
      chunks.push(chunk);
    }
    signal.throwIfAborted();

    try {
      return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks)));
    } catch {
      throw new ToolExecutionError('HTTP_INVALID_RESPONSE', 'External endpoint did not return valid JSON.');
    }
  } catch (error) {
    if (signal.aborted) {
      const timeout = signal.reason?.name === 'TimeoutError';
      throw new ToolExecutionError(timeout ? 'TOOL_TIMEOUT' : 'TOOL_CANCELLED',
        timeout ? 'Tool execution timed out.' : 'Tool execution was cancelled.');
    }
    if (error instanceof ToolExecutionError) throw error;
    throw new ToolExecutionError('HTTP_EXTERNAL_FAILURE', 'External HTTPS request failed.');
  }
}
