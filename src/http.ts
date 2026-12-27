/**
 * HTTP Client Module
 *
 * Provides a fetch-based HTTP client with error handling.
 */

import {
  ApiError,
  AuthenticationError,
  AuthorizationError,
  NotFoundError,
  RateLimitError,
  ValidationError,
} from './errors.js';
import { type UploadFile, createMultipartStream } from './upload.js';
import { type Shape, toWire, fromWire } from './wire.js';

// ---- Key transformation utilities ----
// The API uses snake_case but TypeScript types use camelCase. Generated
// resources pass a schema shape (see wire.ts) so only declared properties are
// renamed; the blind recursive rename below is a fallback for calls without one.

function snakeToCamel(str: string): string {
  return str.replace(/_([a-z0-9])/g, (_, c) => c.toUpperCase());
}

function camelToSnake(str: string): string {
  return str.replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`);
}

function transformKeys(obj: unknown, transform: (key: string) => string): unknown {
  if (Array.isArray(obj)) {
    return obj.map((item) => transformKeys(item, transform));
  }
  if (obj !== null && typeof obj === 'object' && !(obj instanceof Date)) {
    const result: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(obj as Record<string, unknown>)) {
      result[transform(key)] = transformKeys(value, transform);
    }
    return result;
  }
  return obj;
}

export { warnDeprecated } from './deprecation.js';

/** A query parameter value: lists repeat the key, dates are sent as ISO 8601. */
export type QueryValue = string | number | boolean | Date;
export type QueryParams = Record<string, QueryValue | readonly QueryValue[] | null | undefined>;

function queryString(value: QueryValue): string {
  return value instanceof Date ? value.toISOString() : String(value);
}

export interface HttpClientOptions {
  /** Base URL for API requests */
  baseUrl?: string;
  /** Default headers to include in all requests */
  headers?: Record<string, string>;
  /** Request timeout in milliseconds */
  timeout?: number;
  /** Custom fetch implementation */
  fetch?: typeof fetch;
}

export interface RequestOptions {
  /** HTTP method */
  method?: string;
  /** Request headers */
  headers?: Record<string, string>;
  /** Query parameters */
  params?: QueryParams;
  /** Request body (will be JSON stringified) */
  body?: unknown;
  /** Form data to send as application/x-www-form-urlencoded (mutually exclusive with body) */
  formData?: Record<string, string>;
  /** Whether to return the raw response for streaming */
  stream?: boolean;
  /** Request timeout in milliseconds */
  timeout?: number;
  /** Schema shape of the body, for camelCase → snake_case conversion */
  bodyShape?: Shape;
  /** Schema shape of the JSON response, for snake_case → camelCase conversion */
  responseShape?: Shape;
}

function encodeBody(body: unknown, shape: Shape | undefined): unknown {
  return shape === undefined ? transformKeys(body, camelToSnake) : toWire(body, shape);
}

function decodeBody(data: unknown, shape: Shape | undefined): unknown {
  return shape === undefined ? transformKeys(data, snakeToCamel) : fromWire(data, shape);
}

export class HttpClient {
  private readonly baseUrl: string;
  private readonly defaultHeaders: Record<string, string>;
  private readonly timeout: number;
  private readonly fetchFn: typeof fetch;

  constructor(options: HttpClientOptions & { _sdkUserAgent?: string } = {}) {
    this.baseUrl = (options.baseUrl ?? '').replace(/\/$/, '');
    this.defaultHeaders = {
      'Content-Type': 'application/json',
      ...(options._sdkUserAgent ? { 'User-Agent': options._sdkUserAgent } : {}),
      ...options.headers,
    };
    this.timeout = options.timeout ?? 30000;
    this.fetchFn = options.fetch ?? fetch;
  }

  async request<T = unknown>(path: string, options: RequestOptions = {}): Promise<T> {
    const url = this.buildUrl(path, options.params);
    const headers = { ...this.defaultHeaders, ...options.headers };

    const controller = new AbortController();
    const timeoutId = setTimeout(
      () => controller.abort(),
      options.timeout ?? this.timeout
    );

    try {
      const requestInit: RequestInit = {
        method: options.method ?? 'GET',
        headers,
        signal: controller.signal,
      };
      if (options.formData !== undefined) {
        requestInit.body = new URLSearchParams(options.formData).toString();
        (requestInit.headers as Record<string, string>)['Content-Type'] = 'application/x-www-form-urlencoded';
      } else if (options.body !== undefined) {
        requestInit.body = JSON.stringify(encodeBody(options.body, options.bodyShape));
      }
      const response = await this.fetchFn(url, requestInit);

      clearTimeout(timeoutId);

      if (options.stream) {
        if (!response.ok) {
          await this.handleErrorResponse(response);
        }
        return response as unknown as T;
      }

      if (!response.ok) {
        await this.handleErrorResponse(response);
      }

      if (response.status === 204) {
        return undefined as T;
      }

      const contentType = response.headers.get('content-type');
      if (contentType?.includes('application/json')) {
        const data = await response.json();
        return decodeBody(data, options.responseShape) as T;
      }

      // Return plain text for non-JSON responses (e.g., markdown)
      const text = await response.text();
      if (text) return text as unknown as T;

      return undefined as unknown as T;
    } catch (error) {
      clearTimeout(timeoutId);

      if (error instanceof ApiError) {
        throw error;
      }

      if (error instanceof Error) {
        if (error.name === 'AbortError') {
          throw new ApiError('Request timeout', 0, { message: 'Request timed out' });
        }
        throw new ApiError(error.message, 0, { message: error.message });
      }

      throw new ApiError('Unknown error', 0, {});
    }
  }

  async upload<T = unknown>(
    path: string,
    files: UploadFile[],
    options: RequestOptions & { formFields?: Record<string, unknown> } = {},
  ): Promise<T> {
    const url = this.buildUrl(path, options.params);
    const { body, contentType } = createMultipartStream(files, options.formFields);

    const { 'Content-Type': _, ...baseHeaders } = this.defaultHeaders;
    const headers = { ...baseHeaders, ...options.headers, 'Content-Type': contentType };

    const controller = new AbortController();
    const timeoutId = setTimeout(
      () => controller.abort(),
      options.timeout ?? this.timeout,
    );

    try {
      const response = await this.fetchFn(url, {
        method: options.method ?? 'POST',
        headers,
        body,
        signal: controller.signal,
        // duplex is required for streaming request bodies in Node.js
        duplex: 'half' as never,
      });
      clearTimeout(timeoutId);

      // Streaming upload (multipart body + SSE response): return the raw Response
      // so the caller can consume it via streamSSE(), mirroring request().
      if (options.stream) {
        if (!response.ok) await this.handleErrorResponse(response);
        return response as unknown as T;
      }

      if (!response.ok) await this.handleErrorResponse(response);
      if (response.status === 204) return undefined as T;

      const ct = response.headers.get('content-type');
      if (ct?.includes('application/json')) {
        const data = await response.json();
        return decodeBody(data, options.responseShape) as T;
      }
      const text = await response.text();
      if (text) return text as unknown as T;
      return undefined as unknown as T;
    } catch (error) {
      clearTimeout(timeoutId);

      if (error instanceof ApiError) throw error;
      if (error instanceof Error) {
        if (error.name === 'AbortError')
          throw new ApiError('Request timeout', 0, { message: 'Request timed out' });
        throw new ApiError(error.message, 0, { message: error.message });
      }
      throw new ApiError('Unknown error', 0, {});
    }
  }

  private buildUrl(
    path: string,
    params?: QueryParams
  ): string {
    // Ensure base URL ends with / so relative paths append correctly.
    // new URL("/documents", "https://host/v2") would discard /v2,
    // but new URL("documents", "https://host/v2/") preserves it.
    const base = this.baseUrl.endsWith('/') ? this.baseUrl : this.baseUrl + '/';
    const relativePath = path.startsWith('/') ? path.slice(1) : path;
    const url = new URL(relativePath, base);

    if (params) {
      for (const [key, value] of Object.entries(params)) {
        if (value === undefined || value === null) continue;
        if (Array.isArray(value)) {
          // ?stage=a&stage=b — what FastAPI's List[str] = Query() reads
          for (const item of value as readonly QueryValue[]) {
            url.searchParams.append(key, queryString(item));
          }
        } else {
          url.searchParams.set(key, queryString(value as QueryValue));
        }
      }
    }

    return url.toString();
  }

  private async handleErrorResponse(response: Response): Promise<never> {
    let body: Record<string, unknown> = {};

    try {
      const contentType = response.headers.get('content-type');
      if (contentType?.includes('application/json')) {
        body = (await response.json()) as Record<string, unknown>;
      }
    } catch {
      // Ignore JSON parsing errors
    }

    const message = errorMessage(body) || `Request failed with status ${response.status}`;

    switch (response.status) {
      case 401:
        throw new AuthenticationError(message, body);
      case 403:
        throw new AuthorizationError(message, body);
      case 404:
        throw new NotFoundError(message, body);
      case 422:
        throw new ValidationError(message, body);
      case 429:
        const retryAfter = response.headers.get('retry-after');
        throw new RateLimitError(
          message,
          body,
          retryAfter ? parseInt(retryAfter, 10) : undefined
        );
      default:
        throw new ApiError(message, response.status, body);
    }
  }
}

/** The message from an error body: `message`, `error`, or FastAPI's `detail` (a string or a list of validation errors). */
function errorMessage(body: Record<string, unknown>): string {
  if (typeof body['message'] === 'string') return body['message'];
  if (typeof body['error'] === 'string') return body['error'];
  const detail = body['detail'];
  if (typeof detail === 'string') return detail;
  if (Array.isArray(detail)) {
    return detail
      .map((item) => {
        if (item === null || typeof item !== 'object') return String(item);
        const { loc, msg } = item as { loc?: unknown[]; msg?: string };
        const where = Array.isArray(loc) ? loc.map(String).join('.') : '';
        return where ? `${where}: ${msg ?? ''}` : (msg ?? '');
      })
      .join('; ');
  }
  return detail == null ? '' : JSON.stringify(detail);
}
