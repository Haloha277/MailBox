import express from 'express';
import {mcpOAuthRouter} from './mcp/mcpAuth.ts';
import {mcpRouter} from './mcp/mcpServer.ts';
import {authRouter} from './routes/authRoutes.ts';
import {gmailRouter} from './routes/gmailRoutes.ts';
import {createRateLimiter, verifyCsrfAndOrigin} from './security/validation.ts';

const CAPACITOR_ORIGINS = new Set([
  'capacitor://localhost',
  'ionic://localhost',
  'http://localhost',
  'https://localhost',
]);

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

  // CORS: permissive Bearer/discovery CORS on /mcp, /.well-known/*, /oauth/*; strict CORS on /api/*
  app.use((req, res, next) => {
    const origin = req.headers.origin;
    const isMcpOrOAuth =
      req.path === '/mcp' ||
      req.path.startsWith('/mcp/') ||
      req.path.startsWith('/.well-known/') ||
      req.path.startsWith('/oauth/');

    if (isMcpOrOAuth) {
      if (origin) {
        res.setHeader('Access-Control-Allow-Origin', origin);
        res.setHeader('Vary', 'Origin');
      } else {
        res.setHeader('Access-Control-Allow-Origin', '*');
      }
      res.setHeader(
        'Access-Control-Allow-Headers',
        'Authorization, Content-Type, Accept, Mcp-Session-Id, Last-Event-ID, MCP-Protocol-Version',
      );
      res.setHeader(
        'Access-Control-Expose-Headers',
        'Mcp-Session-Id, WWW-Authenticate',
      );
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, DELETE, OPTIONS');
      if (req.method === 'OPTIONS') {
        res.status(204).end();
        return;
      }
      next();
      return;
    }

    const allowedOrigins = [process.env.FRONTEND_URL, process.env.APP_URL].filter(
      (v): v is string => Boolean(v && v.trim()),
    );
    const reqHost = req.headers['x-forwarded-host'] || req.headers.host;
    let isAllowed = false;
    if (origin) {
      if (CAPACITOR_ORIGINS.has(origin)) {
        isAllowed = true;
      } else {
        try {
          const originUrl = new URL(origin);
          if (
            originUrl.host === reqHost ||
            allowedOrigins.some((a) => new URL(a).origin === origin)
          ) {
            isAllowed = true;
          }
        } catch {
          isAllowed = false;
        }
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
    res.json({status: 'ok', service: 'MailBox API', mcpEndpoint: '/mcp', timestamp: Date.now()});
  });

  // Remote MCP OAuth discovery + Streamable HTTP transport endpoint (/mcp)
  app.use(mcpOAuthRouter);
  app.use('/mcp', mcpRouter);

  app.use('/api', apiRateLimiter, verifyCsrfAndOrigin);
  app.use('/api/auth', authRouter);
  app.use('/api/gmail', gmailRouter);

  app.use('/api', (_req, res) => {
    res.status(404).json({error: 'API endpoint not found.', code: 'NOT_FOUND'});
  });

  return app;
}
