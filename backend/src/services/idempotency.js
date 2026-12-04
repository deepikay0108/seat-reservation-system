function extractIdempotencyKey(req) {
  const raw = req.headers['idempotency-key'] ?? req.body?.idempotency_key;
  if (raw === undefined || raw === null || raw === '') {
    return { key: null, error: null };
  }
  if (typeof raw !== 'string') {
    return { key: null, error: 'idempotency_key must be a string.' };
  }
  const trimmed = raw.trim();
  if (!trimmed) {
    return { key: null, error: null };
  }
  if (trimmed.length > 255) {
    return { key: null, error: 'idempotency_key must be at most 255 characters.' };
  }
  return { key: trimmed, error: null };
}

async function lockAndFindIdempotentResponse(client, userId, scope, idempotencyKey) {
  await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [
    `${userId}:${scope}:${idempotencyKey}`,
  ]);

  const existing = await client.query(
    `SELECT status_code, response_body
     FROM idempotency_records
     WHERE user_id = $1 AND scope = $2 AND idempotency_key = $3`,
    [userId, scope, idempotencyKey]
  );

  if (existing.rowCount === 0) {
    return null;
  }

  return {
    statusCode: existing.rows[0].status_code,
    responseBody: existing.rows[0].response_body,
  };
}

async function saveIdempotentResponse(
  client,
  userId,
  scope,
  idempotencyKey,
  statusCode,
  responseBody
) {
  await client.query(
    `INSERT INTO idempotency_records (user_id, scope, idempotency_key, status_code, response_body)
     VALUES ($1, $2, $3, $4, $5::jsonb)
     ON CONFLICT (user_id, scope, idempotency_key) DO NOTHING`,
    [userId, scope, idempotencyKey, statusCode, JSON.stringify(responseBody)]
  );
}

module.exports = {
  extractIdempotencyKey,
  lockAndFindIdempotentResponse,
  saveIdempotentResponse,
};
