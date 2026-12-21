
import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import pinoHttp from 'pino-http';
import pino from 'pino';
import pg from 'pg';
import PDFDocument from 'pdfkit';
import QRCode from 'qrcode';

const { Pool } = pg;

const logger = pino({
  level: process.env.LOG_LEVEL || 'info',
  base: { service: 'enrollment' },
});

const app = express();
const PORT = process.env.PORT || 9106;
const PUBLIC_API_URL =
  process.env.PUBLIC_API_URL || `http://localhost:${PORT}`;

const pool = new Pool({
  connectionString:
    process.env.DATABASE_URL ||
    'postgresql://skillfyme:skillfyme_secret@localhost:5432/skillfyme',
});

app.use(helmet());
app.use(cors());
app.use(express.json());
app.use(pinoHttp({ logger }));

// Initialize database schema.
async function initSchema() {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS enrollments (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      user_id VARCHAR(100) NOT NULL,
      course_id VARCHAR(100) NOT NULL,
      status VARCHAR(50) DEFAULT 'active',
      progress INTEGER DEFAULT 0,
      completed_at TIMESTAMP,
      enrolled_at TIMESTAMP DEFAULT NOW(),
      updated_at TIMESTAMP DEFAULT NOW(),
      UNIQUE(user_id, course_id)
    );

    CREATE INDEX IF NOT EXISTS idx_enrollments_user
      ON enrollments(user_id);

    CREATE INDEX IF NOT EXISTS idx_enrollments_course
      ON enrollments(course_id);
  `);

  await pool.query(`
    ALTER TABLE enrollments
    ADD COLUMN IF NOT EXISTS completed_lessons JSONB
    NOT NULL DEFAULT '[]'::jsonb;
  `);

  // Certificates table.
  await pool.query(`
    CREATE TABLE IF NOT EXISTS certificates (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      enrollment_id UUID NOT NULL UNIQUE
        REFERENCES enrollments(id) ON DELETE CASCADE,
      user_id VARCHAR(100) NOT NULL,
      course_id VARCHAR(100) NOT NULL,
      learner_name VARCHAR(100) NOT NULL,
      course_name VARCHAR(255) NOT NULL,
      certificate_number VARCHAR(100) NOT NULL UNIQUE,
      issued_at TIMESTAMP NOT NULL DEFAULT NOW()
    );

    CREATE INDEX IF NOT EXISTS idx_certificates_user
      ON certificates(user_id);
  `);

  logger.info('Enrollment database schema initialized');
}

function mapEnrollment(row) {
  return {
    id: row.id,
    userId: row.user_id,
    courseId: row.course_id,
    status: row.status,
    progress: row.progress,
    completedLessons: row.completed_lessons || [],
    enrolledAt: row.enrolled_at,
    completedAt: row.completed_at,
    course: {
      title: `Course ${row.course_id}`,
      durationHours: 0,
    },
  };
}

// Create one certificate per completed enrollment.
async function issueCertificate(enrollment, body) {
  const learnerName = body.learnerName || 'Learner';
  const courseName =
    body.courseName || `Course ${enrollment.course_id}`;

  const certificateNumber = `SKILL-${enrollment.id
    .replace(/-/g, '')
    .slice(0, 12)
    .toUpperCase()}`;

  const { rows } = await pool.query(
    `INSERT INTO certificates (
       enrollment_id,
       user_id,
       course_id,
       learner_name,
       course_name,
       certificate_number
     )
     VALUES ($1, $2, $3, $4, $5, $6)
     ON CONFLICT (enrollment_id) DO NOTHING
     RETURNING *`,
    [
      enrollment.id,
      enrollment.user_id,
      enrollment.course_id,
      learnerName,
      courseName,
      certificateNumber,
    ]
  );

  logger.info(
    {
      enrollmentId: enrollment.id,
      certificateNumber,
      created: rows.length > 0,
    },
    'Certificate issuance checked'
  );
}

// Verify internal UI backend requests.
function requireInternalService(req, res, next) {
  if (req.get('X-Internal-Service') !== 'ui-backend') {
    return res.status(403).json({ error: 'Forbidden' });
  }

  next();
}

// Health check.
app.get('/health', async (_req, res) => {
  try {
    await pool.query('SELECT 1');
    res.json({ status: 'ok', service: 'enrollment' });
  } catch {
    res.status(503).json({
      status: 'error',
      service: 'enrollment',
    });
  }
});

// Get all enrollments for a user.
app.get('/api/v1/enrollments/user/:userId', async (req, res, next) => {
  try {
    const { rows } = await pool.query(
      `SELECT
         id,
         user_id,
         course_id,
         status,
         progress,
         completed_lessons,
         enrolled_at,
         completed_at
       FROM enrollments
       WHERE user_id = $1
       ORDER BY enrolled_at DESC`,
      [req.params.userId]
    );

    res.json({
      enrollments: rows.map(mapEnrollment),
    });
  } catch (err) {
    next(err);
  }
});

// Create an enrollment.
app.post('/api/v1/enrollments', async (req, res, next) => {
  try {
    const { userId, courseId } = req.body;

    if (!userId || !courseId) {
      return res.status(400).json({
        error: 'userId and courseId are required',
      });
    }

    const { rows } = await pool.query(
      `INSERT INTO enrollments (user_id, course_id)
       VALUES ($1, $2)
       ON CONFLICT (user_id, course_id)
       DO UPDATE SET updated_at = NOW()
       RETURNING *`,
      [userId, courseId]
    );

    logger.info({ userId, courseId }, 'User enrolled');

    res.status(201).json(mapEnrollment(rows[0]));
  } catch (err) {
    next(err);
  }
});

// Save lesson completion and calculate progress.
app.patch('/api/v1/enrollments/:id/progress', requireInternalService, async (req, res, next) => {
  try {
    const { userId, completedLessons, totalLessons } = req.body;

    if (!userId) {
      return res.status(400).json({
        error: 'userId is required',
      });
    }

    // Lesson-level progress.
    if (Array.isArray(completedLessons)) {
      if (!Number.isInteger(totalLessons) || totalLessons <= 0) {
        return res.status(400).json({
          error: 'totalLessons must be a positive integer',
        });
      }

      if (
        completedLessons.some(
          (lessonId) =>
            typeof lessonId !== 'string' || !lessonId.trim()
        )
      ) {
        return res.status(400).json({
          error: 'Every completed lesson ID must be a non-empty string',
        });
      }

      const uniqueLessons = [...new Set(completedLessons)];

      if (uniqueLessons.length > totalLessons) {
        return res.status(400).json({
          error: 'Completed lessons cannot exceed total lessons',
        });
      }

      const progress = Math.round(
        (uniqueLessons.length / totalLessons) * 100
      );

      const { rows } = await pool.query(
        `UPDATE enrollments
         SET
           completed_lessons = $1::jsonb,
           progress = $2,
           status = CASE
             WHEN $2 = 100 THEN 'completed'
             ELSE 'active'
           END,
           completed_at = CASE
             WHEN $2 = 100 THEN COALESCE(completed_at, NOW())
             ELSE NULL
           END,
           updated_at = NOW()
         WHERE id = $3 AND user_id = $4
         RETURNING *`,
        [
          JSON.stringify(uniqueLessons),
          progress,
          req.params.id,
          userId,
        ]
      );

      if (!rows.length) {
        return res.status(404).json({
          error: 'Enrollment not found',
        });
      }

      if (progress === 100) {
        await issueCertificate(rows[0], req.body);
      }

      logger.info(
        {
          enrollmentId: req.params.id,
          progress,
          completedLessons: uniqueLessons.length,
          totalLessons,
        },
        'Lesson progress saved'
      );

      return res.json(mapEnrollment(rows[0]));
    }

    // Reject percentage-only progress to prevent certificate bypass.
    return res.status(400).json({
      error: 'Completed lesson IDs are required to update progress',
    });

  } catch (err) {
    next(err);
  }
});


// Public certificate verification.
app.get(
  '/api/v1/certificates/verify/:certificateNumber',
  async (req, res, next) => {
    try {
      const certificateNumber = req.params.certificateNumber
        .trim()
        .toUpperCase();

      if (!certificateNumber) {
        return res.status(400).json({
          valid: false,
          message: 'Certificate number is required',
        });
      }

      const { rows } = await pool.query(
        `SELECT
           certificate_number,
           learner_name,
           course_name,
           issued_at
         FROM certificates
         WHERE certificate_number = $1`,
        [certificateNumber]
      );

      if (!rows.length) {
        return res.status(404).json({
          valid: false,
          message: 'Certificate not found. This certificate is not valid.',
        });
      }

      const certificate = rows[0];

      return res.json({
        valid: true,
        message: 'Certificate successfully verified',
        certificate: {
          certificateNumber: certificate.certificate_number,
          learnerName: certificate.learner_name,
          courseName: certificate.course_name,
          issuedAt: certificate.issued_at,
        },
      });
    } catch (err) {
      next(err);
    }
  }
);
   app.get(
  '/api/v1/certificates/user/:userId',
  requireInternalService,
  async (req, res, next) => {
    try {
      const { rows } = await pool.query(
        `SELECT
           id,
           enrollment_id,
           user_id,
           course_id,
           learner_name,
           course_name,
           certificate_number,
           issued_at
         FROM certificates
         WHERE user_id = $1
         ORDER BY issued_at DESC`,
        [req.params.userId]
      );

      res.json({ certificates: rows });
    } catch (err) {
      next(err);
    }
  }
);

// Download a certificate as PDF.
app.get(
  '/api/v1/certificates/:id/download',
  requireInternalService,
  async (req, res, next) => {
    try {
      const userId = req.query.userId;

      if (!userId) {
        return res.status(400).json({
          error: 'userId is required',
        });
      }

      const { rows } = await pool.query(
        `SELECT *
         FROM certificates
         WHERE id = $1 AND user_id = $2`,
        [req.params.id, userId]
      );

      if (!rows.length) {
        return res.status(404).json({
          error: 'Certificate not found',
        });
      }

      const certificate = rows[0];

      const verificationUrl = `${PUBLIC_API_URL}/api/v1/certificates/verify/${encodeURIComponent(certificate.certificate_number)}`;
      const qrCodeBuffer = await QRCode.toBuffer(verificationUrl, { type: 'png', errorCorrectionLevel: 'H', width: 180, margin: 1 });

      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="Skillfyme-${certificate.certificate_number}.pdf"`
      );

      const doc = new PDFDocument({
        size: 'A4',
        layout: 'landscape',
        margin: 50,
      });

      doc.pipe(res);

      // Certificate border.
      doc
        .lineWidth(4)
        .strokeColor('#17365D')
        .rect(25, 25, 792, 545)
        .stroke();

      doc
        .lineWidth(1)
        .strokeColor('#B8860B')
        .rect(35, 35, 772, 525)
        .stroke();

      doc
        .fontSize(30)
        .fillColor('#17365D')
        .text('SKILLFYME', 50, 90, {
          align: 'center',
          width: 742,
        });

      doc.moveDown(1);

      doc
        .fontSize(24)
        .fillColor('#B8860B')
        .text('CERTIFICATE OF COMPLETION', {
          align: 'center',
        });

      doc.moveDown(1.5);

      doc
        .fontSize(16)
        .fillColor('#333333')
        .text('This certificate is proudly presented to', {
          align: 'center',
        });

      doc.moveDown(0.7);

      doc
        .fontSize(30)
        .fillColor('#17365D')
        .text(certificate.learner_name, {
          align: 'center',
        });

      doc.moveDown(0.8);

      doc
        .fontSize(16)
        .fillColor('#333333')
        .text('For successfully completing the course', {
          align: 'center',
        });

      doc.moveDown(0.7);

      doc
        .fontSize(23)
        .fillColor('#17365D')
        .text(certificate.course_name, {
          align: 'center',
        });

      doc.moveDown(1.5);

      doc
        .fontSize(12)
        .fillColor('#555555')
        .text(
          `Completion date: ${new Date(
            certificate.issued_at
          ).toLocaleDateString('en-IN')}`,
          { align: 'center' }
        );

      doc.moveDown(0.5);

      doc
        .fontSize(10)
        .text(
          `Certificate ID: ${certificate.certificate_number}`,
          { align: 'center' }
        );
      // Certificate verification QR code.
doc.image(qrCodeBuffer, 730, 455, {
  width: 65,
  height: 65,
});

doc
  .fontSize(8)
  .fillColor('#555555')
  .text('SCAN TO VERIFY', 710, 525, {
    width: 105,
    align: 'center',
  });
      doc.end();
    } catch (err) {
      next(err);
    }
  }
);

// Central error handler.
app.use((err, _req, res, _next) => {
  logger.error(err);

  if (res.headersSent) {
    return;
  }

  res.status(500).json({
    error: 'Internal server error',
  });
});

// Start service after database initialization.
initSchema()
  .then(() => {
    app.listen(PORT, () => {
      logger.info({ port: PORT }, 'Enrollment service started');
    });
  })
  .catch((err) => {
    logger.error(err);
    process.exit(1);
  });

