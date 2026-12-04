const express = require('express');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const { pool } = require('../config/db');
const { getJwtSecret } = require('../middleware/auth');

const router = express.Router();

function signToken(user) {
  return jwt.sign(
    {
      sub: user.id,
      email: user.email,
      name: user.name,
    },
    getJwtSecret(),
    { expiresIn: '7d' }
  );
}

function serializeUser(row) {
  return {
    id: row.id,
    name: row.name,
    email: row.email,
    auth_provider: row.auth_provider || 'local',
    avatar_url: row.avatar_url || null,
    created_at: row.created_at,
  };
}

router.get('/config', (req, res) => {
  const googleClientId = process.env.GOOGLE_CLIENT_ID ? process.env.GOOGLE_CLIENT_ID.trim() : null;
  const googleDemoAllowed = googleClientId
    ? process.env.ALLOW_DEMO_GOOGLE_AUTH === 'true'
    : process.env.ALLOW_DEMO_GOOGLE_AUTH !== 'false';

  return res.status(200).json({
    googleClientId,
    googleEnabled: Boolean(googleClientId),
    googleDemoAllowed,
  });
});

router.post('/signup', async (req, res, next) => {
  try {
    const name = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
    const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
    const password = typeof req.body?.password === 'string' ? req.body.password : '';

    if (!name || name.length < 2) {
      return res.status(400).json({ error: 'Name must be at least 2 characters long.' });
    }
    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return res.status(400).json({ error: 'A valid email address is required.' });
    }
    if (!password || password.length < 6) {
      return res.status(400).json({ error: 'Password must be at least 6 characters long.' });
    }

    const passwordHash = await bcrypt.hash(password, 10);

    const result = await pool.query(
      `INSERT INTO users (name, email, password_hash, auth_provider)
       VALUES ($1, $2, $3, 'local')
       RETURNING id, name, email, auth_provider, avatar_url, created_at`,
      [name, email, passwordHash]
    );

    const user = serializeUser(result.rows[0]);
    const token = signToken(user);

    return res.status(201).json({ token, user });
  } catch (err) {
    if (err.code === '23505') {
      return res.status(409).json({ error: 'An account with this email already exists.' });
    }
    return next(err);
  }
});

router.post('/login', async (req, res, next) => {
  try {
    const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
    const password = typeof req.body?.password === 'string' ? req.body.password : '';

    if (!email || !password) {
      return res.status(400).json({ error: 'Email and password are required.' });
    }

    const result = await pool.query(
      `SELECT id, name, email, password_hash, auth_provider, avatar_url, created_at
       FROM users
       WHERE email = $1`,
      [email]
    );

    const userRow = result.rows[0];
    if (!userRow) {
      return res.status(401).json({ error: 'Invalid email or password.' });
    }

    if (!userRow.password_hash) {
      return res.status(401).json({
        error: 'This account uses Google Sign-In. Please click "Sign in with Google".',
      });
    }

    const valid = await bcrypt.compare(password, userRow.password_hash);
    if (!valid) {
      return res.status(401).json({ error: 'Invalid email or password.' });
    }

    const user = serializeUser(userRow);
    const token = signToken(user);

    return res.status(200).json({ token, user });
  } catch (err) {
    return next(err);
  }
});

router.post('/google', async (req, res, next) => {
  try {
    const googleClientId = process.env.GOOGLE_CLIENT_ID
      ? process.env.GOOGLE_CLIENT_ID.trim()
      : null;
    const googleDemoAllowed = googleClientId
      ? process.env.ALLOW_DEMO_GOOGLE_AUTH === 'true'
      : process.env.ALLOW_DEMO_GOOGLE_AUTH !== 'false';

    const credential = typeof req.body?.credential === 'string' ? req.body.credential.trim() : '';
    const isDemo = req.body?.demo === true;

    let profile = null;
    let authMode = 'oauth';

    if (credential) {
      if (!googleClientId) {
        return res.status(400).json({
          error: 'Google OAuth credential provided, but GOOGLE_CLIENT_ID is not configured on the server.',
        });
      }

      const verifyRes = await fetch(
        `https://oauth2.googleapis.com/tokeninfo?id_token=${encodeURIComponent(credential)}`
      );
      if (!verifyRes.ok) {
        return res.status(401).json({ error: 'Invalid Google ID token.' });
      }
      const tokenInfo = await verifyRes.json();
      if (tokenInfo.aud !== googleClientId) {
        return res.status(401).json({ error: 'Google token audience mismatch.' });
      }
      if (tokenInfo.email_verified !== 'true' && tokenInfo.email_verified !== true) {
        return res.status(401).json({ error: 'Google account email is not verified.' });
      }
      if (!tokenInfo.email || !tokenInfo.sub) {
        return res.status(401).json({ error: 'Google token missing required profile fields.' });
      }

      profile = {
        email: String(tokenInfo.email).trim().toLowerCase(),
        name: String(tokenInfo.name || tokenInfo.email.split('@')[0]).trim(),
        googleSub: String(tokenInfo.sub),
        avatarUrl: tokenInfo.picture ? String(tokenInfo.picture) : null,
      };
    } else if (isDemo) {
      if (!googleDemoAllowed) {
        return res.status(403).json({
          error: 'Demo Google Sign-In is disabled because live Google OAuth is enforced.',
        });
      }
      const demoEmail =
        typeof req.body?.email === 'string' && req.body.email.trim()
          ? req.body.email.trim().toLowerCase()
          : 'demo.google@fairseat.app';
      const demoName =
        typeof req.body?.name === 'string' && req.body.name.trim()
          ? req.body.name.trim()
          : 'Google Demo User';

      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(demoEmail)) {
        return res.status(400).json({ error: 'Please provide a valid email for Google Sign-In.' });
      }

      authMode = 'demo';
      profile = {
        email: demoEmail,
        name: demoName,
        googleSub: `demo:${demoEmail}`,
        avatarUrl: null,
      };
    } else {
      return res.status(400).json({
        error: 'Provide a Google ID token (credential) or use demo Google Sign-In.',
      });
    }

    const existing = await pool.query(
      `SELECT id, name, email, auth_provider, google_sub, avatar_url, created_at
       FROM users
       WHERE google_sub = $1 OR email = $2
       LIMIT 1`,
      [profile.googleSub, profile.email]
    );

    let userRow;
    if (existing.rowCount > 0) {
      const updated = await pool.query(
        `UPDATE users
         SET name = COALESCE(NULLIF($1, ''), name),
             google_sub = COALESCE(google_sub, $2),
             avatar_url = COALESCE($3, avatar_url)
         WHERE id = $4
         RETURNING id, name, email, auth_provider, avatar_url, created_at`,
        [profile.name, profile.googleSub, profile.avatarUrl, existing.rows[0].id]
      );
      userRow = updated.rows[0];
    } else {
      const inserted = await pool.query(
        `INSERT INTO users (name, email, password_hash, auth_provider, google_sub, avatar_url)
         VALUES ($1, $2, NULL, 'google', $3, $4)
         RETURNING id, name, email, auth_provider, avatar_url, created_at`,
        [profile.name, profile.email, profile.googleSub, profile.avatarUrl]
      );
      userRow = inserted.rows[0];
    }

    const user = serializeUser(userRow);
    const token = signToken(user);

    return res.status(200).json({ token, user, mode: authMode });
  } catch (err) {
    return next(err);
  }
});

module.exports = router;
