/**
 * JSON response helper
 */
export function json(data: unknown, status = 200, headers?: Record<string, string>): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      ...headers,
    },
  });
}

/**
 * Error response helper
 */
export function errorResponse(message: string, status = 400): Response {
  return json({ error: message }, status);
}

/**
 * Not found response
 */
export function notFound(message = 'Not Found'): Response {
  return errorResponse(message, 404);
}
