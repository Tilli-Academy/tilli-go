import 'dotenv/config';

interface WorkerConfig {
  redis: { host: string; port: number; password: string | undefined; tls: boolean };
  smtp: {
    host: string | undefined;
    port: number;
    user: string | undefined;
    pass: string | undefined;
  };
  email: {
    domain: string;
    fromAddress: string | null;
    fromName: string;
  };
  microsoft: {
    mailEnabled: boolean;
    clientId: string;
    clientSecret: string;
    tenantId: string;
    mailFrom: string;
  };
  alerts: {
    replyTo: string;
    releaseManager: string;
    allowedDomains: string[];
  };
  frontendUrl: string;
  ackTokenSecret: string;
  ackTokenExpiryMs: number;
}

const INSECURE_DEFAULTS = [
  'change-me-in-production',
  'dev-ack-secret-change-in-production',
];

const isProduction = process.env.NODE_ENV === 'production';

const ackTokenSecret =
  process.env.ACK_TOKEN_SECRET || 'dev-ack-secret-change-in-production';

if (isProduction) {
  if (!ackTokenSecret || INSECURE_DEFAULTS.includes(ackTokenSecret)) {
    throw new Error(
      'FATAL: ACK_TOKEN_SECRET is missing or using an insecure default. Set a strong secret in production.',
    );
  }
}

const config: WorkerConfig = {
  redis: {
    host: process.env.REDIS_HOST || 'localhost',
    port: parseInt(process.env.REDIS_PORT ?? '6379', 10),
    password: process.env.REDIS_PASSWORD || undefined,
    tls: process.env.REDIS_TLS === 'true' || !!process.env.REDIS_PASSWORD,
  },
  smtp: {
    host: process.env.SMTP_HOST,
    port: parseInt(process.env.SMTP_PORT ?? '587', 10),
    user: process.env.SMTP_USER,
    pass: process.env.SMTP_PASS,
  },
  email: {
    domain: process.env.EMAIL_DOMAIN || 'tilli.pro',
    fromAddress: process.env.EMAIL_FROM_ADDRESS || null,
    fromName: process.env.EMAIL_FROM_NAME || 'Greenlight',
  },
  microsoft: {
    mailEnabled: process.env.MICROSOFT_MAIL_ENABLED === 'true',
    clientId: process.env.MICROSOFT_MAIL_CLIENT_ID || process.env.MICROSOFT_CLIENT_ID || '',
    clientSecret: process.env.MICROSOFT_MAIL_CLIENT_SECRET || process.env.MICROSOFT_CLIENT_SECRET || '',
    tenantId: process.env.MICROSOFT_TENANT_ID || '',
    mailFrom: process.env.MICROSOFT_MAIL_FROM || '',
  },
  // Start-time alerts. The API shows these by reading what the worker publishes
  // (see services/mailSettings.ts), so they are defined only here.
  alerts: {
    replyTo: process.env.ALERT_REPLY_TO || `release-management@${process.env.EMAIL_DOMAIN || 'tilli.pro'}`,
    releaseManager:
      process.env.ALERT_RELEASE_MANAGER_EMAIL || `release-management@${process.env.EMAIL_DOMAIN || 'tilli.pro'}`,
    allowedDomains: (process.env.ALERT_ALLOWED_DOMAINS || process.env.EMAIL_DOMAIN || 'tilli.pro')
      .split(',')
      .map((d) => d.trim().toLowerCase())
      .filter(Boolean),
  },
  frontendUrl: process.env.FRONTEND_URL || 'http://localhost:3000',
  ackTokenSecret,
  ackTokenExpiryMs:
    parseInt(process.env.ACK_TOKEN_EXPIRY_MS ?? '0', 10) || 7 * 24 * 60 * 60 * 1000,
};

if (config.microsoft.mailEnabled) {
  const { tenantId, clientId, clientSecret, mailFrom } = config.microsoft;
  if (!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(tenantId) || !clientId || !clientSecret || !/^[^@\s]+@[^@\s]+$/.test(mailFrom)) {
    throw new Error('Graph mail needs a Microsoft tenant ID, mail application credentials and sender mailbox');
  }
}

export = config;
