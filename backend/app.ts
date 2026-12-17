import express from 'express';
import {authRouter} from './routes/authRoutes.ts';
import {gmailRouter} from './routes/gmailRoutes.ts';
import {createRateLimiter, verifyCsrfAndOrigin} from './security/validation.ts';

export function createBackendApp() {
  const app = express();
  app.set('trust proxy', 1);

  // Security headers without blocking AI Studio iframe embedding
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('X-XSS-Protection', '0');
    next();
  });

  // Strict CORS when FRONTEND_URL or APP_URL is configured (never wildcard '*' on authenticated endpoints)
  app.use((req, res, next) => {
    const origin = req.headers.origin;
    const allowedOrigins = [process.env.FRONTEND_URL, process.env.APP_URL].filter(
      (v): v is string => Boolean(v && v.trim()),
    );
    const reqHost = req.headers['x-forwarded-host'] || req.headers.host;
    let isAllowed = false;
    if (origin) {
      try {
        const originUrl = new URL(origin);
        if (originUrl.host === reqHost || allowedOrigins.some((a) => new URL(a).origin === origin)) {
          isAllowed = true;
        }
      } catch {
        isAllowed = false;
      }
    }
    if (origin && isAllowed) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
      res.setHeader('Access-Control-Allow-Credentials', 'true');
      res.setHeader(
        'Access-Control-Allow-Headers',
        'Authorization, Content-Type, X-Account-Email, X-Requested-With',
      );
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS');
    }
    if (req.method === 'OPTIONS') {
      res.status(204).end();
      return;
    }
    next();
  });

  app.use(express.json({limit: '28mb'}));

  const apiRateLimiter = createRateLimiter({
    windowMs: 60 * 1000,
    maxRequests: 180,
  });

  app.get('/api/health', (_req, res) => {
    res.json({status: 'ok', service: 'MailBox API', timestamp: Date.now()});
  });

  app.use('/api', apiRateLimiter, verifyCsrfAndOrigin);
  app.use('/api/auth', authRouter);
  app.use('/api/gmail', gmailRouter);

  app.use('/api', (_req, res) => {
    res.status(404).json({error: 'API endpoint not found.', code: 'NOT_FOUND'});
  });

  return app;
}
