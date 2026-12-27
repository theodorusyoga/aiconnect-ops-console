import express from 'express';
import { createApi } from './opsMcpServer.ts';

const port = Number(process.env.PORT ?? 4611);
const origin = process.env.PUBLIC_ORIGIN ?? `http://localhost:${port}`;
const app = createApi(origin);
app.use(express.static('dist', { dotfiles: 'deny', setHeaders(res) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'no-referrer');
} }));
app.listen(port, process.env.HOST ?? 'localhost', () => console.log('OpsPulse read-only at', origin));
