
import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import pinoHttp from 'pino-http';
import pino from 'pino';
import pg from 'pg';
import Stripe from 'stripe';
import dotenv from 'dotenv';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.resolve(__dirname, '../../../.env') });

const stripe = new Stripe(process.env.STRIPE_SECRET_KEY);

const { Pool } = pg;

const logger = pino({
  level: process.env.LOG_LEVEL || 'info',
  base: { service: 'payment' },
});

const app = express();
const PORT = process.env.PORT || 9107;

const isDemoEnabled =
  process.env.NODE_ENV === 'development' &&
  process.env.DEMO_PAYMENTS_ENABLED === 'true';

const pool = new Pool({
  connectionString:
    process.env.DATABASE_URL ||
    'postgresql://skillfyme:skillfyme_secret@localhost:5432/skillfyme',
});

app.use(helmet());
app.use(cors());
app.use(express.json());
app.use(pinoHttp({ logger }));

// Initialize payment database schema
async function initSchema() {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS payments (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      user_id VARCHAR(100) NOT NULL,
      amount NUMERIC(10,2) NOT NULL,
      currency VARCHAR(10) DEFAULT 'USD',
      status VARCHAR(50) DEFAULT 'pending',
      provider VARCHAR(50) DEFAULT 'demo',
      provider_payment_id VARCHAR(255),
      items JSONB DEFAULT '[]',
      coupon_code VARCHAR(100),
      discount NUMERIC(10,2) DEFAULT 0,
      created_at TIMESTAMP DEFAULT NOW(),
      updated_at TIMESTAMP DEFAULT NOW()
    );

    CREATE INDEX IF NOT EXISTS idx_payments_user
    ON payments(user_id);
  `);
}

// Health check
app.get('/health', async (_req, res) => {
  try {
    await pool.query('SELECT 1');

    res.json({
      status: 'ok',
      service: 'payment',
      demoMode: isDemoEnabled,
    });
  } catch (err) {
    logger.error(err);
    res.status(503).json({
      status: 'error',
      service: 'payment',
    });
  }
});

// Create demo payment intent
app.post('/api/v1/payments/intent', async (req, res, next) => {
  try {
    if (!isDemoEnabled) {
      return res.status(503).json({
        error: 'Demo payments are disabled. Configure a real payment provider.',
      });
    }

    const {
      userId,
      amount,
      currency = 'USD',
      items = [],
      couponCode,
    } = req.body;

    const numericAmount = Number(amount);

    if (
      !userId ||
      !Number.isFinite(numericAmount) ||
      numericAmount <= 0 ||
      !Array.isArray(items)
    ) {
      return res.status(400).json({
        error: 'Valid userId, positive amount and items array are required',
      });
    }

    const providerPaymentId = `demo_${Date.now()}`;

    const { rows } = await pool.query(
      `INSERT INTO payments
       (user_id, amount, currency, status, provider,
        provider_payment_id, items, coupon_code)
       VALUES ($1,$2,$3,'pending','demo',$4,$5,$6)
       RETURNING id`,
      [
        userId,
        numericAmount,
        currency,
        providerPaymentId,
        JSON.stringify(items),
        couponCode || null,
      ]
    );

    res.status(201).json({
      paymentId: rows[0].id,
      provider: 'demo',
      demoMode: true,
      amount: numericAmount,
      currency,
    });
  } catch (err) {
    next(err);
  }
});

// Confirm demo payment
app.post('/api/v1/payments/:id/confirm', async (req, res, next) => {
  try {
    if (!isDemoEnabled) {
      return res.status(503).json({
        error: 'Demo payments are disabled',
      });
    }

    const { userId } = req.body;

    if (!userId) {
      return res.status(400).json({
        error: 'userId is required',
      });
    }

    const { rows } = await pool.query(
      `UPDATE payments
       SET status = 'completed',
           updated_at = NOW()
       WHERE id = $1
         AND user_id = $2
         AND provider = 'demo'
         AND status = 'pending'
       RETURNING id, user_id, amount, currency, status, items`,
      [req.params.id, userId]
    );

    if (!rows.length) {
      return res.status(404).json({
        error: 'Pending payment not found for this user',
      });
    }

    logger.info(
      {
        paymentId: rows[0].id,
        amount: rows[0].amount,
      },
      'Demo payment confirmed'
    );

    res.json({
      success: true,
      demoMode: true,
      payment: rows[0],
    });
  } catch (err) {
    next(err);
  }
});

// Get payment history for a user
app.get('/api/v1/payments/user/:userId', async (req, res, next) => {
  try {
    const { rows } = await pool.query(
      `SELECT id, amount, currency, status, provider,
              created_at, items
       FROM payments
       WHERE user_id = $1
       ORDER BY created_at DESC`,
      [req.params.userId]
    );

    res.json({
      payments: rows,
    });
  } catch (err) {
    next(err);
  }
});

// Global error handler
app.use((err, _req, res, _next) => {
  logger.error(err);

  res.status(500).json({
    error: 'Internal payment service error',
  });
});

// Start payment service
initSchema()
  .then(() => {
    app.listen(PORT, () => {
      logger.info(
        {
          port: PORT,
          demoMode: isDemoEnabled,
        },
        'Payment service started'
      );
    });
  })
  .catch((err) => {
    logger.error(err);
    process.exit(1);
  });
