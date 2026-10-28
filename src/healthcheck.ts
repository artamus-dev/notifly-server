import { request as httpRequest } from 'node:http';
import { request as httpsRequest } from 'node:https';
import { loadAppConfig } from './config/app.config.js';

// Container HEALTHCHECK: `node dist/healthcheck.js`. Exits 0 when /api/health returns 200.
const config = loadAppConfig();
const wildcard = !config.host || config.host === '0.0.0.0' || config.host === '::';
const request = config.tls ? httpsRequest : httpRequest;

const req = request(
  {
    host: wildcard ? '127.0.0.1' : config.host,
    port: config.port,
    path: '/api/health',
    timeout: 4000,
    // Loopback probe of our own server; a self-signed certificate is expected.
    rejectUnauthorized: false,
  },
  (res) => {
    res.resume();
    process.exit(res.statusCode === 200 ? 0 : 1);
  },
);
req.on('timeout', () => req.destroy(new Error('timed out')));
req.on('error', (error) => {
  console.error(`Health check failed: ${error.message}`);
  process.exit(1);
});
req.end();
